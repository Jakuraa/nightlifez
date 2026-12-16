import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { QR_QUIET_ZONE_MODULES, qrDarkRuns, qrMatrix } from "./qrVector.ts";

/**
 * Everything printed on a pass. Deliberately contains no phone number, email
 * address or payment detail: a pass is shown to door staff and is often
 * forwarded, so it carries only what entry needs.
 */
export interface PassPdfTicket {
  ticketCode: string;
  /** The existing signed NLZ1 token (signQrPayload). Printed verbatim as the QR. */
  qrToken: string;
  tierName: string;
  holderName: string;
  seatLabel: string | null;
  status: "VALID" | "USED";
  checkedInAt: string | null;
}

export interface PassPdfModel {
  bookingReference: string;
  eventTitle: string;
  venueName: string;
  cityName: string | null;
  /** ISO start time; formatted in Asia/Kolkata. Falls back to dateLabel when absent. */
  startsAt: string | null;
  dateLabel: string;
  /** Demo bookings and demo deployments get an unmistakable watermark. */
  demo: boolean;
  tickets: PassPdfTicket[];
}

// 105 x 190 mm portrait: the shape of the on-screen ticket, prints on A4 at 100%.
const PAGE_W = 297.64;
const PAGE_H = 538.58;
const MARGIN = 22;

const INK = rgb(0.035, 0.039, 0.051);
const PANEL = rgb(0.09, 0.1, 0.137);
const LINE = rgb(0.25, 0.26, 0.31);
const TEXT = rgb(0.96, 0.96, 0.97);
const MUTED = rgb(0.68, 0.69, 0.74);
const LIME = rgb(0.843, 1, 0.247);
const PINK = rgb(1, 0.235, 0.741);
const WHITE = rgb(1, 1, 1);
const BLACK = rgb(0, 0, 0);

export const PASS_TIMEZONE = "Asia/Kolkata";

/**
 * The standard PDF fonts only encode WinAnsi. Rather than throw on a name the
 * font cannot draw, fold accents away and drop what is left outside printable
 * ASCII (plus the dash and middle dot used in labels). Callers supply a
 * fallback for text that folds to nothing, e.g. a name in a non-Latin script.
 */
export function toPdfSafeText(value: string | null | undefined, fallback = ""): string {
  const folded = String(value ?? "")
    .replace(/[  -​  　]/g, " ")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7e—·]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return folded || fallback;
}

