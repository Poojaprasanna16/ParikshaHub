import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

export const SHIFT_TIMES: Record<number, string> = {
  1: 'Day 1, 09:30 to 12:00',
  2: 'Day 1, 14:30 to 17:00',
  3: 'Day 2, 09:30 to 12:00',
};

export interface CardContent {
  applicationNo: string;
  name: string;
  dateOfBirth: string;
  centreId: number;
  district: number;
  shift: number;
  seatNo: number;
  groundFloor: boolean;
  needsScribe: boolean;
  version: number;
  photo?: Buffer;
  verifyUrl: string;
}

export async function renderCard(card: CardContent): Promise<Buffer> {
  const qr = await QRCode.toBuffer(card.verifyUrl, { margin: 1, width: 240 });
  const doc = new PDFDocument({ size: 'A5', margin: 32 });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.fontSize(14).text('Saptagiri State Recruitment Board (fictional)');
  doc.fontSize(11).text(`Admit card, version ${card.version}`);
  if (card.photo) {
    doc.image(card.photo, 290, 80, { fit: [90, 110] });
  } else {
    doc.rect(290, 80, 90, 110).stroke().fontSize(8).text('No photo on file', 298, 130, { width: 76 });
  }

  const rows: [string, string][] = [
    ['Application', card.applicationNo],
    ['Name', card.name],
    ['Date of birth', card.dateOfBirth],
    ['Centre', `${card.centreId} (district ${card.district})`],
    ['Shift', SHIFT_TIMES[card.shift] ?? String(card.shift)],
    ['Seat', `${card.seatNo}${card.groundFloor ? ', ground floor' : ''}`],
    ['Scribe', card.needsScribe ? 'Yes' : 'No'],
  ];
  let y = 90;
  for (const [label, value] of rows) {
    doc.fontSize(8).text(label, 32, y).fontSize(11).text(value, 32, y + 10, { width: 245 });
    y += 36;
  }
  doc.image(qr, 32, y + 10, { width: 110 });
  doc.fontSize(8).text('Scan to check that this card is still valid.', 150, y + 50, { width: 200 });
  doc.end();
  return done;
}
