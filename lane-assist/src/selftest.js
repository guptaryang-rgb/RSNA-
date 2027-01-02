// One real road frame with a known answer (model/selftest.*, computed on a CPU by onnxruntime), so a
// phone GPU that computes the network wrongly is caught before it is trusted.
export const TEST_W = 320, TEST_H = 128, BLOCK = 8;

export function rgbToRgba(rgb) {
  const d = new Uint8ClampedArray(TEST_W * TEST_H * 4);
  for (let i = 0, j = 0; i < d.length; i += 4) { d[i] = rgb[j++]; d[i + 1] = rgb[j++]; d[i + 2] = rgb[j++]; d[i + 3] = 255; }
  return d;
}
export function blockMeans(mask) {
  const out = [];
  for (let y = 0; y < TEST_H; y += BLOCK) for (let x = 0; x < TEST_W; x += BLOCK) {
    let s = 0; for (let j = 0; j < BLOCK; j++) for (let i = 0; i < BLOCK; i++) s += mask[(y + j) * TEST_W + x + i];
    out.push(s / BLOCK / BLOCK);
  }
  return out;
}
/** Largest disagreement with the known answer; healthy GPUs are well under 0.05. */
export const selfTestError = (mask, blocks) => Math.max(...blockMeans(mask).map((v, i) => Math.abs(v - blocks[i])));