export function formatPassDateTime(startsAt: string | null, dateLabel: string): string {
  if (startsAt) {
    const date = new Date(startsAt);
    if (!Number.isNaN(date.getTime())) {
      // Assemble from parts: separator punctuation differs between ICU builds
      // (Node vs Workers), the parts themselves do not.
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: PASS_TIMEZONE,
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true
      }).formatToParts(date);
      const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
      return `${part("weekday")} ${part("day")} ${part("month")} ${part("year")}, ${part("hour")}:${part("minute")} ${part("dayPeriod").toUpperCase()} IST`;
    }
  }
  return toPdfSafeText(dateLabel, "To be announced");
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number, maxLines: number): string[] {
  const words = text.split(" ").filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = word;
    if (lines.length === maxLines) break;
  }
  if (current && lines.length < maxLines) lines.push(current);
  if (lines.length === maxLines && words.join(" ") !== lines.join(" ")) {
    let last = lines[maxLines - 1]!;
    while (last.length > 1 && font.widthOfTextAtSize(`${last}...`, size) > maxWidth) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}...`;
  }
  return lines.length ? lines : [""];
}

function fitText(text: string, font: PDFFont, size: number, maxWidth: number): string {
  return wrapText(text, font, size, maxWidth, 1)[0]!;
}

interface Fonts {
  regular: PDFFont;
  bold: PDFFont;
  mono: PDFFont;
}

function drawLabelValue(
  page: PDFPage,
  fonts: Fonts,
  label: string,
  value: string,
  x: number,
  y: number,
  width: number
): void {
  page.drawText(label, { x, y, size: 6.5, font: fonts.mono, color: MUTED });
  page.drawText(fitText(value, fonts.bold, 10, width), { x, y: y - 13, size: 10, font: fonts.bold, color: TEXT });
}

function drawTicketPage(doc: PDFDocument, fonts: Fonts, model: PassPdfModel, ticket: PassPdfTicket, index: number): void {
  const page = doc.addPage([PAGE_W, PAGE_H]);
  const innerW = PAGE_W - MARGIN * 2;

  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: INK });
  page.drawRectangle({
    x: 10,
    y: 10,
    width: PAGE_W - 20,
    height: PAGE_H - 20,
    color: PANEL,
    borderColor: LINE,
    borderWidth: 1
  });

  let y = PAGE_H - MARGIN - 18;
  page.drawText("NIGHTLIFEZ", { x: MARGIN, y, size: 14, font: fonts.bold, color: TEXT });
  const tag = "OFFICIAL ENTRY PASS";
  const tagW = fonts.mono.widthOfTextAtSize(tag, 6.5);
  page.drawText(tag, { x: PAGE_W - MARGIN - tagW, y: y + 3, size: 6.5, font: fonts.mono, color: MUTED });

  y -= 40;
  const tier = toPdfSafeText(ticket.tierName, "Entry pass").toUpperCase();
  page.drawText(fitText(tier, fonts.mono, 8, innerW), { x: MARGIN, y, size: 8, font: fonts.mono, color: LIME });

  y -= 24;
  const titleLines = wrapText(toPdfSafeText(model.eventTitle, "NIGHTLIFEZ event"), fonts.bold, 19, innerW, 3);
  for (const line of titleLines) {
    page.drawText(line, { x: MARGIN, y, size: 19, font: fonts.bold, color: TEXT });
    y -= 22;
  }

  y -= 4;
  page.drawRectangle({ x: MARGIN, y, width: innerW * 0.6, height: 1.2, color: LIME });
  page.drawRectangle({ x: MARGIN + innerW * 0.6, y, width: innerW * 0.4, height: 1.2, color: PINK });

  y -= 24;
  const colW = innerW / 2 - 6;
  const venue = toPdfSafeText(model.venueName, "Shared by organiser");
  const city = toPdfSafeText(model.cityName, "-");
  drawLabelValue(page, fonts, "PASS HOLDER", toPdfSafeText(ticket.holderName, "Pass holder"), MARGIN, y, innerW);
  y -= 34;
  drawLabelValue(page, fonts, "DATE & TIME", formatPassDateTime(model.startsAt, model.dateLabel), MARGIN, y, innerW);
  y -= 34;
  drawLabelValue(page, fonts, "VENUE", venue, MARGIN, y, colW);
  drawLabelValue(page, fonts, "CITY", city, MARGIN + colW + 12, y, colW);
  if (ticket.seatLabel) {
    y -= 34;
    drawLabelValue(page, fonts, "SEAT", toPdfSafeText(ticket.seatLabel, "-"), MARGIN, y, innerW);
  }

  // QR: white plate with the spec quiet zone, dark runs drawn as rectangles.
  const matrix = qrMatrix(ticket.qrToken);
  const qrSide = 150;
  const modulePt = qrSide / (matrix.size + QR_QUIET_ZONE_MODULES * 2);
  const qrX = (PAGE_W - qrSide) / 2;
  const qrY = 92;
  page.drawRectangle({ x: qrX, y: qrY, width: qrSide, height: qrSide, color: WHITE });
  const origin = QR_QUIET_ZONE_MODULES * modulePt;
  for (const run of qrDarkRuns(matrix)) {
    page.drawRectangle({
      x: qrX + origin + run.col * modulePt,
      y: qrY + qrSide - origin - (run.row + 1) * modulePt,
      width: run.length * modulePt,
      height: modulePt,
      color: BLACK
    });
  }

  const code = toPdfSafeText(ticket.ticketCode);
  const codeW = fonts.mono.widthOfTextAtSize(code, 11);
  page.drawText(code, { x: (PAGE_W - codeW) / 2, y: 74, size: 11, font: fonts.mono, color: LIME });
  const ref = `BOOKING ${toPdfSafeText(model.bookingReference)}  ·  PASS ${index + 1} OF ${model.tickets.length}`;
  const refW = fonts.mono.widthOfTextAtSize(ref, 6.5);
  page.drawText(ref, { x: (PAGE_W - refW) / 2, y: 60, size: 6.5, font: fonts.mono, color: MUTED });

  const foot = "One entry per QR. Valid only when it scans as valid at the door.";
  const footW = fonts.regular.widthOfTextAtSize(foot, 6.5);
  page.drawText(foot, { x: (PAGE_W - footW) / 2, y: 30, size: 6.5, font: fonts.regular, color: MUTED });

  if (ticket.status === "USED") {
    const bannerY = qrY + qrSide / 2 - 14;
    page.drawRectangle({ x: 10, y: bannerY, width: PAGE_W - 20, height: 28, color: PINK, opacity: 0.92 });
    const label = "CHECKED IN";
    const w = fonts.bold.widthOfTextAtSize(label, 14);
    page.drawText(label, { x: (PAGE_W - w) / 2, y: bannerY + 9, size: 14, font: fonts.bold, color: WHITE });
  }

  if (model.demo) {
    const mark = "DEMO — NOT VALID FOR ENTRY";
    page.drawText(mark, {
      x: 46,
      y: 150,
      size: 20,
      font: fonts.bold,
      color: PINK,
      opacity: 0.55,
      rotate: degrees(52)
    });
  }
}

/**
 * Render one page per ticket. Pure function of the model: no database, no
 * filesystem and no network, so it runs unchanged on Node and on Workers.
 */
export async function renderPassPdf(model: PassPdfModel): Promise<Uint8Array> {
  if (model.tickets.length === 0) throw new Error("No printable tickets.");
  const doc = await PDFDocument.create();
  doc.setTitle(`NIGHTLIFEZ pass ${toPdfSafeText(model.bookingReference)}`);
  doc.setAuthor("NIGHTLIFEZ");
  doc.setCreator("NIGHTLIFEZ");
  doc.setProducer("NIGHTLIFEZ");
  const fonts: Fonts = {
    regular: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    mono: await doc.embedFont(StandardFonts.Courier)
  };
  model.tickets.forEach((ticket, index) => drawTicketPage(doc, fonts, model, ticket, index));
  return doc.save();
}
