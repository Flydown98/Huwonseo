import * as pdfjs from './vendor/pdf.min.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.mjs';

const $ = (id) => document.getElementById(id);
const DRAFT_KEY = 'huwonseo-draft-v5';
const DRAFT_VERSION = 5;
const DRAFT_HELP = '필기는 이 탭에 임시 저장됩니다. PDF 파일을 확인한 뒤 임시본을 지울 수 있습니다.';

const DOCS = {
  general: ['general.pdf'],
  designated: ['designated.pdf'],
  cms: ['general.pdf', 'cms.pdf'],
};

const DOC_NAMES = {
  general: '비지정후원금',
  designated: '지정후원금',
  cms: '비지정후원금_CMS',
};

// 안내 영역은 PDF 너비와 높이에 대한 백분율입니다.
const GUIDE = {
  general: [
    [20, 9.4, 29, 2.8, '기부자 성명'],
    [66, 9.4, 28, 2.8, '사업자번호/주민번호'],
    [20, 17, 74, 2.1, '주소'],
    [20, 19.2, 29, 3.4, '대표자'],
    [66, 19.2, 28, 3.4, '담당자/연락처'],
    [20, 22.7, 29, 3.6, '기탁구분'],
    [66, 22.7, 28, 3.6, '이메일'],
    [20, 26.4, 17, 2, '기부금액'],
    [49.5, 26.4, 16, 2, '입금일'],
    [76, 26.4, 18, 2, '입금자명'],
    [48, 29.3, 46, 4.8, '날짜 및 서명'],
    [59, 57.1, 35, 2.4, '개인정보 동의 선택'],
    [59, 67.8, 35, 2.4, '제3자 제공 동의 선택'],
    [59, 77.2, 35, 2.4, '고유식별번호 동의 선택'],
    [59, 86.6, 35, 2.4, '고유식별번호 제공 동의 선택'],
    [40, 92.2, 54, 3.6, '최종 서명'],
  ],
  designated: [
    [20, 9.4, 29, 2.8, '기부자 성명'],
    [66, 9.4, 28, 2.8, '사업자번호/주민번호'],
    [20, 17, 74, 2.1, '주소'],
    [20, 19.2, 29, 3.3, '대표자'],
    [66, 19.2, 28, 3.3, '담당자/연락처'],
    [20, 22.6, 74, 5.1, '후원금 사용 방법'],
    [20, 27.9, 17, 2, '기부금액'],
    [49.5, 27.9, 16, 2, '입금일'],
    [76, 27.9, 18, 2, '입금자명'],
    [48, 30.1, 46, 4.2, '날짜 및 서명'],
    [59, 57.1, 35, 2.4, '개인정보 동의 선택'],
    [59, 67.8, 35, 2.4, '제3자 제공 동의 선택'],
    [59, 77.2, 35, 2.4, '고유식별번호 동의 선택'],
    [59, 86.6, 35, 2.4, '고유식별번호 제공 동의 선택'],
    [40, 92.2, 54, 3.6, '최종 서명'],
  ],
};

let currentDoc = null;
let parts = [];
let pages = [];
let marks = [];
let pageIndex = 0;
let activeField = null;
let strokes = [];
let workingStroke = null;
let activePointerId = null;
let stream = null;
let cameraEnabled = false;
let photos = [];
let busy = false;
let dirty = false;
let renderSequence = 0;
let inkPointerId = null;
let inkStroke = null;
let renderedPageIndex = null;

const pad = $('pad');
const padContext = pad.getContext('2d');

function toast(message) {
  $('hint').textContent = message;
}

function markCount() {
  return marks.reduce((sum, pageMarks) => sum + pageMarks.length, 0);
}

function currentPageLabel() {
  const file = pages[pageIndex]?.file;
  if (file === 'designated.pdf') return 'designated';
  if (file === 'goods.pdf') return 'goods';
  if (file === 'cms.pdf') return 'cms';
  return 'general';
}

function setDraftStatus(message) {
  $('draftStatus').textContent = message;
}

