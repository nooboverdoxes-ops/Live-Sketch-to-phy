// The same silhouette and motion checks run on the preview and on every display.
const AutoMotion = (() => {
  const rig = typeof module === 'undefined' ? SketchRig : require('./rig');
  const names = {
    full: 'ขยับแขนขา', parts: 'ขยับแยกชิ้น', gentle: 'ขยับเบา ๆ', chibi: 'โยกทั้งตัว',
    soft: 'เด้งดึ๋ง', safe: 'ขยับทั้งภาพ'
  };

  function classify({ data, width }, analysis) {
    const { left, top, right, bottom } = analysis.bounds;
    const w = right - left + 1, h = bottom - top + 1;
    if (Math.min(w, h) < 20 || w / h < 0.32 || w / h > 1.8) return 'safe';
    let pixels = 0, head = 0, arms = 0, waist = 1, legRows = 0, legGap = 0;
    const cx = (left + right) / 2;
    for (let y = top; y <= bottom; y++) {
      let lo = right + 1, hi = left - 1, middle = false;
      for (let x = left; x <= right; x++) {
        if (data[(y * width + x) * 4 + 3] < 26) continue;
        pixels++;
        lo = Math.min(lo, x);
        hi = x;
        if (Math.abs(x - cx) < w * 0.035) middle = true;
      }
      const t = (y - top) / h, span = (hi - lo + 1) / w;
      if (t < 0.29) head = Math.max(head, span);
      if (t >= 0.29 && t < 0.54) arms = Math.max(arms, span);
      if (t >= 0.54 && t < 0.66) waist = Math.min(waist, span);
      if (t > 0.72 && lo < cx && hi > cx) {
        legRows++;
        if (!middle) legGap++;
      }
    }
    const density = pixels / (w * h);
    if (density < 0.025 || density > 0.91) return 'safe';
    // A wide head or joined arms must never share a deforming mesh with the face.
    if (head > 0.8 && waist < 0.79 && arms > 0.8 && legGap < h * 0.13) return 'chibi';
    if (!analysis.uncertain && arms > 0.84 && arms > 1.55 * waist &&
        head < 0.74 && legGap > h * 0.05 && legRows > h * 0.14) return 'full';
    return density > 0.34 && density < 0.86 ? 'soft' : 'safe';
  }

  // A very large round head can be wider than both hands. Look for a neck
  // *below* the widest rows, then search for the hands only below that neck.
  function fitLargeHead({ width, height, data }, analysis) {
    const { left, right, top, bottom } = analysis.bounds;
    const h = bottom - top + 1, w = right - left + 1;
    if (h < 50 || w > h || analysis.uncertain) return;
    const rows = [];
    for (let y = top; y <= bottom; y++) {
      let lo = right + 1, hi = left - 1;
      for (let x = left; x <= right; x++) {
        if (data[4 * (y * width + x) + 3] < 26) continue;
        lo = Math.min(x, lo);
        hi = x;
      }
      if (hi >= lo) rows.push({ y, lo, hi, span: hi-lo+1, t: (y-top)/h });
    }
    const widest = rows.filter(r => r.t < .5 && r.span > w * .9);
    if (widest.length < h * .12) return;
    const neck = rows.filter(r => r.t > .43 && r.t < .69 && r.span < w * .5)
      .sort((a,b) => a.span - b.span)[0];
    if (!neck) return;
    const cx = Math.round((neck.lo + neck.hi) / 2);
    const gap = rows.find(r => r.t >= neck.t + .13 && r.lo < cx && r.hi > cx &&
      data[4 * (r.y * width + cx) + 3] < 26);
    if (!gap || gap.t > .91) return;
    const arms = rows.filter(r => r.y > neck.y && r.y < gap.y);
    const footRows = rows.filter(r => r.y > gap.y);
    const point = (x,y) => analysis.snap([(x+.5)/width, (y+.5)/height], .035);
    const chest = neck.y + (gap.y - neck.y) * .24;
    const waist = gap.y - h * .04;
    const joints = {
      crown: point(cx, top + (neck.y-top)*.38), head: point(cx, neck.y),
      torso: point(cx, chest), hip: point(cx, waist)
    };
    for (const side of ['r','l']) {
      const sign = side === 'r' ? -1 : 1;
      const offset = r => sign < 0 ? cx - r.lo : r.hi - cx;
      const outer = list => list.reduce((best,r) => !best || offset(r) > offset(best) ? r : best, null);
      const hand = outer(arms), foot = outer(footRows);
      if (!hand || !foot || offset(hand) < neck.span * .65) return;
      const reach = offset(hand) - w*.035;
      const radius = neck.span * .42;
      const at = (x,y) => point(cx + sign*x, y);
      joints[side+'_shoulder'] = at(radius, chest);
      joints[side+'_elbow'] = at((radius+reach)/2, (chest+hand.y)/2);
      joints[side+'_hand'] = at(reach, hand.y);
      joints[side+'_hip'] = at(radius*.6, gap.y - h*.02);
      joints[side+'_knee'] = at(radius*.7, (gap.y+bottom)/2);
      joints[side+'_foot'] = at(offset(foot)-w*.035, foot.y);
    }
    if (!rig.issue(joints)) return joints;
  }

  // Follow each armpit between the central run and the next substantial
  // run of ink. A flared shirt and a hand can trade places as the widest
  // part of the drawing, so a single vertical cut is unreliable here.
  function armGaps({ width, height, data }, { bounds }, joints) {
    const h = bounds.bottom - bounds.top + 1;
    const cx = Math.floor(joints.torso[0] * width);
    const neck = joints.head[1] * height;
    const gaps = {};
    for (const side of ['r', 'l']) {
      const sign = side === 'r' ? -1 : 1;
      const [hx, hy] = joints[side + '_hand'];
      const reach = sign * (hx * width - cx);
      // The wrist and fingertips can hang below an edited waist. Follow
      // the hand to its end, independently of the pelvis height.
      const end = Math.min(bounds.bottom, hy * height + .1 * h);
      const rows = [];
      let contact;
      for (let y = Math.ceil(neck); y <= end; y++) {
        const solid = x => x >= bounds.left && x <= bounds.right && data[4 * (y * width + x) + 3] >= 26;
        let x = cx;
        while (solid(x)) x += sign;
        let wall = x;
        // A sticker can join the thumb to the shirt for a few rows. Trace
        // the shirt edge through this contact instead of following the
        // sudden jump to the next gap between fingers.
        const prev = rows.at(-1);
        if (prev && y > hy * height - .04 * h && sign * (wall - prev.wall) > Math.max(3, h * .012)) {
          contact ??= rows.length;
          const first = rows[contact - 1];
          const earlier = rows[Math.max(0, contact - Math.ceil(h * .03))];
          const slope = (first.wall - earlier.wall) / Math.max(1, first.y - earlier.y);
          wall = x = Math.round(first.wall + slope * (y - first.y));
        } else contact = undefined;
        if (x === cx || (x - cx) * sign >= reach) continue;
        while (x >= bounds.left && x <= bounds.right && !solid(x)) x += sign;
        const inner = x;
        while (solid(x)) x += sign;
        const span = Math.abs(x - inner);
        if (!span || (x - cx) * sign < reach * .45) continue;
        if (span < Math.max(2, h * .012) && (!prev || y < hy * height)) continue;
        let outer = x;
        for (let k = x; k >= bounds.left && k <= bounds.right; k += sign) {
          if (solid(k)) outer = k;
        }
        rows.push({ y, wall, split: (wall + inner) / 2, x: (inner + outer) / 2, width: span });
      }
      if (rows.length >= Math.max(4, h * .05)) gaps[side] = rows;
    }
    return gaps;
  }

  // When both arms have already separated above the inferred chest, the
  // widest row found by the generic rig was at the hands. Fit the shoulders
  // between neck and armpit, before any manual edits in the joint editor.
  function fitLoweredArms({ width, height }, { joints }, gaps) {
    const neck = joints.head[1] * height;
    const chest = joints.torso[1] * height;
    const adjusted = { ...joints };
    const point = (x, y) => [(x + .5) / width, (y + .5) / height];
    for (const side of ['r', 'l']) {
      const rows = gaps[side];
      if (!rows || rows[0].y >= chest || rows[0].y <= neck + 2) return;
      const root = rows[0];
      const sy = (neck + root.y) / 2;
      const sx = root.wall;
      const nearest = y => rows.reduce((a, b) => Math.abs(a.y - y) < Math.abs(b.y - y) ? a : b);
      const hand = nearest(joints[side + '_hand'][1] * height);
      const ey = (sy + hand.y) / 2;
      const ex = ey >= root.y ? nearest(ey).x : (sx + hand.x) / 2;
      adjusted[side + '_shoulder'] = point(sx, sy);
      adjusted[side + '_elbow'] = point(ex, ey);
      adjusted[side + '_hand'] = point(hand.x, hand.y);
    }
    adjusted.torso = adjusted.r_shoulder.map((v, i) => (v + adjusted.l_shoulder[i]) / 2);
    if (!rig.issue(adjusted)) return adjusted;
  }

  // With lowered arms the widest row may be the fists, and even a small
  // lean moves a narrow leg gap away from the centre of the silhouette.
  // Track actual gaps between substantial runs of ink, including the rows
  // where hands hang below the waist. Only use this fit with all four limbs.
  function fitStanding({ data, width, height }, { bounds }) {
    const { left, right, top, bottom } = bounds;
    const w = right-left+1, h = bottom-top+1;
    if (h < 64 || w < .28*h || w > .84*h) return;
    const cx = (left+right+1)/2;
    const arms = { r: [], l: [] }, legs = [];
    const outline = [];
    let neck, headWidth = 0;
    for (let y = top; y <= bottom; y++) {
      const t = (y-top)/h;
      const runs = [];
      let start;
      for (let x = left; x <= right+1; x++) {
        if (x <= right && data[4*(y*width+x)+3] >= 26) {
          start ??= x;
        } else if (start !== undefined) {
          if (x-start >= w*.045) runs.push({ start, end: x, mid: (start+x)/2 });
          start = undefined;
        }
      }
      if (!runs.length) continue;
      const span = runs.at(-1).end - runs[0].start;
      if (t < .22) headWidth = Math.max(headWidth, span);
      if (t > .2 && t < .39 && runs.length === 1 && (!neck || span < neck.span)) {
        neck = { y, span, x: runs[0].mid };
      }
      if (t < .4) continue;
      outline.push({ y, r: runs[0].start, l: runs.at(-1).end });
      for (let i = 1; i < runs.length; i++) {
        const a = runs[i-1], b = runs[i];
        const split = (a.end+b.start)/2;
        if (t > .55 && Math.abs(split-cx) < w*.16 && a.mid < cx && b.mid > cx &&
            b.mid-a.mid > w*.15 && b.mid-a.mid < w*.61) {
          legs.push({ y, split, r: a.mid, l: b.mid, innerR: a.end, innerL: b.start });
        } else if (t < .79 && split < cx-w*.18 && i === 1) {
          arms.r.push({ y, split, x: a.mid });
        } else if (t < .79 && split > cx+w*.18 && i === runs.length-1) {
          arms.l.push({ y, split, x: b.mid });
        }
      }
    }
    if (!neck || neck.span > headWidth*.77 || Math.abs(neck.x-cx) > w*.22 ||
        legs.length < h*.14 || legs.at(-1).y < top+h*.86) return;
    // Trace up from the feet, ignoring isolated holes higher in the shirt.
    let first = legs.length-1;
    while (first && legs[first].y-legs[first-1].y <= h*.025 &&
           Math.abs(legs[first].split-legs[first-1].split) < w*.08) first--;
    legs.splice(0, first);
    const gap = legs[0];
    if (legs.length < h*.14 || gap.y > top+h*.78) return;
    const point = (x,y) => [x/width, (y+.5)/height];
    const nearest = (list, y) => list.reduce((a,b) => Math.abs(a.y-y) < Math.abs(b.y-y) ? a : b);
    const knee = nearest(legs, gap.y+(bottom-gap.y)*.42);
    const shin = nearest(legs, gap.y+(bottom-gap.y)*.57);
    const footY = legs.at(-1).y-h*.035;
    const chestY = neck.y + (gap.y-neck.y)*.19;
    const joints = {
      crown: point(neck.x, top+(neck.y-top)*.42), head: point(neck.x, neck.y),
      torso: point((neck.x+gap.split)/2, chestY), hip: point(gap.split, gap.y-h*.05)
    };
    for (const side of ['r','l']) {
      const rows = arms[side];
      if (!rows.length || rows.at(-1).y < gap.y-h*.09) return;
      // A sticker may close one armpit entirely. If the fist remains
      // separate, estimate the sleeve width from the other visible arm.
      if (rows[0].y > top+h*.58 || rows.length < h*.055) {
        const other = arms[side === 'r' ? 'l' : 'r'];
        const sleeve = other.filter(p => p.y < top+h*.56).map(p => 2*Math.abs(p.split-p.x));
        if (sleeve.length < h*.05 || Math.abs(rows.at(-1).y-other.at(-1).y) > h*.09) return;
        const thickness = sleeve.sort((a,b) => a-b)[Math.floor(sleeve.length/2)];
        if (thickness > w*.24) return;
        const offset = side === 'r' ? thickness : -thickness;
        const start = rows[0];
        const missing = outline.filter(p => p.y >= top+h*.46 && p.y < start.y);
        // At hip level the hand can touch the leg. Keep the inside edge
        // of the fist out of the leg measurement, especially at the hip.
        const blendStart = gap.y-h*.08;
        rows.unshift(...missing.map(p => {
          const t = Math.max(0, (p.y-blendStart)/Math.max(1, start.y-blendStart));
          const split = (p[side]+offset)*(1-t) + start.split*t;
          return { y: p.y, split, x: (p[side]+split)/2 };
        }));
        if (gap.y < start.y) gap[side] = (start.split + (side === 'r' ? gap.innerR : gap.innerL))/2;
      }
      const hand = nearest(rows, rows.at(-1).y-h*.038);
      const elbow = nearest(rows, (chestY+hand.y)/2);
      joints[side+'_shoulder'] = point(rows[0].split, chestY);
      joints[side+'_elbow'] = point(elbow.x, elbow.y);
      joints[side+'_hand'] = point(hand.x, hand.y);
      // Extrapolate the shin before a wide shoe pulls its centre outward.
      const slope = (shin[side]-gap[side]) / Math.max(1,shin.y-gap.y);
      joints[side+'_hip'] = point(gap[side], gap.y-h*.025);
      joints[side+'_knee'] = point(knee[side], knee.y);
      joints[side+'_foot'] = point(gap[side]+slope*(footY-gap.y), footY);
    }
    if (!rig.issue(joints)) return { joints, arms, legs };
  }

  // Require a supported spine and two distinct legs before cutting up a
  // human drawing. Check the actual edited joints on the preview and stage.
  function supportsParts({ data, width, height }, { bounds }, joints, standing) {
    const { left, right, top, bottom } = bounds;
    const w = right-left+1, h = bottom-top+1;
    if (w < 20 || h < 32 || w > h*1.8 || w < h*.24) return false;
    const cx = Math.floor(joints.hip[0]*width);
    const neck = Math.floor(joints.head[1]*height);
    const hip = Math.floor(joints.hip[1]*height);
    if (cx <= left || cx >= right || hip - neck < h*.10 ||
        (joints.l_foot[0]-joints.r_foot[0])*width < w*.12) return false;
    let spine = 0, legs = 0;
    for (let y = neck; y <= bottom; y++) {
      let mid = false, before = false, after = false;
      const tolerance = w * (y < hip ? .08 : .022);
      for (let x = left; x <= right; x++) {
        if (data[4*(y*width+x)+3] < 26) continue;
        if (Math.abs(x-cx) <= tolerance) mid = true;
        else if (x < cx) before = true;
        else after = true;
      }
      if (y < hip && mid) spine++;
      if (y > hip && y > top + h*.72 && before && after && !mid) legs++;
    }
    const tracked = !!standing && Math.abs(standing.legs[0].split-cx) < w*.12;
    return spine >= (hip-neck)*.72 && (legs >= h*.045 || tracked);
  }

  // Whole-image poses are continuous affine transforms with a positive determinant.
  // No cuts, masks or joint assignments are used for these modes.
  function whole(bounds, mode, motion, time) {
    const phase = time * Math.PI * 2;
    const a = Math.sin(phase), b = Math.cos(phase);
    const size = Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top) + 1;
    const cx = (bounds.left + bounds.right) / 2;
    const cy = (bounds.top + bounds.bottom) / 2;
    let angle = 0, dx = 0, dy = 0, pulse = 0;
    switch (motion) {
      case 'wave_hello': angle = 0.16 * Math.sin(phase * 1.5); dx = a * 0.035; break;
      case 'jumping': dy = -0.17 * (1 - b * b); pulse = 0.7 - 1.4 * a * a; break;
      case 'jumping_jacks': dy = -0.09 * (1 - b); angle = 0.13 * a; pulse = b; break;
      case 'dab': angle = 0.29 * Math.max(0, a) - 0.04; dy = 0.045 * Math.max(0, a); break;
      case 'zombie': angle = 0.1 * Math.sin(phase * 0.55); dx = 0.055 * Math.sin(phase * 0.55); dy = 0.026 * a; break;
      default: angle = 0.14 * a; dx = 0.045 * a; dy = 0.033 * Math.cos(2 * phase); pulse = Math.cos(2 * phase);
    }
    const stretch = mode === 'soft' ? 1 + 0.075 * (pulse + a * 0.18) : 1;
    const c = Math.cos(angle), s = Math.sin(angle);
    const xx = c * stretch, xy = -s / stretch, yx = s * stretch, yy = c / stretch;
    return [xx, yx, 0, xy, yy, 0, cx + dx * size - xx * cx - xy * cy, cy + dy * size - yx * cx - yy * cy, 1];
  }

  // Test actual textured triangles after skinning. Reject excessive stretch,
  // including a few isolated spikes, and broad regions of inverted triangles.
  function quality(mesh, matrices) {
    const { vertices: v, indices: idx } = mesh;
    const points = new Float32Array(v.length / 5 * 2);
    for (let i = 0, p = 0; i < v.length; i += 5, p += 2) {
      const x = v[i], y = v[i + 1], m = v[i + 2] * 9, n = v[i + 3] * 9, t = v[i + 4];
      for (let k = 0; k < 2; k++) {
        points[p + k] = (1 - t) * (matrices[m + k] * x + matrices[m + k + 3] * y + matrices[m + k + 6]) +
          t * (matrices[n + k] * x + matrices[n + k + 3] * y + matrices[n + k + 6]);
      }
    }
    let damaged = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      const dx = points[2 * b] - points[2 * a], dy = points[2 * b + 1] - points[2 * a + 1];
      const ex = points[2 * c] - points[2 * a], ey = points[2 * c + 1] - points[2 * a + 1];
      const area = Math.abs((v[5*b] - v[5*a]) * (v[5*c+1] - v[5*a+1]) - (v[5*c] - v[5*a]) * (v[5*b+1] - v[5*a+1]));
      const ratio = (dx * ey - dy * ex) / area;
      if (!Number.isFinite(ratio) || dx*dx + dy*dy + ex*ex + ey*ey > area * 80) return false;
      if (ratio < 0.08 || ratio > 3.2) damaged++;
    }
    return idx.length > 0 && damaged * 3 / idx.length < 0.022;
  }

  function attenuate(matrices, amount) {
    for (let i = 0; i < matrices.length; i += 9) {
      for (const k of [0, 1, 3, 4, 6, 7]) {
        const neutral = k === 0 || k === 4 ? 1 : 0;
        matrices[i + k] = neutral + (matrices[i + k] - neutral) * amount;
      }
    }
    return matrices;
  }

  function choose(item, motion, engine) {
    if (item.mode !== 'full') return item.mode;
    if (item.checked.has(motion)) return item.checked.get(motion);
    const height = item.bounds.bottom - item.bounds.top + 1;
    let result = item.kind === 'human' ? 'parts' : 'safe';
    for (const amount of [1, 0.36]) {
      let ok = true;
      for (let k = 0; k < 12; k++) {
        const { matrices } = engine.pose(item.rest, motion, engine.cycle(motion) * k / 12, height);
        if (!quality(item.mesh, attenuate(matrices, amount))) { ok = false; break; }
      }
      if (ok) { result = amount === 1 ? 'full' : 'gentle'; break; }
    }
    item.checked.set(motion, result);
    return result;
  }

  return { classify, fitLargeHead, armGaps, fitLoweredArms, fitStanding, supportsParts, names, whole, quality, choose, attenuate };
})();
if (typeof module !== 'undefined') module.exports = AutoMotion;
