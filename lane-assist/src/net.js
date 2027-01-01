// Runs the converted YOLOP graph on TensorFlow.js. No WebAssembly anywhere (see docs/DESIGN.md).
/* global tf */
import { rgbToRgba, selfTestError, TEST_W, TEST_H } from './selftest.js';
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

function halfToFloat(u16) {
  const out = new Float32Array(u16.length);
  for (let i = 0; i < u16.length; i++) {
    const h = u16[i], s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
    out[i] = e === 0 ? s * m * 5.960464477539063e-8 : s * (1 + m / 1024) * 2 ** (e - 15);
  }
  return out;
}

// Hard-swish as one GPU pass instead of three; it follows most of the network's convs.
function registerHardSwish() {
  tf.registerKernel({
    kernelName: 'HardSwish', backendName: 'webgl', kernelFunc: ({ inputs, backend }) => backend.compileAndRun({
      variableNames: ['A'], packedInputs: true, packedOutput: true, outputShape: inputs.x.shape,
      userCode: 'void main() { vec4 x = getAAtOutCoords(); setOutput(x * clamp(x / 6.0 + 0.5, 0.0, 1.0)); }',
    }, [inputs.x]),
  });
  tf.registerKernel({
    kernelName: 'HardSwish', backendName: 'webgpu', kernelFunc: ({ inputs, backend }) => {
      const shape = inputs.x.shape, n = shape.reduce((a, b) => a * b, 1);
      return backend.runWebGPUProgram({
        variableNames: ['A'], outputShape: shape, shaderKey: 'hardswish', size: true, workgroupSize: [64, 1, 1],
        dispatchLayout: { x: shape.map((_, i) => i) }, dispatch: [Math.ceil(n / 64), 1, 1],
        getUserCode: () => `fn main(index : i32) { if (index < uniforms.size) { let x = getAByOutputIndex(index);
          setOutputAtIndex(index, x * clamp(x / 6.0 + 0.5, 0.0, 1.0)); } }`,
      }, [inputs.x], 'float32');
    },
  });
}
const hswishSlow = x => tf.tidy(() => tf.mul(x, tf.div(tf.relu6(tf.add(x, 3)), 6)));
const hswishFast = x => tf.engine().runKernel('HardSwish', { x });

async function pickHardSwish() {
  const x = tf.tensor4d(Float32Array.from({ length: 2 * 3 * 4 * 5 }, (_, i) => (i - 60) / 8), [2, 3, 4, 5]);
  let good = false;
  try {
    const a = hswishFast(x), b = hswishSlow(x), [p, q] = [await a.data(), await b.data()];
    good = p.length === q.length && p.every((v, i) => Math.abs(v - q[i]) < 1e-3);
    tf.dispose([a, b]);
  } catch (e) { console.warn('fast hard-swish unavailable', e); }
  x.dispose();
  return good ? hswishFast : hswishSlow;
}

export class LaneNet {
  /** prefer: 'webgpu' | 'webgl' | null (auto). onProgress(0..1) */
  static async load(base, { prefer = null, onProgress = () => {} } = {}) {
    registerHardSwish();
    const order = prefer ? [prefer] : ['gpu' in navigator ? 'webgpu' : null, 'webgl'].filter(Boolean);
    const [graph, ref, road, buf] = await Promise.all([...['yolop-lane.json', 'selftest.json'].map(f => fetch(base + f).then(ok).then(r => r.json())),
      fetch(base + 'selftest.rgb').then(ok).then(r => r.arrayBuffer()), fetchWithProgress(base + 'yolop-lane.bin', onProgress)]);
    let last;
    for (const backend of order) {
      let net = null;
      try {
        if (!(await tf.setBackend(backend))) throw new Error(backend + ' unavailable');
        await tf.ready();
        net = new LaneNet(graph, buf);
        net.backend = backend; net.hswish = await pickHardSwish(); net.fast = net.hswish === hswishFast;
        net.testImage = rgbToRgba(new Uint8Array(road)); net.testBlocks = ref.blocks;
        net.selfTest = await net.checkSelf();
        if (!(net.selfTest < 0.05)) throw new Error(`self-test off by ${net.selfTest}`);
        return net;
      } catch (e) { last = e; tf.dispose(net?.w ?? []); console.warn('backend failed', backend, e); }
    }
    throw new Error(`No usable GPU backend: ${last?.message ?? 'none'}`);
  }