function saveDraft() {
  if (!dirty) return;
  if (!currentDoc || !markCount()) {
    sessionStorage.removeItem(DRAFT_KEY);
    setDraftStatus(DRAFT_HELP);
    return;
  }

  try {
    const savedAt = new Date();
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({
      version: DRAFT_VERSION,
      doc: currentDoc,
      pageIndex,
      marks,
      savedAt: savedAt.toISOString(),
    }));
    setDraftStatus(`이 탭에 임시 저장됨 · ${savedAt.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`);
  } catch (error) {
    console.error(error);
    setDraftStatus('임시 저장 공간이 부족합니다. 작성 완료 후 바로 PDF를 저장해 주세요.');
  }
}

function clearDraft() {
  sessionStorage.removeItem(DRAFT_KEY);
  setDraftStatus('임시 저장 내용이 삭제되었습니다.');
}

function restoreDraftIfAvailable(doc) {
  let draft;
  try {
    draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
  } catch {
    sessionStorage.removeItem(DRAFT_KEY);
    return false;
  }

  const valid = draft
    && draft.version === DRAFT_VERSION
    && draft.doc === doc
    && Array.isArray(draft.marks)
    && draft.marks.length === marks.length;

  if (!valid) return false;

  const time = new Date(draft.savedAt).toLocaleString('ko-KR');
  if (!confirm(`${time}에 임시 저장된 작성 내용이 있습니다. 이어서 작성할까요?`)) {
    sessionStorage.removeItem(DRAFT_KEY);
    return false;
  }

  marks = draft.marks;
  pageIndex = Math.max(0, Math.min(Number(draft.pageIndex) || 0, pages.length - 1));
  dirty = true;
  setDraftStatus(`임시 저장본을 복구했습니다 · ${time}`);
  return true;
}

async function openDoc(doc) {
  if (!DOCS[doc]) {
    alert('이 서류는 올바른 PDF 양식을 준비한 뒤 사용할 수 있습니다.');
    return;
  }

  stopCamera();
  currentDoc = doc;
  parts = [];
  pages = [];
  marks = [];
  pageIndex = 0;
  photos = [];
  dirty = false;

  for (const file of DOCS[doc]) {
    const response = await fetch(`./templates/${file}`);
    if (!response.ok) throw new Error(`${file} 원본 PDF가 없습니다.`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    parts.push({ file, bytes, pdf });

    for (let number = 1; number <= pdf.numPages; number += 1) {
      pages.push({ file, pdf, number });
      marks.push([]);
    }
  }

  restoreDraftIfAvailable(doc);
  $('landing').hidden = true;
  $('workspace').hidden = false;
  $('home').hidden = false;
  await render();
  toast('PDF 위에 S펜으로 바로 작성하세요. 손가락 터치는 필기로 입력되지 않습니다.');
}

async function render() {
  if (!pages.length) return;

  const sequence = ++renderSequence;
  renderedPageIndex = null;
  const selectedIndex = pageIndex;
  const selected = pages[selectedIndex];
  const page = await selected.pdf.getPage(selected.number);
  const baseViewport = page.getViewport({ scale: 1 });
  const maxWidth = Math.min(window.innerWidth - 40, 1020);
  const scale = Math.min(1.65, maxWidth / baseViewport.width);
  const viewport = page.getViewport({ scale });
  const pdfCanvas = $('pdf');
  const inkCanvas = $('ink');

  const preview = document.createElement('canvas');
  preview.width = viewport.width;
  preview.height = viewport.height;
  await page.render({ canvasContext: preview.getContext('2d'), viewport }).promise;
  if (sequence !== renderSequence || selectedIndex !== pageIndex || !currentDoc) return;

  pdfCanvas.width = inkCanvas.width = preview.width;
  pdfCanvas.height = inkCanvas.height = preview.height;
  pdfCanvas.getContext('2d').drawImage(preview, 0, 0);
  $('paper').style.width = `${preview.width}px`;
  $('paper').style.height = `${preview.height}px`;

  await drawMarks(selectedIndex, sequence);
  if (sequence !== renderSequence || selectedIndex !== pageIndex || !currentDoc) return;
  renderedPageIndex = selectedIndex;
  $('counter').textContent = `${pageIndex + 1} / ${pages.length} · ${selected.file}`;
  $('prev').disabled = pageIndex === 0;
  $('next').disabled = pageIndex === pages.length - 1;

  const guideLayer = $('guides');
  guideLayer.replaceChildren();
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = source;
  });
}

