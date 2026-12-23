// Estimate the local paper colour from the bright pixels in each tile.
// Interpolation keeps soft shadows from looking like pencil outlines.
function measurePaper({ width: w, height: h, data }) {
  const nx = Math.ceil(w / 40), ny = Math.ceil(h / 40);
  const tiles = new Float32Array(nx * ny * 3);
  const perimeter = [];
  const histogram = new Uint16Array(256);
  for (let row = 0; row < ny; row++) {
    for (let col = 0; col < nx; col++) {
      const x0 = Math.floor(col * w / nx), x1 = Math.floor((col + 1) * w / nx);
      const y0 = Math.floor(row * h / ny), y1 = Math.floor((row + 1) * h / ny);
      const t = (row * nx + col) * 3;
      for (let c = 0; c < 3; c++) {
        histogram.fill(0);
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const i = (y * w + x) * 4;
            histogram[data[i + 3] < 30 ? 255 : data[i + c]]++;
          }
        }
        let count = 0, value = 255;
        const limit = (x1 - x0) * (y1 - y0) * 0.12;
        while (value > 0 && (count += histogram[value]) < limit) value--;
        tiles[t + c] = value;
      }
      // A tile entirely covered by ink is not a white balance reference.
      const rgb = tiles.subarray(t, t + 3);
      if (Math.min(...rgb) < 120 || Math.max(...rgb) - Math.min(...rgb) > 48) rgb.fill(255);
      if (!row || !col || row === ny - 1 || col === nx - 1) perimeter.push(Math.min(...rgb));
    }
  }
  // A broad grey fill can occupy an entire tile. Use the dim end of the
  // perimeter measurements to distinguish it from gradual lighting changes.
  perimeter.sort((a, b) => a - b);
  const dimPaper = perimeter[Math.floor(perimeter.length * 0.1)];
  for (let i = 0; i < tiles.length; i += 3) {
    if (Math.max(tiles[i], tiles[i + 1], tiles[i + 2]) < dimPaper - 30) {
      tiles.fill(dimPaper, i, i + 3);
    }
  }
  const score = new Uint8ClampedArray(w * h);
  const corrected = new Uint8ClampedArray(data);
  for (let y = 0; y < h; y++) {
    const v = Math.max(0, (y + 0.5) * ny / h - 0.5), row = Math.floor(v);
    const fy = v - row, dy = row + 1 < ny ? nx * 3 : 0;
    for (let x = 0; x < w; x++) {
      const p = y * w + x, i = p * 4;
      if (data[i + 3] < 30) continue;
      const u = Math.max(0, (x + 0.5) * nx / w - 0.5), col = Math.floor(u);
      const fx = u - col, dx = col + 1 < nx ? 3 : 0;
      for (let c = 0; c < 3; c++) {
        const t = (row * nx + col) * 3 + c;
        const a = tiles[t] * (1 - fx) + tiles[t + dx] * fx;
        const b = tiles[t + dy] * (1 - fx) + tiles[t + dy + dx] * fx;
        corrected[i + c] = data[i + c] * 255 / (a * (1 - fy) + b * fy);
      }
      const r = corrected[i], g = corrected[i + 1], b = corrected[i + 2];
      const colour = Math.max(r, g, b) - Math.min(r, g, b);
      score[p] = Math.max(255 - (r + 2 * g + b) / 4, colour * 1.6);
    }
  }
  return { score, corrected };
}

// Two chamfer passes give the approximate distance to the nearest set pixel.
// A solid dilation covers every intermediate pixel, including around thin lines.
function distances(mask, w) {
  const n = mask.length, d = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    if (mask[i]) continue;
    const x = i % w;
    let v = x ? d[i - 1] + 3 : 30000;
    if (i >= w) {
      v = Math.min(v, d[i - w] + 3);
      if (x) v = Math.min(v, d[i - w - 1] + 4);
      if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4);
    }
    d[i] = v;
  }
  for (let i = n - 1; i >= 0; i--) {
    if (!d[i]) continue;
    const x = i % w;
    let v = d[i];
    if (x < w - 1) v = Math.min(v, d[i + 1] + 3);
    if (i + w < n) {
      v = Math.min(v, d[i + w] + 3);
      if (x) v = Math.min(v, d[i + w - 1] + 4);
      if (x < w - 1) v = Math.min(v, d[i + w + 1] + 4);
    }
    d[i] = v;
  }
  return d;
}

function silhouette(score, w, h, threshold, seal) {
  const n = w * h, queue = new Int32Array(n);
  const ink = new Uint8Array(n);
  for (let i = 0; i < n; i++) ink[i] = score[i] >= threshold ? 1 : 0;
  // Close short breaks only for the exterior flood. Then restore the outside
  // contour so that fine lines are not permanently thickened.
  const radius = seal ? 3 * Math.max(1, Math.round(Math.max(w, h) * 0.006)) : 0;
  const barrier = distances(ink, w);
  const bg = new Uint8Array(n);
  let count = 0;
  function visit(i) {
    if (!bg[i] && barrier[i] > radius) {
      bg[i] = 1;
      queue[count++] = i;
    }
  }
  for (let x = 0; x < w; x++) { visit(x); visit(n - w + x); }
  for (let i = 0; i < n; i += w) { visit(i); visit(i + w - 1); }
  for (let k = 0; k < count; k++) {
    const i = queue[k];
    if (i % w) visit(i - 1);
    if (i % w < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i + w < n) visit(i + w);
  }
  const outside = distances(bg, w);
  for (let i = 0; i < n; i++) ink[i] = outside[i] > radius ? 1 : 0;
  if (seal) removeSpecks(ink, w, queue);
  return ink;
}

