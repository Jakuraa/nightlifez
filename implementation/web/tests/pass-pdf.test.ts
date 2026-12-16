import test from "node:test";
import assert from "node:assert/strict";
import jsQR from "jsqr";
import { PDFDocument, decodePDFRawStream, type PDFArray, type PDFRawStream } from "pdf-lib";
import { signQrPayload, verifyQrPayload } from "../src/lib/auth.ts";
import {
  formatPassDateTime,
  renderPassPdf,
  toPdfSafeText,
  type PassPdfModel,
  type PassPdfTicket
} from "../src/lib/pdf/passDocument.ts";
import { qrMatrix } from "../src/lib/pdf/qrVector.ts";

/**
 * PDF passes reuse the existing signed NLZ1 ticket token as their QR, so the
 * existing scanner (verifyQrPayload + /api/staff/scan) accepts them unchanged.
 * These tests decode the QR out of the generated PDF itself, not just out of
 * the matrix, so a drawing bug cannot hide behind a passing unit test.
 */

process.env.NIGHTLIFEZ_AUTH_SECRET ??= "pass-pdf-test-secret-with-at-least-32-bytes";

function ticket(overrides: Partial<PassPdfTicket> = {}): PassPdfTicket {
  const ticketId = overrides.ticketCode ? `tkt_${overrides.ticketCode}` : "tkt_0123456789ab";
  const ticketCode = overrides.ticketCode ?? "NLZ-TKT-A1B2C3";
  return {
    ticketCode,
    qrToken: signQrPayload(ticketId, "evt_meetups_cbe", ticketCode),
    tierName: "Meetups Pass",
    holderName: "Priya Raman",
    seatLabel: null,
    status: "VALID",
    checkedInAt: null,
    ...overrides
  };
}

function model(overrides: Partial<PassPdfModel> = {}): PassPdfModel {
  return {
    bookingReference: "NLZ-REF-7Q2K",
    eventTitle: "NIGHTLIFEZ Meetups Coimbatore",
    venueName: "The Rooftop",
    cityName: "Coimbatore",
    startsAt: "2026-12-20T12:30:00.000Z",
    dateLabel: "Sat 20 Dec, 6 PM",
    demo: false,
    tickets: [ticket()],
    ...overrides
  };
}

async function pageStreams(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const parts: PDFRawStream[] = [];
    if (contents && "size" in contents) {
      const arr = contents as unknown as PDFArray;
      for (let i = 0; i < arr.size(); i++) parts.push(doc.context.lookup(arr.get(i)) as PDFRawStream);
    } else if (contents) {
      parts.push(contents as unknown as PDFRawStream);
    }
    return parts.map((s) => new TextDecoder().decode(decodePDFRawStream(s).decode())).join("\n");
  });
}

/** Rasterise only the pure-black filled rectangles (the QR modules) of one page. */
function rasteriseQr(stream: string, pageW: number, pageH: number, scale = 3): { data: Uint8ClampedArray; width: number; height: number } {
  const width = Math.ceil(pageW * scale);
  const height = Math.ceil(pageH * scale);
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const blocks = stream.split(/\nQ\n|\nQ$/);
  for (const block of blocks) {
    if (!/(^|\n)0 0 0 rg\n/.test(block) || !/\nf$|\nf\n/.test(`${block}\n`)) continue;
    const cm = block.match(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) cm/);
    const far = [...block.matchAll(/\n(-?[\d.]+) (-?[\d.]+) l/g)].map((m) => [Number(m[1]), Number(m[2])]);
    if (!cm || far.length === 0) continue;
    const x = Number(cm[1]);
    const y = Number(cm[2]);
    const w = Math.max(...far.map((p) => p[0]!));
    const h = Math.max(...far.map((p) => p[1]!));
    const x0 = Math.round(x * scale);
    const x1 = Math.round((x + w) * scale);
    const yTop = Math.round((pageH - (y + h)) * scale);
    const yBottom = Math.round((pageH - y) * scale);
    for (let py = yTop; py < yBottom; py++) {
      for (let px = x0; px < x1; px++) {
        const i = (py * width + px) * 4;
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
      }
    }
  }
  return { data, width, height };
}

/** Text drawn on a page, lines joined by spaces (wrapped titles read as one string). */
function pdfText(stream: string): string {
  return [...stream.matchAll(/<([0-9A-Fa-f]+)> Tj/g)]
    .map((m) => Buffer.from(m[1]!, "hex").toString("latin1"))
    .join(" ")
    .replace(/\u0097/g, "—"); // WinAnsi 0x97 is the em dash
}