async function drawMarks(selectedIndex, sequence) {
  const canvas = $('ink');
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  const pageMarks = marks[selectedIndex] || [];
  const imageMarks = pageMarks.filter((mark) => mark.type !== 'stroke' && mark.data);
  const images = await Promise.all(imageMarks.map((mark) => loadImage(mark.data)));
  if (sequence !== renderSequence || selectedIndex !== pageIndex) return;

  let imageIndex = 0;
  pageMarks.forEach((mark) => {
    if (mark.type === 'stroke') {
      drawInkStroke(context, mark, canvas.width, canvas.height);
      return;
    }
    if (!mark.data) return;
    context.drawImage(images[imageIndex], mark.x * canvas.width, mark.y * canvas.height,
      mark.width * canvas.width, mark.height * canvas.height);
    imageIndex += 1;
  });
}

function drawInkStroke(context, stroke, width, height) {
  const points = stroke.points || [];
  if (!points.length) return;
  context.strokeStyle = '#151515';
  context.fillStyle = '#151515';
  context.lineWidth = Math.max(1.8, width * (stroke.width || 0.0024));
  context.lineCap = 'round';
  context.lineJoin = 'round';
  if (points.length === 1) {
    context.beginPath();
    context.arc(points[0][0] * width, points[0][1] * height, context.lineWidth / 2, 0, Math.PI * 2);
    context.fill();
    return;
  }
  context.beginPath();
  context.moveTo(points[0][0] * width, points[0][1] * height);
  for (let index = 1; index < points.length; index += 1) {
    context.lineTo(points[index][0] * width, points[index][1] * height);
  }
  context.stroke();
}

function inkPoint(event) {
  const rect = $('ink').getBoundingClientRect();
  return [
    (event.clientX - rect.left) / rect.width,
    (event.clientY - rect.top) / rect.height,
  ].map((value) => Math.round(Math.max(0, Math.min(1, value)) * 10000) / 10000);
}

$('ink').addEventListener('pointerdown', (event) => {
  if (busy || renderedPageIndex !== pageIndex || inkPointerId !== null) return;
  if (event.pointerType === 'touch') return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  event.preventDefault();
  inkPointerId = event.pointerId;
  $('ink').setPointerCapture?.(event.pointerId);
  inkStroke = { type: 'stroke', width: 0.0024, points: [inkPoint(event)] };
  marks[pageIndex].push(inkStroke);
  drawInkStroke($('ink').getContext('2d'), inkStroke, $('ink').width, $('ink').height);
});

function extendInkStroke(events) {
  const canvas = $('ink');
  const segment = [inkStroke.points.at(-1)];
  for (const event of events) {
    const point = inkPoint(event);
    const [x, y] = segment.at(-1);
    if (point[0] !== x || point[1] !== y) segment.push(point);
  }
  if (segment.length === 1) return;
  inkStroke.points.push(...segment.slice(1));
  drawInkStroke(canvas.getContext('2d'), { ...inkStroke, points: segment }, canvas.width, canvas.height);
}

$('ink').addEventListener('pointermove', (event) => {
  if (event.pointerId !== inkPointerId || !inkStroke) return;
  event.preventDefault();
  const events = event.getCoalescedEvents?.();
  extendInkStroke(events?.length ? events : [event]);
});

function finishInkStroke(event) {
  if (event.pointerId !== inkPointerId) return;
  if (event.type === 'pointerup') extendInkStroke([event]);
  inkPointerId = null;
  inkStroke = null;
  markEdited();
}

function markEdited() {
  dirty = true;
  $('confirmSaved').hidden = true;
  saveDraft();
}

