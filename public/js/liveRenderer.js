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
    const program = gl.createProgram();
    const compile = (kind, source) => {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    };
    compile(gl.VERTEX_SHADER, `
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
      }`);
    compile(gl.FRAGMENT_SHADER, `
      precision mediump float;
      varying vec2 uv;
      uniform sampler2D ink;
      void main() { gl_FragColor = texture2D(ink, uv); }`);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    this.point = gl.getAttribLocation(program, 'point');
    this.skin = gl.getAttribLocation(program, 'skin');
    this.size = gl.getUniformLocation(program, 'size');
    this.frame = gl.getUniformLocation(program, 'frame');
    this.bones = gl.getUniformLocation(program, 'bones[0]');
    gl.enableVertexAttribArray(this.point);
    gl.enableVertexAttribArray(this.skin);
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

  add(id, image, joints) {
    this.remove(id);
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    const source = document.createElement('canvas');
    source.width = width; source.height = height;
    const ctx = source.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height);
    const analysis = SketchRig.analyze(pixels);
    const { bounds } = analysis;
    const mode = AutoMotion.classify(pixels, analysis);
    const rest = SketchMotion.bind(joints, width, height);
    const quad = {
      vertices: new Float32Array([0,0,0,0,0, width,0,0,0,0, width,height,0,0,0, 0,height,0,0,0]),
      indices: new Uint16Array([0,1,2,0,2,3])
    };
    const mesh = mode === 'full' ? this.mesh(rest, width, height, bounds, pixels) : quad;
    const item = { width, height, source, bounds, rest, mesh, mode, checked: new Map(), quad };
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
    item.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, item.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, item.source);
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
    const whole = mode !== 'full' && mode !== 'gentle';
    let matrices;
    if (whole) {
      matrices = new Float32Array(AutoMotion.whole(bounds, mode, motion, time));
      if (transition) {
        const prev = AutoMotion.whole(bounds, mode, transition.previous, time);
        const t = Math.min(1, Math.max(0, transition.elapsed / 0.32));
        for (let i = 0; i < 9; i++) matrices[i] = prev[i] + (matrices[i] - prev[i]) * t;
      }
    } else {
      const blend = transition && AutoMotion.choose(item, transition.previous, SketchMotion) === mode ? transition : null;
      matrices = SketchMotion.pose(rest, motion, time, h, blend).matrices;
      if (mode === 'gentle') AutoMotion.attenuate(matrices, 0.36);
    }
    const scale = size / Math.max(h, bounds.right - bounds.left + 1);
    x -= (bounds.left + bounds.right) * 0.5 * scale;
    y -= (bounds.top + bounds.bottom) * 0.5 * scale;
    const gl = this.gl;
    if (gl) {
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