  constructor(graph, buf) {
    this.graph = graph;
    const all = halfToFloat(new Uint16Array(buf));
    this.w = graph.weights.map(({ shape, offset }) => tf.keep(tf.tensor(all.slice(offset, offset + shape.reduce((a, b) => a * b, 1)), shape)));
    // what each output needs, and when each intermediate can be freed
    this.plan = [true, false].map(det => {
      const outs = det ? [graph.lane, ...graph.det] : [graph.lane], need = new Set(), stack = [...outs];
      while (stack.length) { const i = stack.pop(); if (!need.has(i)) { need.add(i); stack.push(...graph.nodes[i].in); } }
      const order = [...need].sort((a, b) => a - b), lastUse = new Map();
      for (const i of order) for (const j of graph.nodes[i].in) lastUse.set(j, i);
      const free = new Map(); for (const [j, i] of lastUse) if (!outs.includes(j)) free.set(i, [...(free.get(i) ?? []), j]);
      return { order, free, outs };
    });
  }

  async checkSelf() { return selfTestError((await this.run(this.testImage, TEST_W, TEST_H, false)).mask, this.testBlocks); }

  #op(n, v) {
    const x = v[n.in[0]];
    switch (n.op) {
      case 'conv': {
        const act = n.act === 'leaky' ? { activation: 'leakyrelu', leakyreluAlpha: 0.1 } : {};
        const y = tf.fused.conv2d({ x, filter: this.w[n.w], bias: this.w[n.b], strides: n.stride, pad: n.pad, dimRoundingMode: 'floor', ...act });
        if (n.act !== 'hswish') return y;
        const z = this.hswish(y); y.dispose(); return z;
      }
      case 'add': return tf.add(x, v[n.in[1]]);
      case 'concat': return tf.concat(n.in.map(i => v[i]), 3);
      case 'pool5': return tf.maxPool(x, 5, 1, 'same');
      case 'up2': return tf.image.resizeNearestNeighbor(x, [x.shape[1] * 2, x.shape[2] * 2]);
      case 'sigmoid': return tf.sigmoid(x);
      default: throw new Error('op ' + n.op);
    }
  }

  /** rgba: Uint8ClampedArray w*h*4. Returns {mask, heads|null}; mask is 0..1, w*h. */
  async run(rgba, w, h, wantCars) {
    const px = (this.px?.length === w * h * 3 ? this.px : (this.px = new Float32Array(w * h * 3)));
    for (let i = 0, j = 0; i < rgba.length; i += 4) for (let c = 0; c < 3; c++) px[j++] = (rgba[i + c] / 255 - MEAN[c]) / STD[c];
    const { order, free, outs } = this.plan[wantCars ? 0 : 1], v = [];
    for (const i of order) {
      const n = this.graph.nodes[i];
      v[i] = n.op === 'input' ? tf.tensor4d(px.slice(), [1, h, w, 3]) : this.#op(n, v);
      for (const j of free.get(i) ?? []) v[j].dispose();
    }
    const mask = tf.tidy(() => tf.sub(tf.slice(v[outs[0]], [0, 0, 0, 1], [1, h, w, 1]), tf.slice(v[outs[0]], [0, 0, 0, 0], [1, h, w, 1])));
    const res = [mask, ...outs.slice(1).map(i => v[i])];
    try {
      const [m, ...heads] = await Promise.all(res.map(t => t.data()));
      return { mask: m, heads: wantCars ? heads : null };
    } finally { tf.dispose([v[outs[0]], ...res]); }
  }
}

const ok = r => { if (!r.ok) throw new Error(`${r.status} loading ${r.url}`); return r; };
async function fetchWithProgress(url, onProgress) {
  const r = ok(await fetch(url)), total = +r.headers.get('content-length') || 15.2e6, parts = [];
  if (!r.body?.getReader) return r.arrayBuffer();
  let got = 0;
  for (const rd = r.body.getReader(); ;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress(Math.min(1, got / total)); }
  const out = new Uint8Array(got); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out.buffer;
}