$('ink').addEventListener('pointerup', finishInkStroke);
$('ink').addEventListener('pointercancel', finishInkStroke);
$('ink').addEventListener('lostpointercapture', finishInkStroke);

function editField(field) {
  activeField = field;
  strokes = [];
  workingStroke = null;
  activePointerId = null;
  $('fieldName').textContent = field.name;
  padContext.clearRect(0, 0, pad.width, pad.height);
  $('writeDialog').showModal();
}

function point(event) {
  const rect = pad.getBoundingClientRect();
  return [
    Math.max(0, Math.min(pad.width, (event.clientX - rect.left) * pad.width / rect.width)),
    Math.max(0, Math.min(pad.height, (event.clientY - rect.top) * pad.height / rect.height)),
  ];
}

function redrawPad() {
  padContext.clearRect(0, 0, pad.width, pad.height);
  padContext.strokeStyle = '#151515';
  padContext.lineWidth = 3.4;
  padContext.lineCap = 'round';
  padContext.lineJoin = 'round';

  for (const stroke of strokes) {
    padContext.beginPath();
    stroke.forEach(([x, y], index) => {
      if (index) padContext.lineTo(x, y);
      else padContext.moveTo(x, y);
    });
    if (stroke.length === 1) padContext.lineTo(stroke[0][0] + 0.1, stroke[0][1] + 0.1);
    padContext.stroke();
  }
}

pad.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'touch' || activePointerId !== null) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  event.preventDefault();
  activePointerId = event.pointerId;
  pad.setPointerCapture?.(event.pointerId);
  workingStroke = [point(event)];
  strokes.push(workingStroke);
  redrawPad();
});

pad.addEventListener('pointermove', (event) => {
  if (event.pointerId !== activePointerId || !workingStroke) return;
  event.preventDefault();
  const events = event.getCoalescedEvents?.() || [event];
  for (const item of events) workingStroke.push(point(item));
  redrawPad();
});

function endStroke(event) {
  if (event.pointerId !== activePointerId) return;
  event.preventDefault();
  activePointerId = null;
  workingStroke = null;
}

pad.addEventListener('pointerup', endStroke);
pad.addEventListener('pointercancel', endStroke);
pad.addEventListener('lostpointercapture', () => {
  activePointerId = null;
  workingStroke = null;
});

$('padUndo').onclick = () => {
  strokes.pop();
  redrawPad();
};

$('padClear').onclick = () => {
  strokes = [];
  redrawPad();
};

$('closeDialog').onclick = () => $('writeDialog').close();