// Ignore isolated dust and small shadows touching the frame. Use the total
// ink area as scale so a small drawing alone is never treated as a speck.
function removeSpecks(mask, w, queue) {
  let area = 0;
  for (const v of mask) area += v;
  const h = mask.length / w;
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue;
    let count = 1, x0 = w, y0 = h, x1 = 0, y1 = 0;
    queue[0] = start;
    mask[start] = 2;
    for (let k = 0; k < count; k++) {
      const p = queue[k], x = p % w, y = Math.floor(p / w);
      x0 = Math.min(x0,x); x1 = Math.max(x1,x);
      y0 = Math.min(y0,y); y1 = Math.max(y1,y);
      for (let row = Math.max(0, y - 1); row <= Math.min(h - 1, y + 1); row++) {
        for (let col = Math.max(0, x - 1); col <= Math.min(w - 1, x + 1); col++) {
          const i = row * w + col;
          if (mask[i] !== 1) continue;
          mask[i] = 2;
          queue[count++] = i;
        }
      }
    }
    // A tilted page can leave a long dark wedge along the camera frame.
    // Only discard detached strips when most of the drawing is elsewhere.
    const edge = !x0 || !y0 || x1 === w-1 || y1 === h-1;
    const strip = ((x1 < w*.17 || x0 > w*.83) && y1-y0 > Math.max(h*.24, 3*(x1-x0))) ||
      ((y1 < h*.17 || y0 > h*.83) && x1-x0 > Math.max(w*.24, 3*(y1-y0)));
    if (count < area * (strip ? .16 : edge ? .025 : .0006)) {
      for (let k = 0; k < count; k++) mask[queue[k]] = 0;
    }
  }
}

class PaperScanner {
  constructor() {
    this.sourceCanvas = document.createElement('canvas');
    this.loaded = false;
  }

  async loadFile(file) {
    const url = URL.createObjectURL(file);
    this.loaded = false;
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const scale = Math.min(1, 520 / Math.max(img.width, img.height));
      const w = this.sourceCanvas.width = Math.max(1, Math.round(img.width * scale));
      const h = this.sourceCanvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = this.sourceCanvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, w, h);
      this.source = ctx.getImageData(0, 0, w, h);
      this.paper = measurePaper(this.source);
      this.loaded = true;
      return { width: w, height: h };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  process(sensitivity = 52, paperCutoutEdge = true, original = false, seal = true) {
    if (!this.loaded) return null;
    const { width: w, height: h, data } = this.source;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (original) {
      if (!data.some((v, i) => i % 4 === 3 && v > 25)) return null;
      canvas.width = w;
      canvas.height = h;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(this.sourceCanvas, 0, 0);
      return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h };
    }

    const { score, corrected } = this.paper;
    const threshold = 8 + (sensitivity - 15) * 0.95;
    // A transparent cutout already has a silhouette. Closing nearby fingers
    // against a skirt before flooding can fill the entire armpit with paper.
    let transparent = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 26) transparent++;
    const cutoutAlpha = transparent > w * h * .05;
    const mask = cutoutAlpha ? new Uint8Array(w * h) : silhouette(score, w, h, threshold, seal);
    let left = w, top = h, right = -1, bottom = -1;
    for (let i = 0; i < mask.length; i++) {
      if (cutoutAlpha) mask[i] = data[i * 4 + 3] >= 26;
      if (!mask[i]) continue;
      const x = i % w, y = Math.floor(i / w);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (right < left) return null;

    const cropW = right - left + 1, cropH = bottom - top + 1;
    const size = Math.max(cropW, cropH);
    const border = paperCutoutEdge ? Math.max(2, Math.round(size * 0.015)) : 0;
    const pad = border + 8;
    const width = canvas.width = cropW + pad * 2;
    const height = canvas.height = cropH + pad * 2;
    const cutout = ctx.createImageData(width, height);
    const dst = cutout.data;
    const shape = new Uint8Array(width * height);
    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const i = y * w + x;
        if (!mask[i]) continue;
        const p = (y - top + pad) * width + x - left + pad;
        shape[p] = 1;
        if (cutoutAlpha) {
          const alpha = data[i * 4 + 3];
          // Composite partially transparent edges over the sticker too.
          for (let c = 0; c < 3; c++) {
            const value = data[i * 4 + c];
            dst[p * 4 + c] = border ? value + (1 - alpha / 255) * ([246, 243, 235][c] - value) : value;
          }
          dst[p * 4 + 3] = border ? 255 : alpha;
          continue;
        }
        // Fade faint paper texture gradually without changing the pen colour at the edge.
        const strength = Math.min(1, Math.max(0, score[i] * 2 / threshold - 1));
        for (let c = 0; c < 3; c++) {
          const channel = i * 4 + c;
          const colour = corrected[channel] * 0.35 + data[channel] * 0.65;
          dst[p * 4 + c] = 255 + strength * (colour - 255);
        }
        dst[p * 4 + 3] = 255;
      }
    }
    if (border) {
      const distance = distances(shape, width);
      for (let p = 0; p < shape.length; p++) {
        if (shape[p] || distance[p] > border * 3 + 1) continue;
        const i = p * 4;
        dst[i] = 246; dst[i + 1] = 243; dst[i + 2] = 235;
        dst[i + 3] = 255 * (border + 0.5 - distance[p] / 3);
      }
    }
    ctx.putImageData(cutout, 0, 0);
    const output = document.createElement('canvas');
    const scale = Math.min(1, 400 / Math.max(width, height));
    output.width = Math.round(width * scale);
    output.height = Math.round(height * scale);
    const out = output.getContext('2d');
    out.imageSmoothingQuality = 'high';
    out.drawImage(canvas, 0, 0, output.width, output.height);
    return { dataUrl: output.toDataURL('image/png'), width: output.width, height: output.height };
  }
}

window.PaperScanner = PaperScanner;
