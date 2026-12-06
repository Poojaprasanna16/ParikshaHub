import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

export const SHIFT_TIMES: Record<number, string> = {
  1: 'Day 1, 09:30 to 12:00',
  2: 'Day 1, 14:30 to 17:00',
  3: 'Day 2, 09:30 to 12:00',
};

/** Candidates must be at the centre an hour early; the gate closes half an hour before the start. */
const REPORTING: Record<number, [string, string]> = { 1: ['08:30', '09:00'], 2: ['13:30', '14:00'], 3: ['08:30', '09:00'] };

export interface CardContent {
  applicationNo: string;
  name: string;
  dateOfBirth: string;
  category?: string;
  centreId: number;
  centreName: string;
  district: number;
  districtName: string;
  shift: number;
  seatNo: number;
  groundFloor: boolean;
  needsScribe: boolean;
  version: number;
  photo?: Buffer;
  verifyUrl: string;
  /** A trial card: printed with a clear warning, and not valid for the exam. */
  trial?: boolean;
}

const NAVY = '#0b2a5b';
const GOLD = '#f2a900';
const GREY = '#5b6573';
const LINE = '#c7ccd4';

const INSTRUCTIONS = [
  'Bring a printed copy of this admit card and one original photo ID (the Aadhaar card).',
  `Reach the centre at the reporting time. The gate closes at the entry closing time; nobody is let in after it.`,
  'Mobile phones, smart watches, calculators and any electronic device are not allowed in the hall.',
  'Sit only at the seat number shown here. Candidates with a scribe or a ground floor seat will be guided at the gate.',
  'The QR code can be scanned to check this card. A card replaced by a newer one stops being valid.',
];

export async function renderCard(card: CardContent): Promise<Buffer> {
  const qr = await QRCode.toBuffer(card.verifyUrl, { margin: 1, width: 240 });
  const doc = new PDFDocument({ size: 'A4', margin: 0 });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const L = 40;
  const W = 515;
  const [report, gate] = REPORTING[card.shift] ?? ['', ''];

  // Header band
  doc.rect(0, 0, 595, 92).fill(NAVY);
  doc.rect(0, 92, 595, 4).fill(GOLD);
  doc.fillColor('white').font('Helvetica-Bold').fontSize(18).text('SAPTAGIRI STATE RECRUITMENT BOARD', L, 24, { width: W, align: 'center' });
  doc.font('Helvetica').fontSize(10).text('(a fictional board, for demonstration)', L, 47, { width: W, align: 'center' });
  doc.font('Helvetica-Bold').fontSize(13).text('SAPTAGIRI STATE RECRUITMENT EXAMINATION', L, 64, { width: W, align: 'center' });

  // Title
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(20).text('ADMIT CARD', L, 112, { width: W, align: 'center' });
  doc.fillColor(GREY).font('Helvetica').fontSize(9).text(
    card.trial ? 'TRIAL CARD: NOT VALID FOR THE EXAMINATION' : `Version ${card.version}`,
    L, 137, { width: W, align: 'center' },
  );
  if (card.trial) doc.rect(L, 133, 0, 0); // keeps the layout the same for both

  // Photo and candidate details
  const top = 165;
  const photoX = L + W - 110;
  doc.rect(photoX, top, 110, 135).lineWidth(1).strokeColor(LINE).stroke();
  if (card.photo) {
    doc.image(card.photo, photoX + 3, top + 3, { fit: [104, 129], align: 'center', valign: 'center' });
  } else {
    doc.fillColor(GREY).fontSize(8).text('No photo on file', photoX, top + 62, { width: 110, align: 'center' });
  }

  const fields: [string, string][] = [
    ['Application number', card.applicationNo],
    ['Candidate name', card.name.toUpperCase()],
    ['Date of birth', card.dateOfBirth],
  ];
  let y = top;
  for (const [label, value] of fields) {
    doc.fillColor(GREY).font('Helvetica').fontSize(8).text(label.toUpperCase(), L, y, { width: 380 });
    doc.fillColor('black').font('Helvetica-Bold').fontSize(13).text(value, L, y + 11, { width: 380 });
    y += 45;
  }

  // Exam details table
  const rows: [string, string][] = [
    ['Exam centre', `${card.centreName}`],
    ['Centre code and district', `Centre ${card.centreId}, ${card.districtName} (district ${card.district})`],
    ['Exam shift', SHIFT_TIMES[card.shift] ?? String(card.shift)],
    ['Reporting time', report ? `${report}  (entry closes at ${gate})` : '—'],
    ['Seat number', `${card.seatNo}${card.groundFloor ? '  (ground floor)' : ''}`],
    ['Scribe', card.needsScribe ? 'Yes, arranged by the centre' : 'No'],
  ];
  let ty = 322;
  const rowH = 30;
  doc.lineWidth(1).strokeColor(LINE);
  for (const [label, value] of rows) {
    doc.rect(L, ty, 170, rowH).fillAndStroke('#eef2f8', LINE);
    doc.rect(L + 170, ty, W - 170, rowH).stroke();
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(9).text(label, L + 10, ty + 10, { width: 155 });
    doc.fillColor('black').font('Helvetica').fontSize(10).text(value, L + 180, ty + (value.length > 62 ? 5 : 10), { width: W - 190 });
    ty += rowH;
  }

  // Instructions
  let iy = ty + 18;
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(10).text('INSTRUCTIONS TO THE CANDIDATE', L, iy);
  iy += 16;
  doc.fillColor('black').font('Helvetica').fontSize(8.5);
  INSTRUCTIONS.forEach((line, i) => {
    doc.text(`${i + 1}.  ${line}`, L, iy, { width: W });
    iy += doc.heightOfString(`${i + 1}.  ${line}`, { width: W }) + 4;
  });

  // Signatures and QR
  const by = Math.max(iy + 16, 690);
  doc.image(qr, L, by, { width: 100 });
  doc.fillColor(GREY).fontSize(7.5).text('Scan to check that this card is valid.', L, by + 102, { width: 100, align: 'center' });
  doc.lineWidth(0.8).strokeColor('black');
  doc.moveTo(L + 170, by + 70).lineTo(L + 340, by + 70).stroke();
  doc.fillColor('black').fontSize(8).text('Candidate signature (at the centre)', L + 170, by + 74, { width: 170, align: 'center' });
  doc.moveTo(L + 365, by + 70).lineTo(L + W, by + 70).stroke();
  doc.text('Invigilator signature', L + 365, by + 74, { width: W - 365, align: 'center' });

  // Footer
  doc.rect(0, 812, 595, 30).fill(NAVY);
  doc.fillColor('white').fontSize(8).text('This is a computer generated admit card. Saptagiri State Recruitment Board is fictional.', L, 823, { width: W, align: 'center' });

  if (card.trial) {
    doc.save().rotate(-30, { origin: [300, 430] }).font('Helvetica-Bold').fontSize(110).fillColor('red').fillOpacity(0.12).text('TRIAL', 110, 380, { lineBreak: false }).restore();
  }
  doc.end();
  return done;
}
