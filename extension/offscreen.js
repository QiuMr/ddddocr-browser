/* 验证码助手 · offscreen 推理宿主
 * 常驻一个 ORT Web 会话（wasm-only 运行时），收 dataURL -> 灰度/缩放/归一化 -> 推理 -> CTC 解码。
 */
import * as ort from './ort/ort.wasm.min.mjs';

ort.env.wasm.wasmPaths = chrome.runtime.getURL('ort/');
ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';

const CHARSET = ['', ...'6fpLYw3FmXGxiTNvcBnQHKWPrlEZs2zDO41tbou9j085eARgkSI7dVJahqUMyC'];
const NCLS = 63;
const IN_W = 200;
const IN_H = 64;

let session = null;
let loadMs = 0;
let chain = Promise.resolve();

function getSession() {
  if (!session) {
    session = (async () => {
      const t0 = performance.now();
      const buf = await (await fetch(chrome.runtime.getURL('model/ddddocr.ort'))).arrayBuffer();
      const s = await ort.InferenceSession.create(buf, { executionProviders: ['wasm'] });
      loadMs = performance.now() - t0;
      const zero = new ort.Tensor('float32', new Float32Array(IN_W * IN_H), [1, 1, IN_H, IN_W]);
      await s.run({ input1: zero });
      try {
        chrome.runtime.sendMessage({
          type: 'va:model-ready',
          info: { loadMs, bytes: buf.byteLength, version: ort.env.versions.web }
        });
      } catch (_) {}
      return s;
    })().catch((e) => { session = null; throw e; });
  }
  return session;
}

/* ------------- 图像解码 ------------- */

async function canvasFrom(payload) {
  if (!payload.dataUrl) throw new Error('没有可用的图像数据');
  const blob = await (await fetch(payload.dataUrl)).blob();
  let bmp;
  try {
    bmp = await createImageBitmap(blob);
  } catch (e) {
    throw new Error('图片解码失败（' + (blob.type || '未知格式') + '）');
  }

  if (payload.capture) {
    const dpr = payload.dpr || 1;
    const sx = Math.min(Math.max(0, Math.round(payload.capture.x * dpr)), bmp.width - 1);
    const sy = Math.min(Math.max(0, Math.round(payload.capture.y * dpr)), bmp.height - 1);
    const sw = Math.min(bmp.width - sx, Math.max(1, Math.round(payload.capture.w * dpr)));
    const sh = Math.min(bmp.height - sy, Math.max(1, Math.round(payload.capture.h * dpr)));
    const cv = new OffscreenCanvas(sw, sh);
    cv.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
    return cv;
  }

  const cv = new OffscreenCanvas(bmp.width, bmp.height);
  cv.getContext('2d').drawImage(bmp, 0, 0);
  return cv;
}

/* ------------- 灰度 + 双线性缩放（和 Python 侧 cv2.resize 对齐） ------------- */

function grayBilinear(canvas, W = IN_W, H = IN_H) {
  const w = canvas.width, h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, w, h);

  const gray = new Float32Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = 0.114 * data[p + 2] + 0.587 * data[p + 1] + 0.299 * data[p];
  }

  const out = new Float32Array(W * H);
  const sx = w / W, sy = h / H;
  for (let y = 0; y < H; y++) {
    const fy = (y + 0.5) * sy - 0.5;
    let y0 = Math.floor(fy);
    let wy = fy - y0;
    if (y0 < 0) { y0 = 0; wy = 0; }
    const y1 = Math.min(y0 + 1, h - 1);
    for (let x = 0; x < W; x++) {
      const fx = (x + 0.5) * sx - 0.5;
      let x0 = Math.floor(fx);
      let wx = fx - x0;
      if (x0 < 0) { x0 = 0; wx = 0; }
      const x1 = Math.min(x0 + 1, w - 1);
      const v00 = gray[y0 * w + x0], v01 = gray[y0 * w + x1];
      const v10 = gray[y1 * w + x0], v11 = gray[y1 * w + x1];
      const v = (v00 * (1 - wx) + v01 * wx) * (1 - wy) + (v10 * (1 - wx) + v11 * wx) * wy;
      out[y * W + x] = (v - 127.5) / 127.5;
    }
  }
  return out;
}

/* ------------- CTC 解码 ------------- */

function decode(logits) {
  const seqLen = Math.floor(logits.length / NCLS);
  let text = '', last = -1;
  let confSum = 0, confN = 0;

  for (let t = 0; t < seqLen; t++) {
    const off = t * NCLS;
    let best = 0, bestV = -Infinity, second = -Infinity;
    for (let c = 0; c < NCLS; c++) {
      const v = logits[off + c];
      if (v > bestV) { second = bestV; bestV = v; best = c; }
      else if (v > second) second = v;
    }
    if (best !== 0) {
      const e1 = Math.exp(bestV - Math.max(bestV, second));
      const e2 = Math.exp(second - Math.max(bestV, second));
      confSum += e1 / (e1 + e2);
      confN++;
    }
    if (best !== 0 && best !== last) text += CHARSET[best] || '';
    last = best;
  }
  return { text, conf: confN ? confSum / confN : 0 };
}

/* ------------- 消息入口 ------------- */

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return;

  if (msg.type === 'va:warmup') {
    getSession()
      .then(() => sendResponse({ ok: true, loadMs }))
      .catch((e) => sendResponse({ error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'va:solve') {
    const job = () => runInference(msg.payload || {});
    const p = chain.then(job, job);
    chain = p.catch(() => {});
    p.then((r) => sendResponse(r)).catch((e) => {
      const pl = msg.payload || {};
      sendResponse({
        error: `${(e && e.message) || e} [kind=${pl.kind || '?'} urlLen=${pl.dataUrl ? pl.dataUrl.length : '-'} crop=${pl.capture ? Math.round(pl.capture.w) + 'x' + Math.round(pl.capture.h) : '-'}]`
      });
    });
    return true;
  }
});

async function runInference(payload) {
  const t0 = performance.now();
  const s = await getSession();
  const canvas = await canvasFrom(payload);
  if (!canvas.width || !canvas.height) throw new Error('图片为空');

  const input = grayBilinear(canvas);
  let sum = 0, mn = 1e9, mx = -1e9;
  for (let i = 0; i < input.length; i++) {
    sum += input[i];
    if (input[i] < mn) mn = input[i];
    if (input[i] > mx) mx = input[i];
  }

  const tensor = new ort.Tensor('float32', input, [1, 1, IN_H, IN_W]);
  const t1 = performance.now();
  const out = await s.run({ input1: tensor });
  const t2 = performance.now();

  const key = Object.keys(out)[0];
  const logits = out[key].data;
  const { text, conf } = decode(logits);

  return {
    text,
    conf,
    ms: t2 - t1,
    total: t2 - t0,
    shape: out[key].dims,
    kind: payload.kind || '?',
    dbg: {
      srcW: canvas.width,
      srcH: canvas.height,
      mean: +(sum / input.length).toFixed(3),
      min: +mn.toFixed(3),
      max: +mx.toFixed(3)
    }
  };
}