function trimmedData() {
  const temporary = document.createElement('canvas');
  temporary.width = pad.width;
  temporary.height = pad.height;
  const context = temporary.getContext('2d');
  context.drawImage(pad, 0, 0);
  const pixels = context.getImageData(0, 0, temporary.width, temporary.height).data;
  let left = temporary.width;
  let right = -1;
  let top = temporary.height;
  let bottom = -1;

  for (let y = 0; y < temporary.height; y += 1) {
    for (let x = 0; x < temporary.width; x += 1) {
      if (pixels[(y * temporary.width + x) * 4 + 3]) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }

  if (right < left) return null;
  const output = document.createElement('canvas');
  output.width = right - left + 17;
  output.height = bottom - top + 17;
  output.getContext('2d').drawImage(
    temporary,
    left,
    top,
    right - left + 1,
    bottom - top + 1,
    8,
    8,
    right - left + 1,
    bottom - top + 1,
  );
  return output.toDataURL('image/png');
}

$('padDone').onclick = async () => {
  const data = trimmedData();
  if (!data) {
    alert('자필 내용을 작성해 주세요.');
    return;
  }

  if (activeField.guide >= 0) {
    marks[pageIndex] = marks[pageIndex].filter((mark) => mark.guide !== activeField.guide);
  }
  marks[pageIndex].push({ ...activeField, data, page: pageIndex });
  markEdited();
  $('writeDialog').close();
  await render();
  if (cameraEnabled && photos.length === 0) await snap();
};

$('prev').onclick = async () => {
  if (busy || inkPointerId !== null) return;
  if (pageIndex <= 0) return;
  pageIndex -= 1;
  saveDraft();
  await render();
};

$('next').onclick = async () => {
  if (busy || inkPointerId !== null) return;
  if (pageIndex >= pages.length - 1) return;
  pageIndex += 1;
  saveDraft();
  await render();
};

$('undo').onclick = async () => {
  if (busy || inkPointerId !== null) return;
  if (!marks[pageIndex]?.length) {
    toast('현재 페이지에 취소할 필기가 없습니다.');
    return;
  }
  marks[pageIndex].pop();
  markEdited();
  await render();
};

$('clear').onclick = async () => {
  if (busy || inkPointerId !== null) return;
  if (!marks[pageIndex]?.length) {
    toast('현재 페이지에 지울 필기가 없습니다.');
    return;
  }
  if (!confirm('현재 페이지의 모든 필기를 지울까요?')) return;
  marks[pageIndex] = [];
  markEdited();
  await render();
};

$('withoutCamera').onclick = () => $('consent').close();

$('withCamera').onclick = async () => {
  if (!$('agree').checked) {
    alert('촬영 안내를 확인하고 동의란을 선택해 주세요.');
    return;
  }

  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('카메라 API를 지원하지 않습니다.');
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user' },
      audio: false,
    });
    $('video').srcObject = stream;
    await $('video').play();
    cameraEnabled = true;
    $('consent').close();
    toast('전면 카메라 사용에 동의했습니다. 사진은 별도 PDF로 기기에만 저장됩니다.');
  } catch (error) {
    console.error(error);
    alert('카메라를 사용할 수 없습니다. 촬영 없이 서류를 작성합니다.');
    stopCamera();
    $('consent').close();
  }
};

async function snap() {
  if (!cameraEnabled || !stream) return;
  const video = $('video');
  if (!video.videoWidth || photos.length >= 2) return;
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = Math.round(640 * video.videoHeight / video.videoWidth);
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  photos.push({
    data: canvas.toDataURL('image/jpeg', 0.82),
    date: new Date().toLocaleString('ko-KR'),
  });
}

function stopCamera() {
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  cameraEnabled = false;
  $('video').srcObject = null;
}

function triggerDownload(bytes, name, type = 'application/pdf') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function dataUrlToBytes(dataUrl) {
  return Uint8Array.from(atob(dataUrl.split(',')[1]), (character) => character.charCodeAt(0));
}

function downloadTimestamp() {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((value) => String(value).padStart(2, '0'))
    .join('');
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map((value) => String(value).padStart(2, '0'))
    .join('');
  return `${date}_${time}`;
}

