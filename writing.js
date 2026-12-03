import { DATE_COLOR, DATE_SIZE, FORM_LAYOUT, getWritingDate } from './form-layout.js';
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

const ZOOM_LEVELS = [1, 1.5, 2];
let zoomIndex = 0;

let currentDoc = null;
let writingDate = null;
let parts = [];
let pages = [];
let marks = [];
let pageIndex = 0;
let stream = null;
let cameraEnabled = false;
let photos = [];
let busy = false;
let dirty = false;
let renderSequence = 0;
let inkPointerId = null;
let inkStroke = null;
let renderedPageIndex = null;
let renderedPaperWidth = 0;
let touchPan = null;

function toast(message) {
  $('hint').textContent = message;
}

function markCount() {
  return marks.reduce((sum, pageMarks) => sum + pageMarks.length, 0);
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
      writingDate,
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
  // Older drafts can already contain handwritten dates.
  writingDate = /^\d{4}-\d{2}-\d{2}$/.test(draft.writingDate) ? draft.writingDate : null;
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
  writingDate = getWritingDate();
  parts = [];
  pages = [];
  marks = [];
  pageIndex = 0;
  zoomIndex = 0;
  $('paperWrap').scrollLeft = 0;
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
  toast(writingDate
    ? `노란 칸에 S펜으로 쓰세요. 작성일 ${writingDate} · 입금(예정)일은 직접 작성`
    : '노란 칸에 S펜으로 쓰세요. 이전 임시본의 날짜는 직접 확인해 주세요.');
}

async function render() {
  if (!pages.length) return;

  const sequence = ++renderSequence;
  renderedPageIndex = null;
  const selectedIndex = pageIndex;
  const selected = pages[selectedIndex];
  const page = await selected.pdf.getPage(selected.number);
  const baseViewport = page.getViewport({ scale: 1 });
  const maxWidth = Math.min($('paperWrap').clientWidth, 1100);
  const displayScale = maxWidth / baseViewport.width * ZOOM_LEVELS[zoomIndex];
  const size = page.getViewport({ scale: displayScale });
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
  const viewport = page.getViewport({ scale: displayScale * pixelRatio });
  const pdfCanvas = $('pdf');
  const inkCanvas = $('ink');

  const preview = document.createElement('canvas');
  preview.width = viewport.width;
  preview.height = viewport.height;
  const previewContext = preview.getContext('2d');
  await page.render({ canvasContext: previewContext, viewport }).promise;
  if (sequence !== renderSequence || selectedIndex !== pageIndex || !currentDoc) return;

  const layout = FORM_LAYOUT[selected.file]?.[selected.number - 1];
  drawPreviewDates(previewContext, viewport.scale, layout?.dates);
  showFieldHighlights(layout?.fields, baseViewport);

  pdfCanvas.width = inkCanvas.width = preview.width;
  pdfCanvas.height = inkCanvas.height = preview.height;
  pdfCanvas.getContext('2d').drawImage(preview, 0, 0);
  $('paper').style.width = `${size.width}px`;
  $('paper').style.height = `${size.height}px`;

  await drawMarks(selectedIndex, sequence);
  if (sequence !== renderSequence || selectedIndex !== pageIndex || !currentDoc) return;
  renderedPageIndex = selectedIndex;
  renderedPaperWidth = maxWidth;
  $('counter').textContent = `${pageIndex + 1} / ${pages.length}`;
  $('prev').disabled = pageIndex === 0;
  $('next').disabled = pageIndex === pages.length - 1;

  $('zoomOut').disabled = zoomIndex === 0;
  $('zoomIn').disabled = zoomIndex === ZOOM_LEVELS.length - 1;
  $('zoomReset').textContent = zoomIndex ? `${ZOOM_LEVELS[zoomIndex] * 100}%` : '폭 맞춤';
}

function showFieldHighlights(fields = [], page) {
  const highlights = fields.map(([left, top, right, bottom]) => {
    const rect = document.createElement('span');
    rect.style.left = `${left / page.width * 100}%`;
    rect.style.top = `${top / page.height * 100}%`;
    rect.style.width = `${(right - left) / page.width * 100}%`;
    rect.style.height = `${(bottom - top) / page.height * 100}%`;
    return rect;
  });
  $('fieldHighlights').replaceChildren(...highlights);
}

function drawPreviewDates(context, scale, dates = []) {
  if (!writingDate || !dates.length) return;
  const values = writingDate.split('-');
  context.save();
  context.scale(scale, scale);
  context.font = `${DATE_SIZE}px Arial, sans-serif`;
  context.textAlign = 'right';
  for (const { ends, baseline, coverX } of dates) {
    if (coverX !== undefined) {
      context.fillStyle = '#fff';
      context.fillRect(coverX, baseline - 8.5, 15, 10);
    }
    context.fillStyle = `rgb(${DATE_COLOR * 255} ${DATE_COLOR * 255} ${DATE_COLOR * 255})`;
    ends.forEach((x, index) => context.fillText(values[index], x, baseline));
  }
  context.restore();
}

