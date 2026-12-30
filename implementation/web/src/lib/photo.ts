/** Makes any photo fit, in the browser, before it is sent. Nothing is ever stretched. */
export interface Shape { w: number; h: number; name: string }
export const WIDE: Shape = { w: 1500, h: 1000, name: "wide" };
export const SQUARE: Shape = { w: 1200, h: 1200, name: "square" };
export type Fit = "crop" | "whole";
/** Close to our shape: fill it and cut a little. A poster or a panorama: show all of it on its own soft background. */
export const fitFor = (w: number, h: number, s: Shape = WIDE): Fit => { const r = w / h / (s.w / s.h); return r > 0.8 && r < 1.25 ? "crop" : "whole"; };
/** The part of the photo that is used. move: 0 to 100, where the cut sits. */
export function cropBox(w: number, h: number, s: Shape, move = 50): { x: number; y: number; w: number; h: number } { const k = Math.min(w / s.w, h / s.h), cw = s.w * k, ch = s.h * k, m = Math.max(0, Math.min(100, move)) / 100; return { x: (w - cw) * m, y: (h - ch) * m, w: cw, h: ch }; }
export interface Quality { ok: boolean; level: "good" | "soft" | "bad"; say: string }
/** Sharpness and light, from a small grey copy. `sharp` is the variance of a Laplace filter. */
export function judge(w: number, h: number, grey: Uint8ClampedArray | number[], gw: number, gh: number): Quality {
  if (Math.min(w, h) < 300) return { ok: false, level: "bad", say: `This photo is only ${w} × ${h} pixels. It would look broken. Please send the original, not a screenshot or a forwarded copy.` };
  let n = 0, sum = 0, sq = 0, light = 0; for (const g of grey) light += g; light /= Math.max(1, grey.length);
  for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) { const i = y * gw + x, v = 4 * grey[i]! - grey[i - 1]! - grey[i + 1]! - grey[i - gw]! - grey[i + gw]!; n++; sum += v; sq += v * v; } const sharp = n ? sq / n - (sum / n) ** 2 : 0;
  if (Math.min(w, h) < 600) return { ok: true, level: "soft", say: `Only ${w} × ${h} pixels, so it looks a bit soft on big screens. A photo of 1500 × 1000 or more is better.` };
  if (sharp < 25) return { ok: true, level: "soft", say: "This photo looks blurry. A sharp one sells more tickets." }; if (light < 28) return { ok: true, level: "soft", say: "This photo is very dark. A brighter one shows the mood better." };
  return { ok: true, level: "good", say: "Sharp and big enough ✓" };
}
export async function openPhoto(f: File): Promise<ImageBitmap> { if (f.size > 40 * 1024 * 1024) throw new Error("This file is too big. Please use a photo below 40 MB."); if (/^video\//.test(f.type)) throw new Error("This is a video. Put the link to it under “Map, video and more photos”."); try { return await createImageBitmap(f, { imageOrientation: "from-image" }); } catch { throw new Error("This phone cannot open this kind of photo. Please save it as JPG and try again."); } }
export function qualityOf(b: ImageBitmap): Quality { const k = 320 / Math.max(b.width, b.height), w = Math.max(3, Math.round(b.width * Math.min(1, k))), h = Math.max(3, Math.round(b.height * Math.min(1, k))), c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d", { willReadFrequently: true })!; x.drawImage(b, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data, g = new Uint8ClampedArray(w * h); for (let i = 0; i < g.length; i++) g[i] = 0.3 * d[i * 4]! + 0.59 * d[i * 4 + 1]! + 0.11 * d[i * 4 + 2]!; return judge(b.width, b.height, g, w, h); }
/** Draws the finished picture. A small photo is not blown up more than 2 times. */
export function draw(b: ImageBitmap, c: HTMLCanvasElement, s: Shape, fit: Fit, move: number): void {
  const k = Math.min(1, fit === "crop" ? (2 * Math.min(b.width / s.w, b.height / s.h)) : 1), W = Math.max(600, Math.round(s.w * k)), H = Math.round((W * s.h) / s.w); c.width = W; c.height = H; const x = c.getContext("2d")!; x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
  const p = cropBox(b.width, b.height, s, fit === "crop" ? move : 50); if (fit === "crop") { x.drawImage(b, p.x, p.y, p.w, p.h, 0, 0, W, H); return; }
  // the background is the photo itself: very small first, then big, which blurs it on every phone, also without filter support
  const t = document.createElement("canvas"); t.width = 24; t.height = Math.max(2, Math.round((24 * s.h) / s.w)); const y = t.getContext("2d")!; y.imageSmoothingQuality = "high"; y.drawImage(b, p.x, p.y, p.w, p.h, 0, 0, t.width, t.height); const u = document.createElement("canvas"); u.width = 150; u.height = Math.round((150 * s.h) / s.w); const z = u.getContext("2d")!; z.imageSmoothingQuality = "high"; z.drawImage(t, 0, 0, u.width, u.height); x.drawImage(u, -W * 0.04, -H * 0.04, W * 1.08, H * 1.08); x.fillStyle = "rgba(11,13,20,.38)"; x.fillRect(0, 0, W, H);
  const q = Math.min(W / b.width, H / b.height), w = b.width * q, h = b.height * q; x.shadowColor = "rgba(0,0,0,.45)"; x.shadowBlur = 40; x.drawImage(b, (W - w) / 2, (H - h) / 2, w, h); x.shadowBlur = 0;
}
export const toJpeg = (c: HTMLCanvasElement): Promise<Blob> => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Please try another photo."))), "image/jpeg", 0.87));