test("PDF pass bytes begin with the %PDF- signature", async () => {
  const bytes = await renderPassPdf(model());
  assert.equal(Buffer.from(bytes.subarray(0, 5)).toString("latin1"), "%PDF-");
});

test("PDF pass QR decodes to the existing signed NLZ1 token and verifyQrPayload accepts it", async () => {
  const t = ticket();
  const bytes = await renderPassPdf(model({ tickets: [t] }));
  const doc = await PDFDocument.load(bytes);
  const { width, height } = doc.getPage(0).getSize();
  const [stream] = await pageStreams(bytes);
  const raster = rasteriseQr(stream!, width, height);
  const decoded = jsQR(raster.data, raster.width, raster.height);
  assert.ok(decoded, "QR drawn in the PDF must decode");
  assert.equal(decoded.data, t.qrToken);
  assert.match(decoded.data, /^NLZ1\./);
  const verified = verifyQrPayload(decoded.data);
  assert.equal(verified.validFormat, true);
  assert.equal(verified.ticketCode, t.ticketCode);
});

test("one page per ticket, each page carrying its own ticket's QR", async () => {
  const a = ticket({ ticketCode: "NLZ-TKT-AAAAAA" });
  const b = ticket({ ticketCode: "NLZ-TKT-BBBBBB", holderName: "Arjun K" });
  const bytes = await renderPassPdf(model({ tickets: [a, b] }));
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), 2);
  const streams = await pageStreams(bytes);
  const { width, height } = doc.getPage(1).getSize();
  const second = rasteriseQr(streams[1]!, width, height);
  assert.equal(jsQR(second.data, second.width, second.height)?.data, b.qrToken);
});

test("pass prints entry details and omits phone, email and payment details", async () => {
  const bytes = await renderPassPdf(model());
  const [stream] = await pageStreams(bytes);
  const text = pdfText(stream!);
  for (const expected of [
    "NIGHTLIFEZ Meetups Coimbatore",
    "MEETUPS PASS",
    "Priya Raman",
    "The Rooftop",
    "Coimbatore",
    "NLZ-TKT-A1B2C3",
    "NLZ-REF-7Q2K"
  ]) {
    assert.ok(text.includes(expected), `pass should print ${expected}`);
  }
  assert.ok(text.includes("Sun 20 Dec 2026, 6:00 PM IST"), "12:30 UTC prints as 6:00 PM in Asia/Kolkata");
  assert.doesNotMatch(text, /@|\+91|UTR|INR|₹|amount/i);
});

test("USED tickets show CHECKED IN and demo passes show the not-valid watermark", async () => {
  const used = await pageStreams(await renderPassPdf(model({ tickets: [ticket({ status: "USED" })] })));
  assert.ok(pdfText(used[0]!).includes("CHECKED IN"));
  const valid = await pageStreams(await renderPassPdf(model()));
  assert.ok(!pdfText(valid[0]!).includes("CHECKED IN"));
  assert.ok(!pdfText(valid[0]!).includes("NOT VALID FOR ENTRY"));

  const demo = await pageStreams(await renderPassPdf(model({ demo: true })));
  assert.ok(pdfText(demo[0]!).includes("DEMO — NOT VALID FOR ENTRY"));
});

test("names the standard fonts cannot draw fall back instead of throwing", async () => {
  assert.equal(toPdfSafeText("Zoë Müller"), "Zoe Muller");
  assert.equal(toPdfSafeText("பிரியா", "Pass holder"), "Pass holder");
  const bytes = await renderPassPdf(model({ tickets: [ticket({ holderName: "பிரியா" })], eventTitle: "Café ☕ Night" }));
  const [stream] = await pageStreams(bytes);
  const text = pdfText(stream!);
  assert.ok(text.includes("Pass holder"));
  assert.ok(text.includes("Cafe Night"));
});

test("date falls back to the booking label without a start time", () => {
  assert.equal(formatPassDateTime(null, "Sat 20 Dec, 6 PM"), "Sat 20 Dec, 6 PM");
  assert.equal(formatPassDateTime("not-a-date", ""), "To be announced");
});

test("a typical 4-ticket booking renders well inside the size and time budget", async () => {
  const tickets = ["A", "B", "C", "D"].map((s) => ticket({ ticketCode: `NLZ-TKT-${s.repeat(6)}` }));
  const started = performance.now();
  const bytes = await renderPassPdf(model({ tickets }));
  const elapsed = performance.now() - started;
  assert.ok(bytes.byteLength < 150_000, `PDF is ${bytes.byteLength} bytes`);
  assert.ok(elapsed < 1500, `render took ${elapsed.toFixed(0)}ms`);
});

test("QR matrix rejects an empty payload", () => {
  assert.throws(() => qrMatrix(""), /required/);
});
