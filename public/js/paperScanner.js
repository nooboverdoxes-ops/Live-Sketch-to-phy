// Smart Paper-to-Space Scanner (Outer Flood-Fill + Optional Hand-Cut Paper Border)
// Keeps white areas INSIDE the drawing (eyes, teeth, shirt, paper fill) 100% intact!
// Only removes the outer paper background connected to the edges, and optionally adds
// a tactile hand-cut matte paper sticker border so it retains its real paper craft feel.

class PaperScanner {
  constructor() {
    this.sourceCanvas = document.createElement('canvas');
    this.workCanvas = document.createElement('canvas');
    this.loaded = false;
  }

  loadFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image'));
        img.onload = () => {
          const maxDim = 520;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          this.sourceCanvas.width = w;
          this.sourceCanvas.height = h;
          const sctx = this.sourceCanvas.getContext('2d', { willReadFrequently: true });
          sctx.drawImage(img, 0, 0, w, h);
          this.loaded = true;
          resolve({ width: w, height: h });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /**
   * Remove ONLY the outer background via BFS flood-fill from image borders,
   * preserving white areas inside the drawing, and optionally adding a warm paper-cutout edge.
   * @param {number} sensitivity - 15..90
   * @param {boolean} paperCutoutEdge - true to add tactile matte paper border
   */
  process(sensitivity = 52, paperCutoutEdge = true, original = false) {
    if (!this.loaded) return null;
    const w = this.sourceCanvas.width;
    const h = this.sourceCanvas.height;
    const sctx = this.sourceCanvas.getContext('2d', { willReadFrequently: true });
    const src = sctx.getImageData(0, 0, w, h);
    const data = src.data;
    const totalPixels = w * h;
    if (original) {
      // Keep the full framing only when explicitly requested. Opaque backing
      // also makes the stage treat the result as one rectangular picture.
      if (!data.some((v, i) => i % 4 === 3 && v > 25)) return null;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(this.sourceCanvas, 0, 0);
      return { dataUrl: canvas.toDataURL('image/png'), width: w, height: h };
    }

    // 1. Estimate paper brightness from border pixels (handles indoor lighting & shadows)
    let borderLumSum = 0;
    let borderCount = 0;
    for (let x = 0; x < w; x++) {
      for (const y of [0, h - 1]) {
        const idx = (y * w + x) * 4;
        borderLumSum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        borderCount++;
      }
    }
    const paperLum = Math.max(120, Math.min(255, borderLumSum / Math.max(1, borderCount)));
    const lumCutoff = paperLum - (16 + (sensitivity / 100) * 95);
    const satCutoff = 38 + (sensitivity / 100) * 18;

    const isPaperBg = (idx) => {
      const a = data[idx + 3];
      if (a < 30) return true;
      const r = data[idx], g = data[idx + 1], b = data[idx + 2];
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      return sat < satCutoff && lum > lumCutoff;
    };

    // 2. BFS Flood-Fill from all 4 outer borders -> marks ONLY exterior background!
    // White pixels INSIDE the character (eyes, teeth, paper fill) stay 100% solid!
    const bgMask = new Uint8Array(totalPixels);
    const queue = new Int32Array(totalPixels);
    let head = 0;
    let tail = 0;

    const trySeed = (x, y) => {
      const p = y * w + x;
      if (bgMask[p]) return;
      if (isPaperBg(p * 4)) {
        bgMask[p] = 1;
        queue[tail++] = p;
      }
    };

    for (let x = 0; x < w; x++) {
      trySeed(x, 0);
      trySeed(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      trySeed(0, y);
      trySeed(w - 1, y);
    }

    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;

      if (x > 0) {
        const n = p - 1;
        if (!bgMask[n] && isPaperBg(n * 4)) { bgMask[n] = 1; queue[tail++] = n; }
      }
      if (x + 1 < w) {
        const n = p + 1;
        if (!bgMask[n] && isPaperBg(n * 4)) { bgMask[n] = 1; queue[tail++] = n; }
      }
      if (y > 0) {
        const n = p - w;
        if (!bgMask[n] && isPaperBg(n * 4)) { bgMask[n] = 1; queue[tail++] = n; }
      }
      if (y + 1 < h) {
        const n = p + w;
        if (!bgMask[n] && isPaperBg(n * 4)) { bgMask[n] = 1; queue[tail++] = n; }
      }
    }

    // 3. Build foreground image & compute tight bounding box
    this.workCanvas.width = w;
    this.workCanvas.height = h;
    const wctx = this.workCanvas.getContext('2d', { willReadFrequently: true });
    const out = wctx.createImageData(w, h);
    const dst = out.data;

    let minX = w, minY = h, maxX = 0, maxY = 0;
    let fgCount = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        const idx = p * 4;
        if (bgMask[p]) {
          dst[idx + 3] = 0;
        } else {
          dst[idx] = data[idx];
          dst[idx + 1] = data[idx + 1];
          dst[idx + 2] = data[idx + 2];
          dst[idx + 3] = 255;
          fgCount++;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    wctx.putImageData(out, 0, 0);

    if (fgCount === 0) {
      return null;
    }

    // 4. Crop tightly & optionally add a tactile warm matte paper-cutout border!
    const borderPx = paperCutoutEdge ? 10 : 0;
    const pad = 12 + borderPx;
    const cropX = Math.max(0, minX - 4);
    const cropY = Math.max(0, minY - 4);
    const cropW = Math.min(w - cropX, (maxX - minX) + 8);
    const cropH = Math.min(h - cropY, (maxY - minY) + 8);

    const maxOut = 280;
    const outScale = Math.min(1, (maxOut - pad * 2) / Math.max(cropW, cropH));
    const drawW = Math.max(1, Math.round(cropW * outScale));
    const drawH = Math.max(1, Math.round(cropH * outScale));
    const finalW = drawW + pad * 2;
    const finalH = drawH + pad * 2;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = finalW;
    outCanvas.height = finalH;
    const octx = outCanvas.getContext('2d');

    if (paperCutoutEdge) {
      // Create a warm matte paper silhouette stamp around the character (die-cut sticker look!)
      const stamp = document.createElement('canvas');
      stamp.width = finalW;
      stamp.height = finalH;
      const stCtx = stamp.getContext('2d');
      stCtx.drawImage(this.workCanvas, cropX, cropY, cropW, cropH, pad, pad, drawW, drawH);
      stCtx.globalCompositeOperation = 'source-in';
      stCtx.fillStyle = '#F6F3EB'; // Warm tactile drawing paper color
      stCtx.fillRect(0, 0, finalW, finalH);

      // Draw paper border radially around character
      const steps = 16;
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        octx.drawImage(stamp, Math.cos(ang) * borderPx, Math.sin(ang) * borderPx);
      }
      octx.drawImage(stamp, 0, 0);
    }

    // Draw original character artwork crisply on top of the paper cutout!
    octx.drawImage(this.workCanvas, cropX, cropY, cropW, cropH, pad, pad, drawW, drawH);

    if (!octx.getImageData(0, 0, finalW, finalH).data.some((v, i) => i % 4 === 3 && v > 25)) return null;
    return {
      dataUrl: outCanvas.toDataURL('image/png'),
      width: finalW,
      height: finalH
    };
  }
}

window.PaperScanner = PaperScanner;
