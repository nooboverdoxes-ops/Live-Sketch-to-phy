// Shared by the preview, stage and GIF worker. The body stays connected:
// each column shifts vertically (or each row horizontally), without cuts.
const PlayMotion = (() => {
  const labels = {
    land: ['เดิน', 'วิ่ง', 'กระโดด', 'ย่อเด้ง', 'โยกตัว', 'เดินเล่น'],
    water: ['ว่ายน้ำ', 'สะบัดหาง', 'โผล่ขึ้น', 'ดำน้ำ', 'ส่ายตัว', 'ลอยน้ำ'],
    air: ['บิน', 'กระพือปีก', 'บินขึ้น', 'โฉบลง', 'ร่อน', 'ลอยลม'],
    vehicle: ['แล่น', 'เร่งเครื่อง', 'ทะยาน', 'ข้ามเนิน', 'เข้าโค้ง', 'ลอยตัว'],
    free: ['เต้น', 'โยกทักทาย', 'กระโดด', 'เด้งตัว', 'เอียงตัว', 'ลอยไปมา']
  };
  const valid = kind => typeof kind === 'string' && (kind === 'human' || Object.hasOwn(labels, kind));
  const size = 288, span = 192, period = 1.92;

  function suggest(pixels, analysis, mode) {
    const { left, right, top, bottom } = analysis.bounds;
    const w = right - left + 1, h = bottom - top + 1;
    if (Math.min(w,h) < 20) return 'free';
    const solid = (x,y) => pixels.data[4 * ((top + y) * pixels.width + left + x) + 3] > 25;
    // Two separate feet versus a low, wide silhouette. Use a conservative
    // fallback for ambiguous shapes; these tests cannot identify species.
    let feet = 0, many = 0, wings = 0, middle = 0, narrow = 0;
    let tipWidth = 0, headWidth = 0, waistWidth = 1, baseWidth = 0;
    for (let y = 0; y < h; y++) {
      let runs = 0, last = false, lo = w, hi = -1;
      for (let x = 0; x < w; x++) {
        const on = solid(x,y);
        if (on && !last) runs++;
        if (on) { lo = Math.min(lo,x); hi = x; }
        last = on;
      }
      const span = (hi - lo + 1) / w;
      if (y < h * .08) tipWidth = Math.max(tipWidth, span);
      if (y < h * .27) headWidth = Math.max(headWidth, span);
      if (y > h * .56 && y < h * .67) waistWidth = Math.min(waistWidth, span);
      if (y > h * .8) baseWidth = Math.max(baseWidth, span);
      if (y > h * .3 && y < h * .8 && span < .24) narrow++;
      if (y > h * .72 && runs === 2) feet++;
      if (y > h * .72 && runs >= 3) many++;
      if (y < h * .54 && hi - lo > w * .78 && runs >= 2) wings++;
      if (y > h * .3 && y < h * .7 && runs === 1) middle++;
    }
    const ratio = w / h;
    if (middle === 0 && tipWidth > .6) return 'free';
    if (ratio > 1.65 && middle > h * .15 && baseWidth > .68) return 'water';
    if (many > h * .08) return w > h ? 'land' : 'water';
    if (ratio > 1.1 && wings > h * .08 && narrow < h * .05 && (baseWidth < .5 || ratio < 1.2)) return 'air';
    if (ratio > 1.17 && feet > h * .08) return 'land';
    if (ratio > 1.25 && narrow > h * .08) return 'water';
    if (ratio < 1.12 && feet > h * .1 && headWidth > .28 && tipWidth > .18 && waistWidth < .64 && mode !== 'chibi' && (mode === 'full' || !analysis.uncertain)) return 'human';
    return 'free';
  }

  // Transform the original pixels directly, never resampling an earlier frame.
  function prepare({ width, data }, bounds) {
    const { left, right, top, bottom } = bounds;
    const w = right - left + 1, h = bottom - top + 1;
    const step = Math.max(w,h) / span;
    const base = new Uint32Array(size * size);
    const src = new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
    for (let y = 0; y < size; y++) {
      const sy = Math.floor(h / 2 + (y + .5 - size / 2) * step);
      if (sy < 0 || sy >= h) continue;
      for (let x = 0; x < size; x++) {
        const sx = Math.floor(w / 2 + (x + .5 - size / 2) * step);
        if (sx >= 0 && sx < w) base[y * size + x] = src[(sy + top) * width + sx + left];
      }
    }
    // The tail usually lies at the less dense end.
    let balance = 0;
    for (let i = 0; i < base.length; i++) if (base[i]) balance += i % size - size / 2;
    return { base, direction: balance > 0 ? -1 : 1, w: w / step, h: h / step };
  }

  function frame(model, kind, index, time, output) {
    const phase = time * Math.PI * 2 / period;
    const a = Math.sin(phase), b = Math.cos(phase), fast = Math.sin(phase * 2);
    const hop = Math.max(0, a);
    const { base, direction, w, h } = model;
    const vertical = kind === 'water' || kind === 'air';
    let dx = [6*a, 4*fast, 3*a, 0, 7*a, 17*a][index];
    let dy = [-4*fast, -5*Math.abs(fast), -28*hop, 10*a, 2*fast, 7*fast][index];
    let angle = [.045*a, .08*fast, .07*b, 0, .21*a, .05*b][index];
    let stretch = index === 3 ? 1 + .09*a : 1;
    if (kind === 'vehicle') {
      dx *= 1.55; angle *= .7; stretch = 1;
      if (index === 1) dx = 23 * a;
    }
    if (kind === 'air') dy = [-8*a,-3*fast,-22*hop,16*a,4*b,10*fast][index];
    if (kind === 'water') { dx *= 1.45; dy *= .75; }
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const shifts = new Int16Array(size);
    for (let i = 0; i < size; i++) {
      const u = (i - size / 2) / (vertical ? w : h);
      if (kind === 'air') {
        const lift = [a, fast, fast, b, .18*a, .36*a][index];
        shifts[i] = Math.round(Math.max(0, Math.abs(u) - .13) ** 2 * 150 * lift);
      } else if (kind === 'water') {
        const wave = Math.sin(phase * (index === 1 ? 2 : 1) - direction * u * 5);
        shifts[i] = Math.round((.59 + direction * u) * wave * [10,16,6,8,13,4][index]);
      } else if (kind === 'land') {
        shifts[i] = Math.round(Math.max(0, u - .16) * [19*a,32*fast,12*hop,4*b,0,14*fast][index]);
      }
    }
    const mid = size / 2;
    for (let y = 0; y < size; y++) {
      const v = y - mid - dy;
      for (let x = 0; x < size; x++) {
        const u = x - mid - dx;
        let sx = Math.round(mid + (cos*u + sin*v) / stretch);
        let sy = Math.round(mid + (cos*v - sin*u) * stretch);
        if (vertical) sy -= shifts[sx] || 0;
        else sx -= shifts[sy] || 0;
        output[y * size + x] = sx >= 0 && sx < size && sy >= 0 && sy < size ? base[sy * size + sx] : 0;
      }
    }
  }
  return { valid, labels, suggest, prepare, frame, size, span, period };
})();
if (typeof module !== 'undefined') module.exports = PlayMotion;