async function save() {
  if (busy || inkPointerId !== null) return;
  if (!markCount()) {
    alert('작성된 내용이 없습니다. PDF 위에 S펜으로 작성해 주세요.');
    return;
  }

  busy = true;
  $('confirmSaved').hidden = true;
  $('home').disabled = true;
  $('save').disabled = true;
  $('save2').disabled = true;
  toast('PDF를 만들고 있습니다. 잠시 기다려 주세요.');

  try {
    if (!window.PDFLib) throw new Error('PDF 생성 라이브러리를 불러오지 못했습니다.');
    if (cameraEnabled) await snap();
    const { PDFDocument, rgb } = window.PDFLib;
    const output = await PDFDocument.create();
    let outputPageIndex = 0;

    for (const part of parts) {
      const source = await PDFDocument.load(part.bytes);
      const copiedPages = await output.copyPages(source, source.getPageIndices());

      for (const outputPage of copiedPages) {
        output.addPage(outputPage);
        const { width, height } = outputPage.getSize();
        const pageMarks = marks[outputPageIndex] || [];

        for (const mark of pageMarks) {
          if (mark.type === 'stroke') {
            const points = mark.points || [];
            if (points.length === 1) {
              outputPage.drawCircle({
                x: points[0][0] * width,
                y: height - points[0][1] * height,
                size: Math.max(0.8, width * (mark.width || 0.0024) / 2),
                color: rgb(0.08, 0.08, 0.08),
              });
            }
            for (let index = 1; index < points.length; index += 1) {
              outputPage.drawLine({
                start: { x: points[index - 1][0] * width, y: height - points[index - 1][1] * height },
                end: { x: points[index][0] * width, y: height - points[index][1] * height },
                thickness: Math.max(1.2, width * (mark.width || 0.0024)),
                color: rgb(0.08, 0.08, 0.08),
              });
            }
            continue;
          }
          const image = await output.embedPng(dataUrlToBytes(mark.data));
          outputPage.drawImage(image, {
            x: mark.x * width,
            y: height - (mark.y + mark.height) * height,
            width: mark.width * width,
            height: mark.height * height,
          });
        }
        outputPageIndex += 1;
      }
    }

    const timestamp = downloadTimestamp();
    const documentBytes = await output.save();
    let proofBytes;

    if (photos.length) {
      const proof = await PDFDocument.create();
      for (const photo of photos) {
        const proofPage = proof.addPage([595, 842]);
        const image = await proof.embedJpg(dataUrlToBytes(photo.data));
        const dimensions = image.scale(Math.min(515 / image.width, 640 / image.height));
        proofPage.drawImage(image, {
          x: 40,
          y: 140,
          width: dimensions.width,
          height: dimensions.height,
        });
        proofPage.drawText(`Capture: ${photo.date}`, { x: 40, y: 100, size: 11 });
      }
      proofBytes = await proof.save();
    }

    triggerDownload(documentBytes, `${timestamp}_${DOC_NAMES[currentDoc]}_기탁서.pdf`);
    if (proofBytes) triggerDownload(proofBytes, `${timestamp}_작성확인사진_별도보관.pdf`);

    stopCamera();
    toast(`PDF 다운로드를 요청했습니다. 태블릿의 다운로드 목록에서 ${proofBytes ? '두 파일을' : '파일을'} 확인해 주세요. 파일이 없으면 ‘PDF 다운로드’를 눌러 다시 시도할 수 있습니다.`);
    $('confirmSaved').hidden = false;
    $('confirmSaved').focus();
  } catch (error) {
    console.error(error);
    alert(`저장 실패: ${error.message}`);
    toast('PDF를 만들거나 다운로드를 요청하지 못했습니다. 다시 시도해 주세요.');
    saveDraft();
  } finally {
    busy = false;
    $('home').disabled = false;
    $('save').disabled = false;
    $('save2').disabled = false;
  }
}

$('save').onclick = save;
$('save2').onclick = save;

$('confirmSaved').onclick = () => {
  clearDraft();
  dirty = false;
  photos = [];
  $('confirmSaved').hidden = true;
  toast('PDF 파일 확인을 완료했습니다.');
};

$('home').onclick = () => {
  if (busy || inkPointerId !== null) return;
  if (dirty && markCount() && !confirm('처음으로 돌아가면 현재 작성 내용과 임시 저장본이 삭제됩니다. 계속할까요?')) return;
  stopCamera();
  clearDraft();
  currentDoc = null;
  renderSequence += 1;
  renderedPageIndex = null;
  $('confirmSaved').hidden = true;
  parts = [];
  pages = [];
  marks = [];
  photos = [];
  pageIndex = 0;
  dirty = false;
  $('landing').hidden = false;
  $('workspace').hidden = true;
  $('home').hidden = true;
};

document.querySelectorAll('[data-doc]').forEach((button) => {
  if (button.disabled) return;
  button.onclick = () => openDoc(button.dataset.doc).catch((error) => {
    console.error(error);
    alert(`서류 열기 실패: ${error.message}`);
  });
});

let resizeTimer;
window.addEventListener('resize', () => {
  if ($('workspace').hidden) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (inkPointerId === null) render().catch(console.error);
  }, 150);
});

window.addEventListener('beforeunload', (event) => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = '';
});

window.addEventListener('pagehide', stopCamera);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(console.error);
}
