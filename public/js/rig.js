// Normalized coordinates, anatomical right on the viewer's left.
// The GIF bridge calls the neck "head"; keep that key for the seven-point adapter.
const SketchRig = (() => {
  const simple = ['head', 'torso', 'hip', 'r_hand', 'l_hand', 'r_foot', 'l_foot'];
  const sides = ['r', 'l'];
  const bones = [['hip', 'torso'], ['torso', 'head'], ['head', 'crown']];
  for (const s of sides) {
    bones.push(['torso', s + '_shoulder'], [s + '_shoulder', s + '_elbow'], [s + '_elbow', s + '_hand'],
      ['hip', s + '_hip'], [s + '_hip', s + '_knee'], [s + '_knee', s + '_foot']);
  }
  const keys = ['hip', ...bones.map(([, end]) => end)];
  const motions = ['jesse_dance', 'wave_hello', 'jumping', 'jumping_jacks', 'dab', 'zombie'];
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

  function issue(j) {
    if (!j || Object.keys(j).length !== keys.length || keys.some(k =>
      !Array.isArray(j[k]) || j[k].length !== 2 || !j[k].every(n => Number.isFinite(n) && n >= 0 && n <= 1))) {
      return 'กรุณาวางจุดให้ครบภายในรูป';
    }
    if (['crown', 'head', 'torso'].some((key, i) => j[key][1] >= j[['head', 'torso', 'hip'][i]][1])) {
      return 'จัดหัว คอ อก และเอวตามลำดับจากบนลงล่าง';
    }
    for (const part of ['shoulder', 'hand', 'hip', 'foot']) {
      if (j['r_' + part][0] >= j['l_' + part][0]) return 'จุดซ้ายขวาไขว้กัน ลองแยกแขนและขาออกจากกัน';
    }
    if (sides.some(s => j[s + '_foot'][1] <= j.hip[1])) return 'เลื่อนจุดเท้าทั้งสองให้อยู่ใต้เอว';
    if (bones.some(([a, b]) => dist(j[a], j[b]) < 0.012)) return 'จุดข้อต่อชิดกันเกินไป ลองแยกจุดหรือจัดใหม่';
    return '';
  }

  // Fill enclosed contours for placement only. The texture retains the original ink and alpha.
  function analyze({ width: w, height: h, data }) {
    const n = w * h;
    const solid = new Uint8Array(n);
    let left = w, right = -1, top = h, bottom = -1;
    for (let i = 0; i < n; i++) {
      if (data[i * 4 + 3] < 26) continue;
      const x = i % w, y = Math.floor(i / w);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      solid[i] = 1;
    }
    if (right < left) throw new Error('ไม่พบเส้นวาดในภาพ');
    const q = new Int32Array(n);
    let count = 0;
    function visit(i) {
      if (!solid[i]) { solid[i] = 2; q[count++] = i; }
    }
    for (let x = 0; x < w; x++) { visit(x); visit(n - w + x); }
    for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1); }
    for (let a = 0; a < count; a++) {
      const i = q[a];
      if (i % w) visit(i - 1);
      if (i % w < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i + w < n) visit(i + w);
    }

    const W = Math.max(1, right - left), H = Math.max(1, bottom - top);
    const X = t => left + W * t, Y = t => top + H * t;
    const norm = (x, y) => [(x + 0.5) / w, (y + 0.5) / h];
    const rows = [];
    for (let y = top; y <= bottom; y++) {
      let lo = right + 1, hi = left - 1;
      for (let x = left; x <= right; x++) {
        if (solid[y * w + x] === 2) continue;
        lo = Math.min(lo, x); hi = x;
      }
      if (hi >= lo) rows.push({ y, lo, hi, width: hi - lo, mid: (lo + hi) / 2 });
    }
    const band = (a, b) => rows.filter(r => r.y >= Y(a) && r.y <= Y(b));
    function best(list, score) {
      return list.reduce((prev, r) => !prev || score(r) > score(prev) ? r : prev, null);
    }
    // Use the median body centre so an outstretched hand does not move the spine.
    const centers = band(0.5, 0.72).map(r => r.mid).sort((a, b) => a - b);
    const cx = centers[Math.floor(centers.length / 2)] ?? X(0.5);
    const arms = band(0.29, 0.62);
    const chest = best(arms, r => r.width / W - Math.abs(r.y - Y(0.4)) / H * 0.7);
    const chestY = Math.min(Y(0.5), Math.max(Y(0.32), chest?.y ?? Y(0.42)));
    const neck = best(band(0.16, (chestY - top) / H - 0.045),
      r => -r.width / W - Math.abs(r.y - Y(0.29)) / H);
    const neckY = neck?.y ?? Y(0.26);
    const legGap = band(0.56, 0.88).find(r => r.lo < cx && r.hi > cx && solid[r.y * w + Math.round(cx)] === 2);
    const hipY = legGap ? Math.min(Y(0.66), legGap.y - H * 0.06) : Y(0.64);

    function snap(p, radius = 0.09) {
      const x = p[0] * w - 0.5, y = p[1] * h - 0.5;
      const r = Math.ceil(radius * Math.max(W, H));
      let nearest = p, d = r * r;
      for (let yy = Math.max(top, Math.floor(y - r)); yy <= Math.min(bottom, y + r); yy++) {
        for (let xx = Math.max(left, Math.floor(x - r)); xx <= Math.min(right, x + r); xx++) {
          if (solid[yy * w + xx] === 2) continue;
          const score = (xx - x) ** 2 + (yy - y) ** 2;
          if (score < d) { d = score; nearest = norm(xx, yy); }
        }
      }
      return nearest;
    }

    const j = {
      crown: snap(norm(neck?.mid ?? cx, Y(0.09))),
      head: snap(norm(neck?.mid ?? cx, neckY)),
      torso: snap(norm(cx, chestY)),
      hip: snap(norm(cx, hipY))
    };
    for (const s of sides) {
      const sign = s === 'r' ? -1 : 1;
      const edge = r => sign < 0 ? r.lo : r.hi;
      const hand = best(arms, r => sign * (edge(r) - cx) / W - Math.abs(r.y - chestY) / H * 0.25);
      const foot = best(band(0.74, 1), r => r.y / H + sign * (edge(r) - cx) / W * 0.24);
      // Estimate local thickness at the hand to avoid pinning the outer paper edge.
      const bandAtHand = arms.filter(r => hand && Math.abs(edge(r) - edge(hand)) < W * 0.08);
      const inset = Math.max(1, Math.min(0.1 * W, bandAtHand.length * 0.45));
      const handY = bandAtHand.length ? bandAtHand.reduce((sum, r) => sum + r.y, 0) / bandAtHand.length : chestY;
      j[s + '_hand'] = hand ? snap(norm(edge(hand) - sign * inset, handY)) : norm(X(0.5 + sign * 0.4), Y(0.48));
      j[s + '_foot'] = foot ? snap(norm(edge(foot) - sign * W * 0.05, foot.y - H * 0.05)) : norm(X(0.5 + sign * 0.2), Y(0.94));
      const shoulder = mix(j.torso, j[s + '_hand'], 0.28);
      shoulder[1] = j.torso[1] * 0.85 + shoulder[1] * 0.15;
      j[s + '_shoulder'] = snap(shoulder, 0.045);
      j[s + '_elbow'] = snap(mix(j[s + '_shoulder'], j[s + '_hand'], 0.5), 0.11);
      j[s + '_hip'] = snap(mix(j.hip, j[s + '_foot'], 0.2), 0.04);
      j[s + '_knee'] = snap(mix(j[s + '_hip'], j[s + '_foot'], 0.5), 0.09);
    }

    const uncertain = W < 20 || H < 32 || !legGap || !chest || chest.width < W * 0.56 || !!issue(j);
    if (issue(j)) {
      // Give the user movable, distinct handles even on fragments or a non-human drawing.
      const point = (x, y) => norm(X(x), Y(y));
      Object.assign(j, { crown: point(0.5, 0.08), head: point(0.5, 0.26), torso: point(0.5, 0.39), hip: point(0.5, 0.64) });
      for (const s of sides) {
        const p = (x, y) => point(s === 'r' ? x : 1 - x, y);
        j[s + '_shoulder'] = p(0.38, 0.39);
        j[s + '_elbow'] = p(0.22, 0.44);
        j[s + '_hand'] = p(0.06, 0.48);
        j[s + '_hip'] = p(0.44, 0.68);
        j[s + '_knee'] = p(0.38, 0.81);
        j[s + '_foot'] = p(0.32, 0.96);
      }
    }
    return { joints: j, uncertain, snap, bounds: { left, top, right, bottom } };
  }

  // Simple editing moves secondary joints with their neighbours, retaining manual offsets.
  function move(j, key, point, detailed) {
    const delta = point.map((v, i) => v - j[key][i]);
    const shift = (name, weight) => {
      j[name] = j[name].map((v, i) => Math.min(1, Math.max(0, v + weight * delta[i])));
    };
    if (!detailed) {
      if (key === 'head') shift('crown', 0.6);
      for (const s of sides) {
        const arm = key === 'torso' || key === s + '_hand';
        const leg = key === 'hip' || key === s + '_foot';
        if (arm || leg) {
          const tip = key.includes('_');
          shift(s + (arm ? '_shoulder' : '_hip'), tip ? 0.2 : 0.8);
          shift(s + (arm ? '_elbow' : '_knee'), tip ? 0.6 : 0.4);
        }
      }
    }
    j[key] = point;
  }
  return { keys, simple, bones, motions, analyze, move, issue };
})();
if (typeof module !== 'undefined') module.exports = SketchRig;
