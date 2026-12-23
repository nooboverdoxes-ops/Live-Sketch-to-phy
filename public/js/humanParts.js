// Build the same masks and geometry for WebGL and Canvas. All coordinates
// are in the original drawing until the renderer applies a pose.
const HumanParts = (() => {
  const offsets = Object.fromEntries(SketchRig.bones.map(([, end], i) => [end, i * 9]));

  function smoothstep(t) {
    const c = Math.max(0, Math.min(1, t));
    return c * c * (3 - 2 * c);
  }

  function spineX(rest, y) {
    if (y <= rest.head[1]) return rest.head[0];
    if (y <= rest.torso[1]) {
      const t = (y - rest.head[1]) / Math.max(1, rest.torso[1] - rest.head[1]);
      return rest.head[0] + (rest.torso[0] - rest.head[0]) * t;
    }
    if (y <= rest.hip[1]) {
      const t = (y - rest.torso[1]) / Math.max(1, rest.hip[1] - rest.torso[1]);
      return rest.torso[0] + (rest.hip[0] - rest.torso[0]) * t;
    }
    return rest.hip[0];
  }

  // Bridge gaps in the observed boundary where a sticker joins two limbs.
  function boundary(rows, height) {
    const xs = new Float32Array(height);
    let i = 0;
    for (let y = 0; y < height; y++) {
      while (i + 1 < rows.length && rows[i + 1].y <= y) i++;
      const a = rows[i], b = rows[i + 1];
      xs[y] = !b || y <= a.y ? a.split : a.split + (b.split - a.split) * (y - a.y) / (b.y - a.y);
    }
    return xs;
  }

  function neckOverlap({ bounds, rest, width, solid, overlap, traced }) {
    const w = bounds.right - bounds.left + 1;
    const neckY = rest.head[1];
    // Follow the actual neck on each side of the pivot. A tilted chin
    // uncovers a wedge whose depth grows with distance from that pivot.
    const neckX = Math.round(rest.head[0]);
    const neckRow = traced ? Math.floor(neckY) : Math.round(neckY);
    let neckL = neckX, neckR = neckX;
    while (neckL > 0 && solid(neckL, neckRow)) neckL--;
    while (neckR < width - 1 && solid(neckR, neckRow)) neckR++;
    const depth = overlap * .45;
    const neckHalfW = Math.max(overlap * 1.4, Math.min((neckR - neckL) * .52, w * .22));
    // A 22 degree nod needs room for tan(22°) times the offset, plus filtering.
    const neckDepth = new Float32Array(width);
    for (let x = bounds.left; x <= bounds.right; x++) {
      const offset = Math.abs(x - rest.head[0]);
      if (traced) {
        if (x > neckL && x < neckR && offset <= w * .22) neckDepth[x] = Math.max(depth, 2 + offset * .41);
      } else if (offset <= neckHalfW) neckDepth[x] = depth;
    }
    return neckDepth;
  }

  function legSplit({ bounds, rest, standing, h, overlap, width, solid }) {
    const hipY = rest.hip[1];
    const splitY = (rest.r_hip[1] + rest.l_hip[1]) / 2;
    // Require a sustained gap. A scan line or a transparent crease in a
    // skirt must not become the first row of two independently moving legs.
    let crotchY = standing ? standing.legs[0].y : splitY;
    let gapRows = 0;
    for (let y = Math.round((rest.torso[1] + hipY) / 2); !standing && y <= bounds.bottom; y++) {
      const cx = Math.round(spineX(rest, y));
      if (cx < 0 || cx >= width || solid(cx, y)) { gapRows = 0; continue; }
      let leftHit = false, rightHit = false;
      for (let x = bounds.left; x < cx; x++) if (solid(x, y)) { leftHit = true; break; }
      for (let x = cx + 1; x <= bounds.right; x++) if (solid(x, y)) { rightHit = true; break; }
      gapRows = leftHit && rightHit ? gapRows + 1 : 0;
      if (gapRows >= Math.max(2, h * .015)) { crotchY = y - gapRows + 1; break; }
    }
    const coveredHips = !standing && crotchY > splitY + h * .1 && hipY > rest.torso[1] + 2;
    const hipSplit = Math.max(rest.torso[1] + overlap, coveredHips ? crotchY - 1 : Math.min(crotchY - 1, splitY + overlap));
    return { crotchY, coveredHips, hipSplit };
  }

  // Each cut writes a sleeve pixel and returns true only when the arm owns
  // it exclusively. The overlap stays on the shirt as the shoulder turns.
  function standingArm({ height, bounds, solid, overlap, neckY }, { sign, sy, mask }, rows) {
    const edge = boundary(rows, height);
    let end = rows.at(-1).y;
    // The standing fit ignores runs narrower than a finger. Follow
    // the last few connected rows out to the actual tip of the fist.
    const outer = sign < 0 ? bounds.left : bounds.right;
    while (end < bounds.bottom && end - rows.at(-1).y < overlap) {
      let x = outer;
      while ((x - edge[end]) * sign > 0 && !solid(x, end + 1)) x -= sign;
      if ((x - edge[end]) * sign <= 0) break;
      end++;
    }
    return (x, y, i, color) => {
      if (y <= neckY + 1 || y > end) return false;
      const out = (x - edge[y]) * sign;
      // Include a narrow margin for filtering at the pinned edge.
      if (out > (y < sy + overlap ? -2 : 0)) mask[i] = color;
      return out > 0;
    };
  }

  function tracedArm({ height, overlap, neckY }, { sign, sx, sy, dx, dy, mask, rgba }, gaps) {
    const edge = boundary(gaps, height);
    const first = gaps[0], end = gaps.at(-1).y;
    const length = Math.max(1, Math.hypot(dx, dy));
    const radius = Math.max(overlap, Math.min(first.width / 2, length / 2, first.y - sy - 1));
    // Retain the top of the sleeve with the collar. Round the bottom
    // of this patch so it stops before the visible armpit.
    const collar = Math.max(radius, Math.min(first.width, sy - neckY, length / 2));
    const top = Math.min(sy + radius, first.y) - collar;
    for (let y = 0; y < first.y; y++) {
      const t = smoothstep((y - sy) / Math.max(1, first.y - sy));
      edge[y] = sx + (first.split - sx) * t;
    }
    return (x, y, i, color) => {
      if (y <= neckY || y > end) return false;
      const outside = (x - edge[y]) * sign >= 0;
      const u = x - sx, v = y - sy;
      const cap = u * u + v * v <= radius * radius;
      if (!outside && !cap) return false;
      // Cut across the upper arm, trimming the corner that would
      // otherwise carry a piece of the neckline around with the hand.
      const along = (u * dx + v * dy) / length;
      const across = sign * (u * dy - v * dx) / length;
      if (!cap && y < first.y && along < Math.min(radius, Math.max(0, across - radius))) return false;
      mask[i] = color;
      if (y >= first.y) return outside;
      if (cap) {
        // Only feather the moving copy. The shirt keeps the source alpha.
        rgba[4 * i + 3] *= smoothstep(1 + along / radius);
        return false;
      }
      return u * u + Math.max(0, y - top) ** 2 > collar * collar;
    };
  }

  function estimateArm(body, arm, { hipSplit, coveredHips }) {
    const { rest, h, width, solid, colors, overlap, bounds, neckY } = body;
    const { sign, sx, sy, dx, dy, ey, hand, mask } = arm;
    const hem = hipSplit - Math.max(2, overlap * .4);
    const hipY = rest.hip[1];
    const compact = neckY - bounds.top > h * .48;
    // No visible armpit. Estimate the shirt wall from the lower torso.
    const edges = [];
    const start = coveredHips ? rest.torso[1] : (rest.torso[1] + hipY) / 2;
    for (let y = Math.round(start); y < (coveredHips ? hipY : hipSplit); y++) {
      const center = Math.floor(spineX(rest, y));
      let x = center;
      while (solid(x, y)) x += sign;
      if (x !== center && sign * (hand[0] - x) > 0) edges.push(x);
    }
    edges.sort((a, b) => a - b);
    const wall = edges[Math.floor(edges.length / 2)] ?? sx;
    // Extend a cross-section from the first clear column of the arm
    // back under the shirt. Rotate that overlap about the real shoulder.
    const cutX = Math.round(wall + sign * Math.max(2, overlap * .36));
    const t = Math.abs(dx) > 1 ? Math.min(1, Math.max(0, (cutX - sx) / dx)) : 0;
    const cy = Math.round(sy + t * dy);
    let top = cy, bottom = cy;
    while (top > neckY && solid(cutX, top - 1)) top--;
    while (bottom < hipSplit && solid(cutX, bottom + 1)) bottom++;
    const mid = (top + bottom) / 2;
    const reach = (cutX - sx) * sign;
    const slope = (mid - sy) / Math.max(reach, overlap);
    const radius = Math.max(overlap, Math.min(h * .045, (bottom - top + 1) * .5 / Math.hypot(1, slope)));
    const sleeveColor = (x, y, color) => {
      const inward = (cutX - x) * sign;
      if (inward <= 0) return color;
      if (inward > reach + radius) return 0;
      if (!solid(cutX, cy) || bottom - top > h * .16 || reach <= 0) {
        return Math.hypot(x - sx, y - sy) <= radius * 1.4 || (x - wall) * sign > 0 ? color : 0;
      }
      const row = Math.round(y + inward * slope);
      if (row < top || row > bottom) return 0;
      // Round the end perpendicular to the arm, not along the image axes.
      const rx = (x - sx) * sign, ry = y - sy;
      if (rx + ry * slope < 0 && rx * rx + ry * ry > radius * radius) return 0;
      return colors[row * width + cutX];
    };
    const limit = Math.max(hand[1], ey, sy) + overlap * 2;
    return (x, y, i, color) => {
      if (y <= neckY + 1 || y >= hem) return false;
      if (coveredHips) {
        if (y >= limit && Math.hypot(x - hand[0], y - hand[1]) >= overlap * 4) return false;
      } else if (compact && y >= hand[1] + overlap * 2) return false;
      mask[i] = sleeveColor(x, y, color);
      return (x - wall) * sign > 0 && mask[i] === color;
    };
  }

  function armCut(body, hips, side, mask) {
    const { rest, standing, gaps } = body;
    const [sx, sy] = rest[side + '_shoulder'];
    const [ex, ey] = rest[side + '_elbow'];
    const arm = { sign: side === 'r' ? -1 : 1, sx, sy, ey, dx: ex - sx, dy: ey - sy,
      hand: rest[side + '_hand'], mask, rgba: new Uint8ClampedArray(mask.buffer) };
    if (standing) return standingArm(body, arm, standing.arms[side]);
    if (gaps?.[side]) return tracedArm(body, arm, gaps[side]);
    return estimateArm(body, arm, hips);
  }

  // A high shoulder can cross the neck cut. Keep those small islands on
  // the shirt when the head turns, preserving detached hair and details.
  function cleanMask(imgData, torso, colors, neck) {
    const { width, height } = imgData;
    const d = imgData.data, n = width * height;
    const seen = new Uint8Array(n), q = new Int32Array(n);
    let end = 0, largest;
    const components = [];
    for (let start = 0; start < n; start++) {
      if (seen[start] || d[start * 4 + 3] < 26) continue;
      const first = end;
      q[end++] = start;
      seen[start] = 1;
      for (let k = first; k < end; k++) {
        const p = q[k], px = p % width, py = (p - px) / width;
        for (let dy = -1; dy <= 1; dy++) {
          const ny2 = py + dy;
          if (ny2 < 0 || ny2 >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx2 = px + dx;
            if (nx2 < 0 || nx2 >= width) continue;
            const j = ny2 * width + nx2;
            if (!seen[j] && d[j * 4 + 3] >= 26) { seen[j] = 1; q[end++] = j; }
          }
        }
      }
      const piece = q.subarray(first, end);
      components.push(piece);
      if (!largest || piece.length > largest.length) largest = piece;
    }
    for (const piece of components) {
      if (piece === largest) continue;
      if (neck && (piece.length > neck.maxArea ||
        !piece.some(p => Math.floor(p / width) === neck.row && torso[p + width]))) continue;
      for (const p of piece) {
        // Detached islands on the shirt side of a cut still belong to
        // the drawing. Do not erase them when cleaning up a limb.
        torso[p] = colors[p];
        d[p * 4 + 3] = 0;
      }
    }
  }

  function split({ bounds, rest, standing, gaps }, { width, height, data }) {
    const h = bounds.bottom - bounds.top + 1;
    const overlap = Math.max(2, h * .022);
    const traced = Boolean(gaps?.r || gaps?.l);
    const neckY = rest.head[1];
    const colors = new Uint32Array(data.buffer, data.byteOffset, width * height);
    const solid = (x, y) => x >= 0 && x < width && y >= 0 && y < height &&
      data[4 * (y * width + x) + 3] >= 26;
    const body = { bounds, rest, standing, gaps, h, width, height, overlap, traced, neckY, colors, solid };
    const neckDepth = neckOverlap(body);
    const hips = legSplit(body);
    const { hipSplit, crotchY } = hips;
    const legEdge = standing && boundary(standing.legs, height);
    const partNames = ['r_leg', 'l_leg', 'r_arm', 'l_arm', 'torso', 'head'];
    const buffers = Object.fromEntries(partNames.map(n => [n, new ImageData(width, height)]));
    const masks = Object.fromEntries(partNames.map(n => [n, new Uint32Array(buffers[n].data.buffer)]));
    const cutArms = ['r', 'l'].map(side => armCut(body, hips, side, masks[side + '_arm']));

    for (let y = bounds.top; y <= bounds.bottom; y++) {
      const sx = legEdge && y >= hipSplit ? legEdge[y] : spineX(rest, y);
      for (let x = bounds.left; x <= bounds.right; x++) {
        const i = y * width + x;
        if (!data[4 * i + 3]) continue;
        const color = colors[i];
        if (y <= neckY || (!traced && y <= neckY + neckDepth[x])) masks.head[i] = color;
        if (y < neckY) {
          if (y >= neckY - neckDepth[x]) masks.torso[i] = color;
          continue;
        }
        const index = Number(x >= sx);
        if (cutArms[index](x, y, i, color)) continue;
        if (y <= hipSplit) masks.torso[i] = color;
        if (y >= hipSplit - overlap * .6) {
          const side = index ? 'l' : 'r';
          masks[side + '_leg'][i] = color;
          // Share only the still-connected strip of fabric above the leg gap.
          if (y < crotchY && Math.abs(x - sx) < overlap * .4) {
            masks.r_leg[i] = masks.l_leg[i] = color;
          }
        }
      }
    }

    if (standing || traced) cleanMask(buffers.head, masks.torso, colors, { row: Math.floor(neckY), maxArea: overlap ** 2 });
    cleanMask(buffers.r_arm, masks.torso, colors);
    cleanMask(buffers.l_arm, masks.torso, colors);
    return { buffers, hipSplit };
  }

  function cropMask(imgData) {
    const { width, height } = imgData;
    const d = imgData.data;
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (d[(y * width + x) * 4 + 3] > 0) {
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < x0) return null;
    x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1);
    x1 = Math.min(width - 1, x1 + 1); y1 = Math.min(height - 1, y1 + 1);
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    const canvas = document.createElement('canvas');
    canvas.width = cw; canvas.height = ch;
    const crop = new ImageData(cw, ch);
    for (let y = 0; y < ch; y++) {
      const srcRow = ((y + y0) * width + x0) * 4;
      crop.data.set(d.subarray(srcRow, srcRow + cw * 4), y * cw * 4);
    }
    canvas.getContext('2d').putImageData(crop, 0, 0);

    return { canvas, crop, x0, y0, cw, ch };
  }

  function meshCells(crop, rows, cols, wEArr) {
    const { width: cw, height: ch } = crop;
    const quads = [];
    for (let r = 0; r < rows; r++) {
      const qy0 = Math.floor(ch * r / rows), qy1 = Math.min(ch - 1, Math.ceil(ch * (r + 1) / rows));
      for (let c = 0; c < cols; c++) {
        const qx0 = Math.floor(cw * c / cols), qx1 = Math.min(cw - 1, Math.ceil(cw * (c + 1) / cols));
        let occ = false;
        for (let yy = qy0; yy <= qy1 && !occ; yy++) {
          for (let xx = qx0; xx <= qx1; xx++) {
            if (crop.data[(yy * cw + xx) * 4 + 3] > 0) { occ = true; break; }
          }
        }
        if (!occ) continue;
        const a = r * (cols + 1) + c, b = a + 1, dn = a + cols + 1, e = dn + 1;
        quads.push({ a, b, e, d: dn, avgW: (wEArr[a] + wEArr[b] + wEArr[dn] + wEArr[e]) * .25 });
      }
    }
    quads.sort((p, q) => p.avgW - q.avgW);
    const indices = new Uint16Array(quads.length * 6);
    quads.forEach((q, qi) => indices.set([q.a, q.b, q.e, q.a, q.e, q.d], qi * 6));
    return { quads, indices };
  }

  function buildLimb(item, hipSplit, imgData, rootKey, midKey, tipKey) {
    const region = cropMask(imgData);
    if (!region) return null;
    const { canvas, crop, x0, y0, cw, ch } = region;
    const { rest, standing, bounds } = item;
    const falloff = Math.max(8, (bounds.bottom - bounds.top + 1) * .045);
    const isArmLimb = rootKey.endsWith('_shoulder');
    const p0 = rest[rootKey], j = rest[midKey], p1 = rest[tipKey];
    const rx0 = p0[0], ry0 = p0[1], jx = j[0], jy = j[1];
    const ax = jx - rx0, ay = jy - ry0, la = Math.max(1, Math.hypot(ax, ay));
    const bx = p1[0] - jx, by = p1[1] - jy, lb = Math.max(1, Math.hypot(bx, by));
    let ux = ax / la + bx / lb, uy = ay / la + by / lb;
    const lu = Math.hypot(ux, uy);
    if (lu < .05) { ux = bx / lb; uy = by / lb; } else { ux /= lu; uy /= lu; }
    const R = Math.max(falloff, Math.min(la, lb) * .42);
    // Spread the turn over the thigh. A short eased blend can fold the
    // outside edge over itself when the torso leans against the step.
    const hipBlendLength = Math.max(4, jy - hipSplit, la * .85);
    const sleeve = standing && isArmLimb && standing.arms[rootKey[0]];
    // For a gap opening below the elbow the observed sleeve is still
    // joined to the shirt. Keep the smooth centreline blend in that case.
    const freeElbow = isArmLimb && item.gaps?.[rootKey[0]]?.[0].y <= jy;
    const side = rootKey[0] === 'r' ? -1 : 1;
    let shoulder;
    if (sleeve) {
      // Measure the sleeve near the elbow, clear of the hand and armpit.
      const row = sleeve.reduce((a, b) => Math.abs(a.y - jy) < Math.abs(b.y - jy) ? a : b);
      const radius = Math.max(la * .14, Math.min(la * .32, Math.abs(row.x - row.split)));
      shoulder = { side, seam: sleeve[0].split - side * 1.5, radius, bend: radius * .26, length: radius * 1.9 };
    }
    const step = Math.max(3, Math.round(Math.max(cw, ch) / (sleeve ? 25 : 14)));
    const cols = Math.max(1, Math.ceil(cw / step));
    const rows = Math.max(1, Math.ceil(ch / step));
    const vCount = (cols + 1) * (rows + 1);
    const gxArr = new Float32Array(vCount);
    const gyArr = new Float32Array(vCount);
    const wSArr = new Float32Array(vCount);
    const wEArr = new Float32Array(vCount);
    const sxArr = new Float32Array(vCount);
    const syArr = new Float32Array(vCount);
    const glVerts = new Float32Array(vCount * 4);
    let vi = 0;
    for (let r = 0; r <= rows; r++) {
      const ly = ch * r / rows, gy = y0 + ly;
      for (let c = 0; c <= cols; c++) {
        const lx = cw * c / cols, gx = x0 + lx;
        gxArr[vi] = gx;
        gyArr[vi] = gy;
        const wS = isArmLimb ? 1 : Math.min(1, Math.max(0, (gy - hipSplit) / hipBlendLength));
        // The outside of a bent sleeve travels farther than its centre.
        // Give those vertices more space to turn without folding over.
        const along = (gx - jx) * ux + (gy - jy) * uy;
        let wE = smoothstep(.5 + along / (2 * R)) * wS;
        if (shoulder || freeElbow) {
          const across = Math.abs((gx - jx) * uy - (gy - jy) * ux);
          // Spread the elbow turn over about 160 degrees around the joint.
          wE = Math.max(0, Math.min(1, .5 + Math.atan2(along, Math.max(across, R * .5)) / 2.8));
        }
        wSArr[vi] = wS;
        wEArr[vi] = wE;
        sxArr[vi] = lx;
        syArr[vi] = ly;
        glVerts[vi * 4 + 2] = lx / cw;
        glVerts[vi * 4 + 3] = ly / ch;
        vi++;
      }
    }
    const { quads, indices } = meshCells(crop, rows, cols, wEArr);
    return {
      limb: true, canvas, x0, y0, cw, ch, rx0, ry0, jx, jy, isArmLimb, hipSplit, shoulder,
      offsetT: offsets.torso, offsetA: offsets[midKey], offsetB: offsets[tipKey],
      vCount, gxArr, gyArr, wSArr, wEArr, sxArr, syArr, glVerts,
      dxArr: new Float32Array(vCount), dyArr: new Float32Array(vCount),
      quads, indices
    };
  }

  function buildRigid(imgData, boneKey) {
    const region = cropMask(imgData);
    if (!region) return null;
    const { canvas, x0, y0, cw, ch } = region;
    const glVerts = new Float32Array([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 0, 1]);
    const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
    return { limb: false, canvas, x0, y0, cw, ch, offset: offsets[boneKey], glVerts, indices };
  }

  function build(item, pixels) {
    const { buffers, hipSplit } = split(item, pixels);
    const head = buildRigid(buffers.head, 'crown');
    const face = head && item.gaps?.r && item.gaps.l
      ? { x: head.x0 + head.cw / 2, y: head.y0 + head.ch / 2, radius: Math.min(head.cw, head.ch) / 2 }
      : null;
    // Keep raised hands visible in front of the head throughout transitions.
    const layers = [
      buildLimb(item, hipSplit, buffers.r_leg, 'r_hip', 'r_knee', 'r_foot'),
      buildLimb(item, hipSplit, buffers.l_leg, 'l_hip', 'l_knee', 'l_foot'),
      buildRigid(buffers.torso, 'torso'),
      head,
      buildLimb(item, hipSplit, buffers.r_arm, 'r_shoulder', 'r_elbow', 'r_hand'),
      buildLimb(item, hipSplit, buffers.l_arm, 'l_shoulder', 'l_elbow', 'l_hand')
    ].filter(Boolean);
    return { layers, face };
  }

  return { build };
})();