function drawSavedDates(page, font, rgb, dates = []) {
  if (!writingDate || !dates.length) return;
  const values = writingDate.split('-');
  for (const { ends, baseline, coverX } of dates) {
    const y = page.getHeight() - baseline;
    if (coverX !== undefined) {
      page.drawRectangle({ x: coverX, y: y - 1.5, width: 15, height: 10, color: rgb(1, 1, 1) });
    }
    ends.forEach((end, index) => {
      const text = values[index];
      page.drawText(text, {
        x: end - font.widthOfTextAtSize(text, DATE_SIZE),
        y,
        size: DATE_SIZE,
        font,
        color: rgb(DATE_COLOR, DATE_COLOR, DATE_COLOR),
      });
    });
  }
}

async function changeZoom(index) {
  if (busy || inkPointerId !== null || renderedPageIndex !== pageIndex) return;
  if (index < 0 || index >= ZOOM_LEVELS.length || index === zoomIndex) return;

  const wrapper = $('paperWrap');
  const paper = $('paper');
  const oldWidth = paper.offsetWidth;
  const paperTop = paper.getBoundingClientRect().top;
  const toolbarBottom = $('writeTools').getBoundingClientRect().bottom;
  const visibleOffset = Math.max(0, toolbarBottom - paperTop);
  const horizontalCenter = (wrapper.scrollLeft + wrapper.clientWidth / 2) / oldWidth;

  zoomIndex = index;
  await render();
  if (renderedPageIndex !== pageIndex) return;
  const ratio = paper.offsetWidth / oldWidth;
  wrapper.scrollLeft = horizontalCenter * paper.offsetWidth - wrapper.clientWidth / 2;
  if (visibleOffset) window.scrollBy(0, visibleOffset * (ratio - 1));
}

$('zoomOut').onclick = () => changeZoom(zoomIndex - 1).catch(console.error);
$('zoomIn').onclick = () => changeZoom(zoomIndex + 1).catch(console.error);
$('zoomReset').onclick = () => changeZoom(0).catch(console.error);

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
  if (event.pointerType === 'touch') {
    if (event.isPrimary) {
      touchPan = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }
    return;
  }
  if (event.pointerType === 'mouse' && event.button !== 0) return;

  event.preventDefault();
  touchPan = null;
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
  if (event.pointerId === touchPan?.id) {
    $('paperWrap').scrollLeft += touchPan.x - event.clientX;
    window.scrollBy(0, touchPan.y - event.clientY);
    touchPan.x = event.clientX;
    touchPan.y = event.clientY;
    return;
  }
  if (event.pointerId !== inkPointerId || !inkStroke) return;
  event.preventDefault();
  const events = event.getCoalescedEvents?.();
  extendInkStroke(events?.length ? events : [event]);
});

function finishInkStroke(event) {
  if (event.pointerId === touchPan?.id) touchPan = null;
  if (event.pointerId !== inkPointerId) return;
  if (event.type === 'pointerup') extendInkStroke([event]);
  inkPointerId = null;
  inkStroke = null;
  markEdited();
  schedulePaperResize();
}

function markEdited() {
  dirty = true;
  $('confirmSaved').hidden = true;
  saveDraft();
}

$('ink').addEventListener('pointerup', finishInkStroke);
$('ink').addEventListener('pointercancel', finishInkStroke);
$('ink').addEventListener('lostpointercapture', finishInkStroke);

$('prev').onclick = async () => {
  if (busy || inkPointerId !== null) return;
  if (pageIndex <= 0) return;
  pageIndex -= 1;
  saveDraft();
  await render();
  $('workspace').scrollIntoView({ block: 'start' });
};

$('next').onclick = async () => {
  if (busy || inkPointerId !== null) return;
  if (pageIndex >= pages.length - 1) return;
  pageIndex += 1;
  saveDraft();
  await render();
  $('workspace').scrollIntoView({ block: 'start' });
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
    const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
    const output = await PDFDocument.create();
    const dateFont = writingDate ? await output.embedFont(StandardFonts.Helvetica) : null;
    let outputPageIndex = 0;

    for (const part of parts) {
      const source = await PDFDocument.load(part.bytes);
      const copiedPages = await output.copyPages(source, source.getPageIndices());

      for (const outputPage of copiedPages) {
        output.addPage(outputPage);
        const { width, height } = outputPage.getSize();
        const pageMarks = marks[outputPageIndex] || [];
        const { file, number } = pages[outputPageIndex];
        drawSavedDates(outputPage, dateFont, rgb, FORM_LAYOUT[file]?.[number - 1]?.dates);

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
function schedulePaperResize() {
  if ($('workspace').hidden) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const width = Math.min($('paperWrap').clientWidth, 1100);
    if (inkPointerId === null && width !== renderedPaperWidth) render().catch(console.error);
  }, 150);
}

window.addEventListener('resize', schedulePaperResize);

window.addEventListener('beforeunload', (event) => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = '';
});

window.addEventListener('pagehide', stopCamera);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(console.error);
}
