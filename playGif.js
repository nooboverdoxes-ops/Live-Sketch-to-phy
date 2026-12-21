// Encode non-human motions away from the physics / Socket.IO event loop.
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

function playGif(job, progress, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(__filename, { workerData: job });
    const abort = () => worker.terminate();
    signal.addEventListener('abort', abort, { once: true });
    worker.on('message', value => {
      if (typeof value === 'number') progress(value);
      else resolve(Buffer.from(value));
    });
    worker.once('error', reject);
    worker.once('exit', () => {
      signal.removeEventListener('abort', abort);
      reject(new Error('GIF worker stopped before producing a frame'));
    });
  });
}

if (!isMainThread) {
  const { PNG } = require('pngjs');
  const { GIFEncoder, quantize, applyPalette } = require('gifenc');
  const rig = require('./public/js/rig');
  const play = require('./public/js/playMotion');
  const { imageDataUrl, kind, motion } = workerData;
  const pixels = PNG.sync.read(Buffer.from(imageDataUrl.slice(22), 'base64'));
  const model = play.prepare(pixels, rig.analyze(pixels).bounds);
  const gif = GIFEncoder();
  // Reserve palette entry zero for transparency, including opaque input PNGs.
  const rgba = new Uint8Array(model.base.buffer);
  const palette = quantize(rgba, 255);
  const indices = applyPalette(rgba, palette);
  palette.unshift([0, 0, 0]);
  for (let i = 0; i < indices.length; i++) model.base[i] = rgba[4*i+3] > 64 ? indices[i] + 1 : 0;
  const frame = new Uint8Array(play.size ** 2);
  const count = 32;
  for (let k = 0; k < count; k++) {
    play.frame(model, kind, rig.motions.indexOf(motion), k * play.period / count, frame);
    gif.writeFrame(frame, play.size, play.size, {
      palette: k === 0 ? palette : undefined, delay: 60, transparent: true, transparentIndex: 0, dispose: 2
    });
    if (k % 4 === 0) parentPort.postMessage(Math.round(100 * k / count));
  }
  gif.finish();
  parentPort.postMessage(gif.bytes());
}
module.exports = playGif;
