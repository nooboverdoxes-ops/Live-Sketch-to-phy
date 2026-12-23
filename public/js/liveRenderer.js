// One WebGL context for the entire stage, with one indexed texture mesh per drawing.
// Devices without WebGL can still play the same poses using articulated Canvas pieces.
class LiveRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.items = new Map();
    this.gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
    if (this.gl) {
      this.initGL();
      canvas.addEventListener('webglcontextlost', event => event.preventDefault());
      canvas.addEventListener('webglcontextrestored', () => {
        this.initGL();
        for (const item of this.items.values()) this.upload(item);
      });
    } else this.ctx = canvas.getContext('2d');
    canvas.dataset.backend = this.gl ? 'webgl' : 'canvas';
  }

  initGL() {
    const gl = this.gl;
    const build = (vs, fs, attribs) => {
      const program = gl.createProgram();
      const compile = (kind, source) => {
        const shader = gl.createShader(kind);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
        gl.attachShader(program, shader);
        gl.deleteShader(shader);
      };
      compile(gl.VERTEX_SHADER, vs);
      compile(gl.FRAGMENT_SHADER, fs);
      attribs.forEach((name, idx) => gl.bindAttribLocation(program, idx, name));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
      return program;
    };
    this.program = build(`
      attribute vec2 point;
      attribute vec3 skin;
      uniform vec2 size;
      uniform vec4 frame;
      uniform mat3 bones[15];
      varying vec2 uv;
      void main() {
        vec3 p = vec3(point, 1.);
        vec2 pos = mix((bones[int(skin.x)] * p).xy, (bones[int(skin.y)] * p).xy, skin.z);
        gl_Position = vec4(frame.xy + frame.zw * pos, 0., 1.);
        uv = point / size;
      }`, `
      precision mediump float;
      varying vec2 uv;
      uniform sampler2D ink;
      void main() { gl_FragColor = texture2D(ink, uv); }`, ['point', 'skin']);
    this.point = 0;
    this.skin = 1;
    this.size = gl.getUniformLocation(this.program, 'size');
    this.frame = gl.getUniformLocation(this.program, 'frame');
    this.bones = gl.getUniformLocation(this.program, 'bones[0]');

    this.partsProgram = build(`
      attribute vec2 pos;
      attribute vec2 uv;
      uniform vec4 view;
      varying vec2 vUv;
      void main() {
        gl_Position = vec4(view.xy + view.zw * pos, 0., 1.);
        vUv = uv;
      }`, `
      precision mediump float;
      varying vec2 vUv;
      uniform sampler2D ink;
      void main() { gl_FragColor = texture2D(ink, vUv); }`, ['pos', 'uv']);
    this.partsView = gl.getUniformLocation(this.partsProgram, 'view');

    gl.useProgram(this.program);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  // Bind each vertex to its closest segment and a neighbouring segment.
  // Blend only across a shared joint so a nearby hand cannot drag the face.
  mesh(rest, width, height, bounds, pixels) {
    const segments = SketchRig.bones.map(([a, b]) => {
      const [x, y] = rest[a];
      const dx = rest[b][0] - x, dy = rest[b][1] - y;
      return { a, b, x, y, dx, dy, len2: Math.max(0.001, dx * dx + dy * dy) };
    });
    const step = Math.max(1, Math.max(width, height) / 90);
    const cols = Math.ceil(width / step), rows = Math.ceil(height / step);
    const count = (cols + 1) * (rows + 1);
    const vertices = new Float32Array(count * 5 * 2);
    let extra = count;
    const occupied = new Uint8Array(cols * rows);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!pixels.data[(y * width + x) * 4 + 3]) continue;
        occupied[Math.floor(y / height * rows) * cols + Math.floor(x / width * cols)] = 1;
      }
    }
    const indices = new Uint16Array(cols * rows * 6);
    const distances = new Float32Array(segments.length);
    const falloff = Math.max(1, (bounds.bottom - bounds.top) * 0.045);
    let k = 0;
    for (let row = 0; row <= rows; row++) {
      for (let col = 0; col <= cols; col++) {
        const x = col / cols * width, y = row / rows * height;
        let first = 0;
        for (let i = 0; i < segments.length; i++) {
          const seg = segments[i];
          const u = x - seg.x, v = y - seg.y;
          const t = Math.max(0, Math.min(1, (u * seg.dx + v * seg.dy) / seg.len2));
          distances[i] = (u - t * seg.dx) ** 2 + (v - t * seg.dy) ** 2;
          if (distances[i] < distances[first]) first = i;
        }
        if (y < rest.head[1] && Math.abs(x - rest.head[0]) < (bounds.right - bounds.left) * 0.33) first = 2;
        const joint = segments[first];
        let second = first;
        for (let i = 0; i < segments.length; i++) {
          if (i === first) continue;
          const s = segments[i];
          if (s.a !== joint.b && s.b !== joint.a) continue;
          if (second === first || distances[i] < distances[second]) second = i;
        }
        const difference = Math.max(0, Math.sqrt(distances[second]) - Math.sqrt(distances[first]));
        const blend = first === 2 && y < rest.head[1] ? 0 : 0.5 * Math.max(0, 1 - difference / falloff) ** 2;
        const index = row * (cols + 1) + col;
        vertices.set([x, y, first, second, blend], index * 5);
        if (!col || !row || !occupied[(row - 1) * cols + col - 1]) continue;
        const above = index - cols - 1;
        const corners = [above - 1, above, index, index - 1];
        // Split the mesh between opposite legs. A shared triangle here would stretch
        // the paper across empty space as the character does a jumping jack.
        if (y > Math.max(rest.r_hip[1], rest.l_hip[1])) {
          const leg = i => {
            const key = segments[vertices[i * 5 + 2]].b;
            return /_(hip|knee|foot)$/.test(key) ? key[0] : '';
          };
          const sides = corners.map(leg);
          if (sides.includes('r') && sides.includes('l')) {
            const side = sides.filter(s => s === 'r').length > 2 ? 'r' : 'l';
            const ref = corners[sides.indexOf(side)] * 5;
            for (let m = 0; m < 4; m++) {
              if (!sides[m] || sides[m] === side) continue;
              const at = corners[m] * 5;
              if (extra >= vertices.length / 5) break;
              vertices.set([vertices[at], vertices[at + 1], vertices[ref + 2], vertices[ref + 3], vertices[ref + 4]], extra * 5);
              corners[m] = extra++;
            }
          }
        }
        const [a, b, c, d] = corners;
        indices.set([a, b, c, a, c, d], k);
        k += 6;
      }
    }
    return { vertices: vertices.slice(0, extra * 5), indices: indices.slice(0, k), cols, rows };
  }

  // One snapshot per drawing. Its pixels and silhouette stay valid across
  // joint edits. Each preview rebuilds only the joint-dependent geometry.
  static prepareImage(image, kind = 'human') {
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    const source = document.createElement('canvas');
    source.width = width; source.height = height;
    const ctx = source.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height);
    const analysis = SketchRig.analyze(pixels);
    const mode = kind === 'human' && AutoMotion.classify(pixels, analysis);
    const standing = mode && mode !== 'full' && AutoMotion.fitStanding(pixels, analysis);
    return { source, pixels, analysis, mode, standing };
  }

  add(id, image, joints, kind = 'human') {
    this.addPrepared(id, LiveRenderer.prepareImage(image, kind), joints, kind);
  }

  addPrepared(id, drawing, joints, kind = 'human') {
    this.remove(id);
    const { pixels, analysis, standing } = drawing;
    const { width, height } = pixels;
    const { bounds } = analysis;
    const model = kind === 'human' ? null : PlayMotion.prepare(pixels, bounds);
    let mode = 'safe';
    const full = drawing.mode === 'full';
    const gaps = !model && !standing && AutoMotion.armGaps(pixels, analysis, joints);
    if (!model && AutoMotion.supportsParts(pixels, analysis, joints, standing)) {
      // Use one articulated representation for the entire cycle, including
      // transitions. A continuous mesh bridges gaps between limbs and fabric.
      mode = full && !(gaps.r && gaps.l) ? 'full' : 'parts';
    }
    const rest = SketchMotion.bind(joints, width, height);
    const quad = {
      vertices: new Float32Array([0, 0, 0, 0, 0, width, 0, 0, 0, 0, width, height, 0, 0, 0, 0, height, 0, 0, 0]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3])
    };
    const mesh = mode === 'full' ? this.mesh(rest, width, height, bounds, pixels) : quad;
    const item = { width, height, source: drawing.source, bounds, rest, mesh, mode, standing, gaps, kind,
      pixels: mode === 'parts' ? pixels : null, checked: new Map(), quad };
    if (model) {
      // Animated frames must never overwrite the editor's source image.
      item.source = document.createElement('canvas');
      const n = PlayMotion.size;
      item.source.width = item.source.height = n;
      item.model = model;
      item.frame = new ImageData(n, n);
      item.output = new Uint32Array(item.frame.data.buffer);
      item.width = item.height = n;
      const pad = (n - PlayMotion.span) / 2;
      item.bounds = { left: pad, top: pad, right: n - pad - 1, bottom: n - pad - 1 };
      quad.vertices.set([0, 0, 0, 0, 0, n, 0, 0, 0, 0, n, n, 0, 0, 0, 0, n, 0, 0, 0]);
    }
    this.items.set(id, item);
    if (this.gl) this.upload(item);
    else if (mode === 'full') item.pieces = this.cutPieces(item, pixels);
  }

  upload(item) {
    const gl = this.gl;
    const buffer = (target, data) => {
      const b = gl.createBuffer();
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return b;
    };
    item.vertices = buffer(gl.ARRAY_BUFFER, item.mesh.vertices);
    item.indices = buffer(gl.ELEMENT_ARRAY_BUFFER, item.mesh.indices);
    if (item.mode === 'full') {
      item.quadVertices = buffer(gl.ARRAY_BUFFER, item.quad.vertices);
      item.quadIndices = buffer(gl.ELEMENT_ARRAY_BUFFER, item.quad.indices);
    }
    item.frameKey = null;
    item.texture = this.createTexture(item.source);
    item.layers = null;
  }

  createTexture(source) {
    const gl = this.gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return texture;
  }

  static prepareRig({ pixels, analysis, mode, standing }) {
    if (standing && AutoMotion.supportsParts(pixels, analysis, standing.joints, standing)) {
      analysis.joints = standing.joints;
      return 'human';
    }
    const largeHead = AutoMotion.fitLargeHead(pixels, analysis);
    if (largeHead) analysis.joints = largeHead;
    const gaps = AutoMotion.armGaps(pixels, analysis, analysis.joints);
    const lowered = !largeHead && AutoMotion.fitLoweredArms(pixels, analysis, gaps);
    if (lowered) analysis.joints = lowered;
    if (mode !== 'full' || lowered) {
      if (!lowered) LiveRenderer.alignShoulders(pixels, analysis);
      LiveRenderer.alignLegs(pixels, analysis);
    }
    if (largeHead && AutoMotion.supportsParts(pixels, analysis, analysis.joints)) return 'human';
    return PlayMotion.suggest(pixels, analysis, mode);
  }

  // Estimate each leg from the rows where both legs are visible. In a
  // wide stance, interpolating from the waist places both hips near the
  // crotch and the shin can pivot around the inside edge of the drawing.
  static alignLegs({ data, width, height }, { joints, bounds }) {
    if (SketchRig.issue(joints)) return;
    const rest = SketchMotion.bind(joints, width, height);
    const center = Math.floor(rest.hip[0]);
    const rows = [];
    for (let y = Math.ceil(Math.max(rest.r_hip[1], rest.l_hip[1])); y <= bounds.bottom; y++) {
      const solid = x => data[4 * (y * width + x) + 3] >= 26;
      if (solid(center)) continue;
      const row = { y: y + .5 };
      for (const side of ['r', 'l']) {
        const sign = side === 'r' ? -1 : 1;
        let x = center;
        while (x >= bounds.left && x <= bounds.right && !solid(x)) x += sign;
        const start = x;
        while (x >= bounds.left && x <= bounds.right && solid(x)) x += sign;
        if (Math.abs(x - start) >= 2) row[side] = (start + x + 1 - sign) / 2;
      }
      if (row.r !== undefined && row.l !== undefined) rows.push(row);
    }
    const adjusted = { ...joints };
    for (const side of ['r', 'l']) {
      const hip = rest[side + '_hip'], foot = rest[side + '_foot'];
      const length = foot[1] - hip[1];
      const samples = rows.filter(p => p.y <= foot[1]);
      if (length < 16 || samples.length < length * .45) return;
      // Fit the axis without the shoe. Use the actual midpoint near the
      // knee so a deliberately bent leg keeps its original shape.
      const shaft = samples.filter(p => p.y < foot[1] - length * .15);
      if (shaft.length < 6) return;
      const mean = fn => shaft.reduce((sum, p) => sum + fn(p), 0) / shaft.length;
      const cx = mean(p => p[side]), cy = mean(p => p.y);
      const slope = mean(p => (p.y - cy) * (p[side] - cx)) / mean(p => (p.y - cy) ** 2);
      if (Math.abs(slope) > 1.2) return;
      const axis = y => cx + slope * (y - cy);
      // Ignore noisy or discontinuous runs, e.g. two figures side by side.
      if (mean(p => Math.abs(p[side] - axis(p.y))) > length * .07) return;
      const kneeY = (hip[1] + foot[1]) / 2;
      const knee = shaft.reduce((a, b) => Math.abs(a.y - kneeY) < Math.abs(b.y - kneeY) ? a : b);
      if (Math.abs(knee.y - kneeY) > length * .12) return;
      const point = (x, y) => [x / width, y / height];
      adjusted[side + '_hip'] = point(axis(hip[1]), hip[1]);
      adjusted[side + '_knee'] = point(knee[side], knee.y);
      adjusted[side + '_foot'] = point(axis(foot[1]), foot[1]);
    }
    if (!SketchRig.issue(adjusted)) Object.assign(joints, adjusted);
  }

  // Fit once, before the editor opens. Playback must respect the exact points
  // shown in the editor, including any manual shoulder or elbow adjustments.
  static alignShoulders(pixels, analysis) {
    const { width, height } = pixels;
    const { joints, bounds } = analysis;
    if (SketchRig.issue(joints)) return;
    const rest = SketchMotion.bind(joints, width, height);
    const center = rest.hip[0];
    const h = bounds.bottom - bounds.top + 1;
    const overlap = Math.max(1, h * .022);
    const adjusted = { ...joints };
    for (const side of ['r', 'l']) {
      const sign = side === 'r' ? -1 : 1;
      const shoulder = rest[side + '_shoulder'];
      // Measure the shirt at the waist. The shoulder estimates on drawings
      // with lowered arms are often well inside the shirt.
      const waist = Math.round(rest.hip[1]);
      let edge = Math.floor(center);
      while (edge > 0 && edge < width - 1 && pixels.data[4 * (waist * width + edge) + 3] > 25) edge += sign;
      const reach = (rest[side + '_hand'][0] - center) * sign;
      const radius = Math.max((shoulder[0] - center) * sign, Math.min(Math.abs(edge - center), reach * .62));
      const hand = rest[side + '_hand'];
      const pivot = shoulder.slice();
      if (radius > Math.abs(shoulder[0] - center) + overlap) {
        pivot[0] = center + sign * Math.max(overlap, radius - overlap * .45);
        pivot[1] = Math.max(rest.head[1] + overlap * 1.5, pivot[1] - Math.max(0, hand[1] - shoulder[1]) * .6);
      }
      const reachIn = Math.max(1, overlap * .8);
      let best = Infinity;
      const sx = Math.round(pivot[0]), sy = Math.round(pivot[1]);
      const limit = Math.ceil(h * .08);
      for (let y = Math.max(Math.ceil(rest.head[1]), sy - limit); y <= Math.min(height - 1, sy + limit); y++) {
        for (let x = Math.max(0, sx - limit); x <= Math.min(width - 1, sx + limit); x++) {
          const d = (x - sx) ** 2 + (y - sy) ** 2;
          if (d >= best) continue;
          const r = Math.round(reachIn);
          if (x < r || x + r >= width || y < r || y + r >= height) continue;
          const p = y * width + x;
          if ([0, r, -r, r * width, -r * width].some(k => pixels.data[4 * (p + k) + 3] < 128)) continue;
          pivot[0] = x;
          pivot[1] = y;
          best = d;
        }
      }
      if (!Number.isFinite(best)) continue;
      adjusted[side + '_shoulder'] = [pivot[0] / width, pivot[1] / height];
      const elbow = rest[side + '_elbow'];
      const mid = elbow.map((v, i) => v + (pivot[i] - shoulder[i]) * .5);
      // A hand near the outside of a mitten can pull the elbow to the
      // outline. Center it between the two visible edges across the arm.
      const dx = hand[0] - pivot[0], dy = hand[1] - pivot[1];
      const length = Math.max(1, Math.hypot(dx, dy));
      const normal = [-dy / length, dx / length];
      const edgeAt = direction => {
        for (let n = 0; n < limit; n++) {
          const x = Math.floor(mid[0] + normal[0] * n * direction);
          const y = Math.floor(mid[1] + normal[1] * n * direction);
          if (x < 0 || y < 0 || x >= width || y >= height || pixels.data[4 * (y * width + x) + 3] < 26) return n;
        }
        return 0; // No distinct edge between the arm and torso.
      };
      const a = edgeAt(-1), b = edgeAt(1);
      const shift = a && b ? Math.max(-overlap, Math.min(overlap, (b - a) * .5)) : 0;
      adjusted[side + '_elbow'] = mid.map((v, i) => (v + normal[i] * shift) / (i ? height : width));
    }
    if (!SketchRig.issue(adjusted)) analysis.joints = adjusted;
  }

  humanParts(item) {
    // A restored WebGL context may need a fresh copy of the source pixels.
    const pixels = item.pixels ?? item.source.getContext('2d').getImageData(0, 0, item.width, item.height);
    const { layers, face } = HumanParts.build(item, pixels);
    item.pixels = null;
    item.face = face;
    const gl = this.gl;
    if (gl) for (const part of layers) {
      part.texture = this.createTexture(part.canvas);
      part.vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, part.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, part.glVerts.byteLength, gl.DYNAMIC_DRAW);
      part.ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, part.indices, gl.STATIC_DRAW);
    }
    return layers;
  }

  deformLimb(part, matrices, outX, outY, xOff, yOff, scale) {
    const mT = part.offsetT, mA = part.offsetA, mB = part.offsetB;
    const thT = Math.atan2(matrices[mT + 1], matrices[mT]);
    const thA = Math.atan2(matrices[mA + 1], matrices[mA]);
    const thB = Math.atan2(matrices[mB + 1], matrices[mB]);
    const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    const dThS = wrap(thA - thT);
    const dThE = wrap(thB - thA);
    const { vCount, gxArr, gyArr, wSArr, wEArr, rx0, ry0, jx, jy } = part;
    const sTx = matrices[mT] * rx0 + matrices[mT + 3] * ry0 + matrices[mT + 6];
    const sTy = matrices[mT + 1] * rx0 + matrices[mT + 4] * ry0 + matrices[mT + 7];
    const sAx = matrices[mA] * rx0 + matrices[mA + 3] * ry0 + matrices[mA + 6];
    const sAy = matrices[mA + 1] * rx0 + matrices[mA + 4] * ry0 + matrices[mA + 7];
    const dsx = sAx - sTx, dsy = sAy - sTy;
    const socket = part.shoulder;
    const lift = socket ? -socket.side * dThS : 0;
    // Limit the angle at the torso so the shoulder retains a positive
    // width. Distribute the remaining turn along a circular arc.
    const tilt = Math.min(Math.max(lift * 1.12, 0), 1.32);
    const co = Math.cos(tilt), si = Math.sin(tilt);
    const dc = Math.cos(lift), ds = Math.sin(lift);
    const turn = lift - tilt;
    const curve = socket && Math.abs(turn) > 1e-5 ? socket.length / turn : 0;
    for (let i = 0; i < vCount; i++) {
      const wS = wSArr[i], wE = wEArr[i];
      let px = gxArr[i], py = gyArr[i];
      if (wE > 0) {
        const ae = wE * dThE, ce = Math.cos(ae), se = Math.sin(ae);
        const ex = px - jx, ey = py - jy;
        px = jx + ce * ex - se * ey;
        py = jy + se * ex + ce * ey;
      }
      const sx = px - rx0, sy = py - ry0;
      let fx, fy;
      if (socket) {
        // In torso coordinates u runs outwards from the shirt. Above
        // the armpit, u=0 stays fixed on the torso for every arm angle.
        const { side, bend, length, radius, seam } = socket;
        const u = (px - seam) * side, v = bend - sy;
        // Select the segment in the rest pose. A hand waving back over
        // the shoulder must not be bent a second time by the shoulder arc.
        const beyond = gyArr[i] >= jy || -v >= length;
        const t = beyond ? 1 : Math.max(0, -v / length);
        const angle = tilt + turn * t;
        const ca = Math.cos(angle), sa = Math.sin(angle);
        const tail = beyond ? -v - length : 0;
        // Integrate the tangent along the arc, then continue straight
        // towards the elbow. The zero-turn limit is a straight segment.
        const dx = curve ? curve * (co - ca) : t * length * si;
        const dy = curve ? curve * (sa - si) : t * length * co;
        let cap = si * u;
        if (!beyond && v > 0) cap = u > 0 ? Math.hypot(v, si * u) : cap + v;
        const out = (seam - rx0) * side + dx + ds * tail + co * radius + ca * (u - radius);
        const down = bend + dy + dc * tail - cap + (si - sa) * (u - radius);
        fx = sTx + matrices[mT] * side * out - matrices[mT + 1] * down;
        fy = sTy + matrices[mT + 1] * side * out + matrices[mT] * down;
      } else {
        const as = thT + wS * dThS, cs = Math.cos(as), ss = Math.sin(as);
        // The upper leg follows the thigh along its length. Only its width
        // rotates gradually away from the shirt, keeping the centerline straight.
        const anchor = part.isArmLimb ? 0 : Math.min(sy, Math.max(0, part.hipSplit - ry0));
        fx = sTx + dsx * wS + cs * sx - matrices[mT + 1] * anchor - matrices[mA + 1] * (sy - anchor);
        fy = sTy + dsy * wS + ss * sx + matrices[mT] * anchor + matrices[mA] * (sy - anchor);
      }
      if (outX) {
        outX[i] = xOff + scale * fx;
        outY[i] = yOff + scale * fy;
      } else {
        part.glVerts[i * 4] = fx;
        part.glVerts[i * 4 + 1] = fy;
      }
    }
  }

  drawParts(item, matrices, x, y, scale) {
    const gl = this.gl;
    if (gl) {
      const sx = 2 / this.canvas.width, sy = -2 / this.canvas.height;
      gl.useProgram(this.partsProgram);
      gl.uniform4f(this.partsView, x * sx - 1, y * sy + 1, scale * sx, scale * sy);
      for (const part of item.layers) {
        const v = part.glVerts;
        if (part.limb) {
          this.deformLimb(part, matrices);
        } else {
          const m = part.offset;
          const a = matrices[m], b = matrices[m + 1], c = matrices[m + 3], d = matrices[m + 4], e = matrices[m + 6], f = matrices[m + 7];
          const x0 = part.x0, y0 = part.y0, x1 = x0 + part.cw, y1 = y0 + part.ch;
          v[0] = a * x0 + c * y0 + e; v[1] = b * x0 + d * y0 + f;
          v[4] = a * x1 + c * y0 + e; v[5] = b * x1 + d * y0 + f;
          v[8] = a * x1 + c * y1 + e; v[9] = b * x1 + d * y1 + f;
          v[12] = a * x0 + c * y1 + e; v[13] = b * x0 + d * y1 + f;
        }
        gl.bindTexture(gl.TEXTURE_2D, part.texture);
        gl.bindBuffer(gl.ARRAY_BUFFER, part.vbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, v);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
        gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.ibo);
        gl.drawElements(gl.TRIANGLES, part.indices.length, gl.UNSIGNED_SHORT, 0);
      }
      return;
    }

    // 2D Canvas fallback: exact same 3-bone rotational limb bending via expanded textured triangles.
    const ctx = this.ctx;
    const drawTri = (canvas, u0, v0, u1, v1, u2, v2, x0, y0, x1, y1, x2, y2) => {
      const du1 = u1 - u0, dv1 = v1 - v0, du2 = u2 - u0, dv2 = v2 - v0;
      const det = du1 * dv2 - dv1 * du2;
      if (Math.abs(det) < 1e-4) return;
      const cx = (x0 + x1 + x2) / 3, cy = (y0 + y1 + y2) / 3;
      const pad = (px, py) => {
        const dx = px - cx, dy = py - cy, len = Math.hypot(dx, dy) || 1;
        return [px + dx / len * 1.15, py + dy / len * 1.15];
      };
      const [p0x, p0y] = pad(x0, y0), [p1x, p1y] = pad(x1, y1), [p2x, p2y] = pad(x2, y2);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(p0x, p0y); ctx.lineTo(p1x, p1y); ctx.lineTo(p2x, p2y);
      ctx.closePath();
      ctx.clip();
      const dx1 = x1 - x0, dy1 = y1 - y0, dx2 = x2 - x0, dy2 = y2 - y0;
      const ma = (dx1 * dv2 - dx2 * dv1) / det;
      const mb = (dy1 * dv2 - dy2 * dv1) / det;
      const mc = (du1 * dx2 - du2 * dx1) / det;
      const md = (du1 * dy2 - du2 * dy1) / det;
      ctx.setTransform(ma, mb, mc, md, x0 - ma * u0 - mc * v0, y0 - mb * u0 - md * v0);
      ctx.drawImage(canvas, 0, 0);
      ctx.restore();
    };
    ctx.save();
    for (const part of item.layers) {
      if (!part.limb) {
        const m = part.offset;
        ctx.setTransform(scale * matrices[m], scale * matrices[m + 1], scale * matrices[m + 3], scale * matrices[m + 4],
          x + scale * matrices[m + 6], y + scale * matrices[m + 7]);
        ctx.drawImage(part.canvas, part.x0, part.y0);
        continue;
      }
      this.deformLimb(part, matrices, part.dxArr, part.dyArr, x, y, scale);
      const { sxArr, syArr, dxArr, dyArr } = part;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (const q of part.quads) {
        drawTri(part.canvas, sxArr[q.a], syArr[q.a], sxArr[q.b], syArr[q.b], sxArr[q.e], syArr[q.e],
          dxArr[q.a], dyArr[q.a], dxArr[q.b], dyArr[q.b], dxArr[q.e], dyArr[q.e]);
        drawTri(part.canvas, sxArr[q.a], syArr[q.a], sxArr[q.e], syArr[q.e], sxArr[q.d], syArr[q.d],
          dxArr[q.a], dyArr[q.a], dxArr[q.e], dyArr[q.e], dxArr[q.d], dyArr[q.d]);
      }
    }
    ctx.restore();
  }

  cutPieces({ width, height, mesh }, pixels) {
    const pieces = SketchRig.bones.map(() => new ImageData(width, height));
    for (let y = 0; y < height; y++) {
      const row = Math.round(y * mesh.rows / height);
      for (let x = 0; x < width; x++) {
        const p = (y * width + x) * 4;
        if (!pixels.data[p + 3]) continue;
        const i = (row * (mesh.cols + 1) + Math.round(x * mesh.cols / width)) * 5;
        const piece = pieces[mesh.vertices[i + 2]];
        piece.data.set(pixels.data.subarray(p, p + 4), p);
      }
    }
    return pieces.map(data => {
      const c = document.createElement('canvas');
      c.width = width; c.height = height;
      c.getContext('2d').putImageData(data, 0, 0);
      return c;
    });
  }

  remove(id) {
    const item = this.items.get(id);
    if (item && this.gl) {
      this.gl.deleteTexture(item.texture);
      if (item.layers) {
        for (const part of item.layers) {
          if (part.texture) this.gl.deleteTexture(part.texture);
          if (part.vbo) this.gl.deleteBuffer(part.vbo);
          if (part.ibo) this.gl.deleteBuffer(part.ibo);
        }
      }
      this.gl.deleteBuffer(item.vertices);
      this.gl.deleteBuffer(item.indices);
      if (item.quadVertices) this.gl.deleteBuffer(item.quadVertices);
      if (item.quadIndices) this.gl.deleteBuffer(item.quadIndices);
    }
    this.items.delete(id);
  }

  clear() {
    for (const id of this.items.keys()) this.remove(id);
    this.begin();
  }

  begin() {
    const { width, height } = this.canvas;
    if (this.gl) {
      this.gl.viewport(0, 0, width, height);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    } else this.ctx.clearRect(0, 0, width, height);
  }

  draw(id, motion, time, x, y, size, transition) {
    const item = this.items.get(id);
    if (!item) return;
    const { rest, bounds, width, height } = item;
    const h = bounds.bottom - bounds.top + 1;
    const mode = AutoMotion.choose(item, motion, SketchMotion);
    const whole = mode !== 'full' && mode !== 'gentle' && mode !== 'parts';
    let matrices;
    if (item.model) {
      const tick = Math.floor(time / .04);
      const key = motion + tick;
      if (key !== item.frameKey) {
        item.frameKey = key;
        PlayMotion.frame(item.model, item.kind, SketchRig.motions.indexOf(motion), tick * .04, item.output);
        item.source.getContext('2d').putImageData(item.frame, 0, 0);
        if (this.gl) {
          const gl = this.gl;
          gl.bindTexture(gl.TEXTURE_2D, item.texture);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, item.source);
        }
      }
      matrices = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    } else if (whole) {
      matrices = new Float32Array(AutoMotion.whole(bounds, mode, motion, time));
      if (transition) {
        const prev = AutoMotion.whole(bounds, mode, transition.previous, time);
        const t = Math.min(1, Math.max(0, transition.elapsed / 0.32));
        for (let i = 0; i < 9; i++) matrices[i] = prev[i] + (matrices[i] - prev[i]) * t;
      }
    } else {
      const blend = transition && AutoMotion.choose(item, transition.previous, SketchMotion) === mode ? transition : null;
      if (mode === 'parts' && !item.layers) item.layers = this.humanParts(item);
      matrices = SketchMotion.pose(rest, motion, time, h, blend, item.face).matrices;
      if (mode === 'gentle') AutoMotion.attenuate(matrices, 0.36);
    }
    const scale = size / Math.max(h, bounds.right - bounds.left + 1);
    x -= (bounds.left + bounds.right) * 0.5 * scale;
    y -= (bounds.top + bounds.bottom) * 0.5 * scale;
    if (mode === 'parts') return this.drawParts(item, matrices, x, y, scale);
    const gl = this.gl;
    if (gl) {
      gl.useProgram(this.program);
      const sx = 2 / this.canvas.width, sy = -2 / this.canvas.height;
      gl.uniform2f(this.size, width, height);
      gl.uniform4f(this.frame, x * sx - 1, y * sy + 1, scale * sx, scale * sy);
      gl.uniformMatrix3fv(this.bones, false, matrices);
      gl.bindTexture(gl.TEXTURE_2D, item.texture);
      gl.bindBuffer(gl.ARRAY_BUFFER, whole && item.quadVertices || item.vertices);
      gl.vertexAttribPointer(this.point, 2, gl.FLOAT, false, 20, 0);
      gl.vertexAttribPointer(this.skin, 3, gl.FLOAT, false, 20, 8);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, whole && item.quadIndices || item.indices);
      gl.drawElements(gl.TRIANGLES, whole ? 6 : item.mesh.indices.length, gl.UNSIGNED_SHORT, 0);
    } else {
      const ctx = this.ctx;
      ctx.save();
      const parts = whole ? [item.source] : item.pieces;
      parts.forEach((part, i) => {
        const m = i * 9;
        ctx.setTransform(scale * matrices[m], scale * matrices[m + 1], scale * matrices[m + 3], scale * matrices[m + 4],
          x + scale * matrices[m + 6], y + scale * matrices[m + 7]);
        ctx.drawImage(part, 0, 0);
      });
      ctx.restore();
    }
  }
}
