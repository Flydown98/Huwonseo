// Coordinates use the original 595 × 841 pt pages, measured from the top left.
const donorFields = [
  [120, 80, 293, 102], // Donor name
  [393, 80, 557, 102], // Business or resident registration number
  [120, 143, 557, 160], // Address
  [120, 163, 293, 189], // Corporate representative
  [403, 274, 505, 290], // Donation signature
  [371, 773, 454, 790], // Consent signature
];

const consentFields = [
  [369, 482, 487, 496],
  [367, 573, 486, 587],
  [376, 652, 495, 666],
  [369, 731, 487, 745],
];

function donationDates(offset) {
  return [
    { ends: [426, 461, 496], baseline: 265.9 + offset, coverX: 405 },
    { ends: [145, 180, 215], baseline: 785.4 + offset, coverX: 124 },
  ];
}

export const FORM_LAYOUT = {
  'general.pdf': [{
    fields: [
      ...donorFields,
      ...consentFields,
      [393, 163, 557, 189], // Contact
      [126, 192, 237, 207], // Donation type
      [393, 192, 557, 221], // Email
      [146, 223, 205, 239], // Amount
      [296, 223, 390, 239], // Expected deposit date
      [454, 223, 557, 239], // Depositor
    ],
    dates: donationDates(0),
  }],
  'designated.pdf': [{
    fields: [
      ...donorFields,
      ...consentFields,
      [393, 162, 557, 175], // Contact
      [393, 177, 557, 189], // Email
      [120, 202, 557, 234], // Intended use
      [146, 236, 205, 252],
      [296, 236, 390, 252],
      [454, 236, 557, 252],
    ],
    dates: donationDates(0.45),
  }],
  'cms.pdf': [{
    fields: [
      [130, 119, 300, 132],
      [87, 134, 234, 146], [280, 134, 366, 146], [467, 134, 575, 146],
      [87, 148, 575, 161],
      [105, 166, 252, 179],
      [24, 224, 96, 256],
      [239, 182, 339, 197], [390, 182, 575, 197],
      [178, 199, 337, 212], [389, 199, 575, 212],
      [246, 215, 374, 230], [452, 215, 563, 230],
      [181, 232, 558, 257],
      [164, 272, 247, 291], [298, 272, 448, 291], [494, 272, 575, 291],
      [137, 312, 571, 338],
      [138, 370, 305, 382], [405, 370, 575, 382],
      [138, 384, 305, 395], [405, 384, 575, 395],
      [138, 437, 305, 449], [405, 437, 575, 449],
      [138, 451, 305, 462], [405, 451, 575, 462],
      [138, 464, 575, 475],
      [188, 584, 296, 595], [465, 584, 575, 595],
      [525, 614, 571, 625],
      [337, 664, 476, 678],
    ],
    dates: [{ ends: [242, 297, 358], baseline: 661.8 }],
  }, {
    fields: [[382, 730, 453, 745], [512, 730, 574, 745]],
  }],
};

export const DATE_SIZE = 10;
export const DATE_COLOR = 0.12;

export function getWritingDate(now = new Date()) {
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  return ['year', 'month', 'day'].map((name) => date.find((part) => part.type === name).value).join('-');
}
