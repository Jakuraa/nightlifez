import QRCode from "qrcode";

/**
 * A QR symbol as a plain module matrix, so the PDF can draw it as vector
 * rectangles (crisp at any print size, no PNG encoding, no third-party QR
 * service) and tests can paint the exact same matrix into a bitmap to decode it.
 */
export interface QrMatrix {
  /** Modules per side, excluding the quiet zone. */
  size: number;
  isDark(row: number, col: number): boolean;
}

/** Quiet zone required around the symbol by the QR spec, in modules. */
export const QR_QUIET_ZONE_MODULES = 4;

export function qrMatrix(payload: string): QrMatrix {
  if (!payload) throw new Error("QR payload is required.");
  // "M" (~15% recovery) keeps the symbol small for an ~80-char NLZ1 token while
  // tolerating a scuffed print or a cracked phone screen.
  const symbol = QRCode.create(payload, { errorCorrectionLevel: "M" });
  const { size, data } = symbol.modules;
  return {
    size,
    isDark: (row, col) => data[row * size + col] === 1
  };
}

/**
 * Horizontal runs of dark modules per row. Drawing one rectangle per run
 * instead of per module keeps the PDF content stream small.
 */
export function qrDarkRuns(matrix: QrMatrix): Array<{ row: number; col: number; length: number }> {
  const runs: Array<{ row: number; col: number; length: number }> = [];
  for (let row = 0; row < matrix.size; row++) {
    let col = 0;
    while (col < matrix.size) {
      if (!matrix.isDark(row, col)) {
        col++;
        continue;
      }
      const start = col;
      while (col < matrix.size && matrix.isDark(row, col)) col++;
      runs.push({ row, col: start, length: col - start });
    }
  }
  return runs;
}
