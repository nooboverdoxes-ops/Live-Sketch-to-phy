const PlayMotion = require('./public/js/playMotion');
const playGif = require('./playGif');
const { randomUUID } = require('node:crypto');

const { motions: MOTIONS, simple: JOINTS } = require('./public/js/rig');

function validPng(url) {
  if (typeof url !== 'string' || url.length > 1200000 || !url.startsWith('data:image/png;base64,')) return false;
  const header = Buffer.from(url.slice(22, 54), 'base64');
  return header.length === 24 && header.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
    [16, 20].every(offset => header.readUInt32BE(offset) > 0 && header.readUInt32BE(offset) <= 520);
}

function validJob({ imageDataUrl, motion, joints, kind = 'human' }) {
  if (!PlayMotion.valid(kind)) return false;
  return validPng(imageDataUrl) && MOTIONS.includes(motion) && (!joints ||
    (Object.keys(joints).length === JOINTS.length && JOINTS.every(key =>
      Array.isArray(joints[key]) && joints[key].length === 2 &&
      joints[key].every(v => Number.isFinite(v) && v >= 0 && v <= 1))));
}

// Keep published GIFs in memory for the lifetime of their body.
function renderGif(job, onProgress, signal) {
  return playGif(job, onProgress, signal);
}

class RenderQueue {
  constructor({ render, notify, summary, previewMs = 300000, timeoutMs = 120000 }) {
    this.render = render;
    this.notify = notify;
    this.summary = summary;
    this.previewMs = previewMs;
    this.timeoutMs = timeoutMs;
    this.jobs = new Map();
    this.waiting = [];
    this.active = null;
    this.images = new Map();
  }

  status(owner) {
    const job = this.jobs.get(owner);
    if (!job) return { status: 'idle' };
    if (job.gifUrl) return { status: 'preview', id: job.id, gifUrl: job.gifUrl };
    if (job === this.active) return { status: 'rendering', id: job.id, percent: job.percent };
    return { status: 'queued', id: job.id, ahead: this.waiting.indexOf(job) + Number(!!this.active) };
  }

  enqueue(owner, payload, targetId = null) {
    if (this.jobs.has(owner)) return this.notify(owner, this.status(owner));
    if (!payload || !validJob(payload)) return this.notify(owner, { status: 'error', message: 'ข้อมูลรูปหรือข้อต่อไม่ถูกต้อง กรุณาตรวจรูปอีกครั้ง' });
    if (this.jobs.size >= 24) return this.notify(owner, { status: 'error', message: 'คิวเต็ม กรุณาลองใหม่อีกครั้ง ภาพของคุณยังอยู่' });
    const { imageDataUrl, motion, joints, kind = 'human' } = payload;
    const job = { owner, id: randomUUID(), payload: { imageDataUrl, motion, joints, kind }, targetId, percent: 0 };
    this.jobs.set(owner, job);
    this.waiting.push(job);
    this.pump();
  }

  updateWaiting() {
    for (const job of this.waiting) this.notify(job.owner, this.status(job.owner));
    this.summary({ active: !!this.active, waiting: this.waiting.length });
  }

  async pump() {
    if (this.active || !this.waiting.length) return this.updateWaiting();
    const job = this.active = this.waiting.shift();
    const { owner } = job;
    this.updateWaiting();
    this.notify(owner, this.status(owner));
    job.controller = new AbortController();
    const timer = setTimeout(() => job.controller.abort(), this.timeoutMs);
    try {
      const bytes = await this.render(job.payload, percent => {
        if (this.jobs.get(owner) !== job || percent <= job.percent) return;
        job.percent = percent;
        this.notify(owner, this.status(owner));
      }, job.controller.signal);
      if (this.jobs.get(owner) !== job) return;
      job.controller.signal.throwIfAborted();
      job.gifUrl = '/renders/' + job.id + '.gif';
      this.images.set(job.gifUrl, bytes);
      job.expiry = setTimeout(() => this.cancel(owner, 'พรีวิวหมดเวลา กรุณาสร้างอีกครั้ง'), this.previewMs);
      job.expiry.unref();
      this.notify(owner, this.status(owner));
    } catch (err) {
      if (this.jobs.get(owner) !== job) return;
      if (!job.controller.signal.aborted) console.error('[RenderQueue]', err.message);
      this.cancel(owner, job.controller.signal.aborted ? 'สร้างอนิเมชันนานเกินไป กรุณาลองอีกครั้ง' :
        'สร้างอนิเมชันไม่สำเร็จ ลองตรวจตำแหน่งข้อต่อ หรือแจ้งผู้ดูแลตรวจการติดตั้ง');
    } finally {
      clearTimeout(timer);
      this.active = null;
      this.pump();
    }
  }

  release(owner, id) {
    const job = this.jobs.get(owner);
    if (!job?.gifUrl || job.id !== id) return null;
    clearTimeout(job.expiry);
    this.jobs.delete(owner);
    return { gifUrl: job.gifUrl, source: job.payload };
  }

  cancel(owner, message) {
    const job = this.jobs.get(owner);
    if (!job) return;
    this.jobs.delete(owner);
    clearTimeout(job.expiry);
    if (job.gifUrl) this.images.delete(job.gifUrl);
    else if (this.active === job) job.controller.abort();
    else this.waiting.splice(this.waiting.indexOf(job), 1);
    this.notify(owner, message ? { status: 'error', message } : { status: 'idle' }, job);
    this.updateWaiting();
  }
}

module.exports = { RenderQueue, renderGif, validPng };
