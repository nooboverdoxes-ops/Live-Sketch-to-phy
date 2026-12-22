// Shared canvas for the drawing page and the big screen.
class PhysicsRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dancerLayer = document.getElementById('dancerLayer');
    this.isDrawingPage = document.body.classList.contains('draw-page');
    this.dancers = new Map();
    this.live = null;
    this.liveTime = 0;
    this.worldWidth = 1600;
    this.worldHeight = 900;

    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;

    // World entities
    this.bodies = new Map();
    this.liveStrokes = new Map();
    this.creatureDrafts = new Map();
    this.creatureSprites = new Map();

    // Visual FX
    this.particles = [];
    this.portals = [];
    this.badges = [];
    this.eraserCursor = null; // { x, y, radius } when hovering/dragging brush eraser
    this.time = 0;

    this.sky = this._makeChristmasSky();
    this.snowCrystal = new Path2D();
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      const x = Math.cos(angle), y = Math.sin(angle);
      this.snowCrystal.moveTo(0, 0);
      this.snowCrystal.lineTo(10 * x, 10 * y);
      this.snowCrystal.moveTo(8 * x - 2 * y, 8 * y + 2 * x);
      this.snowCrystal.lineTo(5.5 * x, 5.5 * y);
      this.snowCrystal.lineTo(8 * x + 2 * y, 8 * y - 2 * x);
    }
    const flakeCount = 24;
    this.snowflakes = Array.from({ length: flakeCount }, (_, i) => ({
      x: (i + Math.random()) / flakeCount,
      y: Math.random(),
      crystal: i % 4 === 1,
      depth: Math.random(),
      phase: Math.random() * Math.PI * 2
    }));

    window.addEventListener('resize', () => this.resize());
    if (window.ResizeObserver && canvas.parentElement) {
      new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    }
    this.resize();
  }

  resize() {
    const rect = this.canvas.parentElement
      ? this.canvas.parentElement.getBoundingClientRect()
      : { width: window.innerWidth, height: window.innerHeight };
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.canvas.style.width = `${rect.width}px`;
    this.canvas.style.height = `${rect.height}px`;

    this.scale = Math.min(rect.width / this.worldWidth, rect.height / this.worldHeight);
    this.offsetX = (rect.width - this.worldWidth * this.scale) / 2;
    this.offsetY = (rect.height - this.worldHeight * this.scale) / 2;
    this.dpr = dpr;
    this.cssWidth = rect.width;
    this.cssHeight = rect.height;
    if (this.dancerLayer) {
      this.dancerLayer.style.inset = this.offsetY + 'px ' + this.offsetX + 'px';
    }
  }

  screenToWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.offsetX) / this.scale,
      y: (clientY - rect.top - this.offsetY) / this.scale
    };
  }

  contains(p) {
    return p.x >= 0 && p.x <= this.worldWidth && p.y >= 0 && p.y <= this.worldHeight;
  }

  clampPoint(p) {
    return { x: Math.max(0, Math.min(this.worldWidth, p.x)), y: Math.max(0, Math.min(this.worldHeight, p.y)) };
  }

  setFullState(state) {
    this.worldWidth = state.worldWidth || 1600;
    this.worldHeight = state.worldHeight || 900;
    this.live?.clear();
    this.liveTime = (state.time || 0) / 1000;
    for (const el of this.dancers.values()) el.remove();
    this.dancers.clear();
    this.badges.length = this.portals.length = this.particles.length = 0;
    this.bodies.clear();
    this.creatureSprites.clear();
    for (const b of state.bodies || []) this.bodies.set(b.id, b);
    this.resize();
  }

  applyTick(dynamicList, time) {
    if (Number.isFinite(time)) this.liveTime = time / 1000;
    for (const [id, x, y, angle] of dynamicList) {
      const b = this.bodies.get(id);
      if (b) { b.x = x; b.y = y; b.angle = angle; }
    }
  }

  changeMotion({ id, motion, previous, changedAt, gifUrl, shuffle }) {
    const body = this.bodies.get(id);
    if (body?.gifUrl && gifUrl) {
      body.gifUrl = gifUrl;
      body.gifMotion = motion;
      const el = this.dancers.get(id);
      if (el) el.querySelector('img').src = gifUrl;
    }
    if (body?.live) Object.assign(body.live, { motion, previous, changedAt, shuffle });
  }

  addBody(body, badge) {
    this.bodies.set(body.id, body);
    if (badge && (badge.labelTh || badge.label)) {
      this.badges.push({
        x: badge.x,
        y: badge.y,
        text: badge.labelTh || badge.label,
        color: badge.color || '#60A5FA',
        born: performance.now(),
        duration: 1300
      });
    }
    if (body.kind === 'creature') {
      this.portals.push({
        x: body.x,
        y: body.y,
        r: Math.max(body.width || 90, body.height || 90) * 0.65,
        color: body.color || '#60A5FA',
        born: performance.now(),
        duration: 850
      });
    }
    this.spawnBurst(body.x, body.y, body.color || '#60A5FA', body.kind === 'creature' ? 18 : 10);
  }

  removeEntities({ removedBodies = [] }) {
    for (const rb of removedBodies) {
      const existing = this.bodies.get(rb.id);
      if (existing) {
        this.spawnBurst(existing.x, existing.y, existing.color || '#94A3B8', 12);
        if (existing.live) this.live?.remove(rb.id);
        this.dancers.get(rb.id)?.remove();
        this.dancers.delete(rb.id);
        this.bodies.delete(rb.id);
        this.creatureSprites.delete(rb.id);
      }
    }
  }

  spawnBurst(x, y, color = '#F59E0B', count = 10) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = 1.2 + Math.random() * 4.2;
      this.particles.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: 2.5 + Math.random() * 3.5,
        color,
        life: 1,
        decay: 0.026 + Math.random() * 0.02
      });
    }
  }

  setLiveStroke(key, payload) { this.liveStrokes.set(key, payload); }
  clearLiveStroke(key) { this.liveStrokes.delete(key); }

  setCreatureDraft(senderId, strokes, ownerName = '') {
    if (!strokes || strokes.length === 0) this.creatureDrafts.delete(senderId);
    else this.creatureDrafts.set(senderId, { strokes, ownerName });
  }
  clearCreatureDraft(senderId) { this.creatureDrafts.delete(senderId); }

  render() {
    this.time += 0.016;
    const ctx = this.ctx;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.fillStyle = this.isDrawingPage ? '#222C40' : '#0B101D';
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    if (this.isDrawingPage && this.offsetY > 60) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#D6DFEF';
      ctx.font = '14px system-ui, sans-serif';
      ctx.fillText(this.drawingHint || 'วาดในกรอบด้านล่าง', this.cssWidth / 2, this.offsetY - 20, this.cssWidth - 16);
      ctx.restore();
    }
    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.scale, this.scale);
    ctx.beginPath();
    ctx.rect(0, 0, this.worldWidth, this.worldHeight);
    ctx.clip();

    const drafting = this.creatureDrafts.size > 0 || this.liveStrokes.size > 0;
    ctx.drawImage(this.sky, 0, 0, this.worldWidth, this.worldHeight);
    this._drawSnow(ctx);
    if (drafting && this.isDrawingPage) {
      ctx.fillStyle = 'rgba(10, 20, 38, 0.5)';
      ctx.fillRect(0, 0, this.worldWidth, this.worldHeight);
    }
    if (this.live) this.live.begin();
    if (this.dancerLayer) this.dancerLayer.classList.toggle('drafting', drafting);
    ctx.save();
    if (drafting) ctx.globalAlpha = 0.25;
    for (const b of this.bodies.values()) this._drawBody(ctx, b);
    ctx.restore();
    for (const draft of this.creatureDrafts.values()) this._drawCreatureDraft(ctx, draft);
    for (const stroke of this.liveStrokes.values()) this._drawLiveStroke(ctx, stroke);
    this._drawPortals(ctx);
    this._updateAndDrawParticles(ctx);
    this._drawBadges(ctx);
    this._drawEraserCursor(ctx);

    if (this.isDrawingPage && (this.offsetY > 4 || this.offsetX > 4)) {
      ctx.save();
      ctx.strokeStyle = 'rgba(214, 223, 239, 0.32)';
      ctx.lineWidth = Math.max(1.5, 1.5 / (this.scale || 1));
      ctx.strokeRect(0, 0, this.worldWidth, this.worldHeight);
      ctx.restore();
    }

    ctx.restore();
  }

  _drawSnow(ctx) {
    if (!this.scale) return;
    const t = performance.now() / 1000;
    // Keep flakes visible on a phone even when the whole stage shrinks to fit.
    const crystalScale = Math.max(1, 0.55 / this.scale);
    const dotScale = Math.max(1, 0.48 / this.scale);
    const margin = 14 * crystalScale;
    const height = this.worldHeight + 2 * margin;
    ctx.save();
    ctx.fillStyle = 'rgba(240, 248, 255, 0.82)';
    ctx.strokeStyle = 'rgba(225, 242, 255, 0.88)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const flake of this.snowflakes) {
      const x = flake.x * this.worldWidth + 18 * Math.sin(t * 0.8 + flake.phase);
      const y = (flake.y * height + t * (45 + flake.depth * 35)) % height - margin;
      if (flake.crystal) {
        const size = crystalScale * (1 + flake.depth * 0.25);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(flake.phase + t * 0.28);
        ctx.scale(size, size);
        ctx.stroke(this.snowCrystal);
        ctx.restore();
      } else {
        const radius = (2.5 + flake.depth * 2) * dotScale;
        ctx.moveTo(x + radius, y);
        ctx.arc(x, y, radius, 0, Math.PI * 2);
      }
    }
    ctx.fill();
    ctx.restore();
  }

  _makeChristmasSky() {
    // Cache the stationary lights and stars separately from the falling snow.
    const sky = document.createElement('canvas');
    sky.width = this.worldWidth;
    sky.height = this.worldHeight;
    const ctx = sky.getContext('2d');
    const night = ctx.createLinearGradient(0, 0, 0, sky.height);
    night.addColorStop(0, '#0C162A');
    night.addColorStop(1, '#1A2D48');
    ctx.fillStyle = night;
    ctx.fillRect(0, 0, sky.width, sky.height);

    ctx.fillStyle = 'rgba(222, 237, 255, 0.38)';
    for (let i = 0; i < 36; i++) {
      ctx.beginPath();
      ctx.arc(Math.random() * sky.width, Math.random() * sky.height,
        0.8 + Math.random() * 1.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Three shallow garlands keep the middle clear for drawings.
    const span = sky.width / 3;
    const colors = ['#FFDB98', '#F98C80', '#FFDB98', '#80CEB1'];
    ctx.strokeStyle = 'rgba(204, 220, 223, 0.38)';
    ctx.lineWidth = 2;
    for (let row = 0; row < 3; row++) {
      const left = row * span;
      ctx.beginPath();
      ctx.moveTo(left, -6);
      ctx.quadraticCurveTo(left + span / 2, 78, left + span, -6);
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const t = (i + 0.5) / 8;
        const x = left + t * span;
        const y = -6 + 2 * 84 * t * (1 - t);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(0.25 * (1 - 2 * t));
        ctx.fillStyle = '#87939F';
        ctx.fillRect(-2.5, 0, 5, 7);
        ctx.fillStyle = ctx.shadowColor = colors[i % colors.length];
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.ellipse(0, 12, 5.5, 7, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    return sky;
  }

  _getCreatureSprite(b) {
    const cached = this.creatureSprites.get(b.id);
    if (b.imageDataUrl) {
      if (cached && cached.isImage) return cached;
      const img = new Image();
      const entry = {
        canvas: img,
        isImage: true,
        loaded: false,
        w: Math.max(48, Math.ceil(b.width || 160)),
        h: Math.max(48, Math.ceil(b.height || 160))
      };
      img.onload = () => { entry.loaded = true; };
      img.src = b.imageDataUrl;
      this.creatureSprites.set(b.id, entry);
      return entry;
    }
    if (cached) return cached;

    const pad = 34;
    const canvasW = Math.max(48, Math.ceil(b.width || 90)) + pad * 2;
    const canvasH = Math.max(48, Math.ceil(b.height || 90)) + pad * 2;

    // 1. Render smooth hand-drawn strokes onto a crisp layer
    const strokeCanvas = document.createElement('canvas');
    strokeCanvas.width = canvasW;
    strokeCanvas.height = canvasH;
    const sctx = strokeCanvas.getContext('2d');
    sctx.translate(canvasW / 2, canvasH / 2);
    sctx.lineCap = 'round';
    sctx.lineJoin = 'round';

    const drawStrokePath = (ctx2d, pts) => {
      ctx2d.beginPath();
      ctx2d.moveTo(pts[0].x, pts[0].y);
      if (pts.length === 2) {
        ctx2d.lineTo(pts[1].x, pts[1].y);
      } else {
        for (let i = 1; i < pts.length - 1; i++) {
          ctx2d.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
        }
        ctx2d.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      }
    };

    this.drawInk(sctx, b.strokes);

    // 2. Build warm matte Paper Cutout backing (#F6F3EB die-cut sticker look!)
    const paperFill = document.createElement('canvas');
    paperFill.width = canvasW;
    paperFill.height = canvasH;
    const pfCtx = paperFill.getContext('2d');
    pfCtx.translate(canvasW / 2, canvasH / 2);
    pfCtx.lineCap = 'round';
    pfCtx.lineJoin = 'round';
    pfCtx.fillStyle = '#F6F3EB';
    pfCtx.strokeStyle = '#F6F3EB';
    for (const s of b.strokes || []) {
      const pts = s.points;
      if (!pts?.length) continue;
      pfCtx.globalCompositeOperation = s.isEraser ? 'destination-out' : 'source-over';
      const diameter = s.isEraser ? s.width : s.width + 18;
      if (pts.length === 1) {
        pfCtx.beginPath();
        pfCtx.arc(pts[0].x, pts[0].y, diameter / 2, 0, Math.PI * 2);
        pfCtx.fill();
        continue;
      }
      drawStrokePath(pfCtx, pts);
      pfCtx.lineWidth = diameter;
      pfCtx.stroke();
      if (!s.isEraser && pts.length >= 4 && Math.hypot(pts[0].x - pts.at(-1).x, pts[0].y - pts.at(-1).y) < 35) {
        pfCtx.closePath();
        pfCtx.fill();
      }
    }

    // 3. Composite final Paper Cutout Sprite (paper backing + crisp strokes on top)
    const off = document.createElement('canvas');
    off.width = canvasW;
    off.height = canvasH;
    const octx = off.getContext('2d');
    octx.shadowColor = 'rgba(0, 0, 0, 0.28)';
    octx.shadowBlur = 10;
    octx.shadowOffsetY = 4;
    octx.drawImage(paperFill, 0, 0);
    octx.shadowBlur = 0;
    octx.shadowOffsetY = 0;
    octx.drawImage(strokeCanvas, 0, 0);

    const entry = { canvas: off, isImage: false, loaded: true, w: canvasW, h: canvasH };
    this.creatureSprites.set(b.id, entry);
    return entry;
  }

  // A DOM image plays the GIF. The same Matter body drives it on every screen.
  _drawDancer(b) {
    let el = this.dancers.get(b.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'dancer';
      const img = document.createElement('img');
      img.src = b.gifUrl;
      img.alt = b.ownerName || 'ตัวละครเต้น';
      el.appendChild(img);
      if (b.ownerName) {
        const name = document.createElement('span');
        name.textContent = b.ownerName;
        el.appendChild(name);
      }
      this.dancerLayer.appendChild(el);
      this.dancers.set(b.id, el);
    }
    el.style.width = b.width * this.scale + 'px';
    el.style.transform = 'translate(' + b.x * this.scale + 'px,' + b.y * this.scale + 'px) translate(-50%, -50%)';
  }

  _drawName(ctx, b) {
    const labelY = b.y + b.height * 0.53 + 14;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 13px "Inter", "Noto Sans Thai", system-ui, sans-serif';
    const tw = ctx.measureText(b.ownerName).width;
    this._roundRect(ctx, b.x - tw / 2 - 8, labelY - 11, tw + 16, 22, 11);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.fillStyle = '#18181B';
    ctx.fillText(b.ownerName, b.x, labelY + 0.5);
    ctx.restore();
  }

  _drawLiveDancer(ctx, b) {
    const sprite = this._getCreatureSprite(b);
    if (!sprite.loaded) return;
    if (!this.live) {
      const layer = document.createElement('canvas');
      layer.className = 'live-stage';
      this.dancerLayer.prepend(layer);
      this.live = new LiveRenderer(layer);
    }
    const layer = this.live.canvas;
    const scale = this.scale * this.dpr;
    const w = Math.round(this.worldWidth * scale), h = Math.round(this.worldHeight * scale);
    if (layer.width !== w || layer.height !== h) {
      layer.width = w;
      layer.height = h;
      this.live.begin();
    }
    if (!this.live.items.has(b.id)) {
      try {
        this.live.add(b.id, sprite.canvas, b.live.joints, b.live.kind);
      } catch (error) {
        console.warn('Cannot prepare motion mesh', error);
        sprite.loaded = false;
        return;
      }
    }
    const elapsed = this.liveTime - b.live.changedAt;
    const transition = b.live.previous && elapsed < 0.32 ? { previous: b.live.previous, elapsed } : null;
    this.live.draw(b.id, b.live.motion, this.liveTime + b.seed / 1000, b.x * scale, b.y * scale, b.width * scale * 0.79, transition);
    if (b.ownerName) this._drawName(ctx, b);
  }

  _drawBody(ctx, b) {
    if (b.live) return this._drawLiveDancer(ctx, b);
    if (b.gifUrl) return this._drawDancer(b);
    if (b.kind === 'creature') {
      const sprite = this._getCreatureSprite(b);
      const w = b.width || 90;
      const h = b.height || 90;
      const t = this.time + (b.seed || 0) * 0.01;

      if (Math.random() < 0.035) {
        this.particles.push({
          x: b.x + (Math.random() - 0.5) * w * 0.35,
          y: b.y + h * 0.3,
          vx: (Math.random() - 0.5) * 0.4,
          vy: 0.35 + Math.random() * 0.5,
          r: 2 + Math.random() * 2,
          color: 'rgba(226, 232, 240, 0.7)',
          life: 0.7,
          decay: 0.022
        });
      }

      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.angle);
      if (sprite.loaded) {
        const pulse = 1 + Math.sin(t * 3.0) * 0.02;
        ctx.scale(pulse, 2 - pulse);
        ctx.drawImage(sprite.canvas, -sprite.w / 2, -sprite.h / 2, sprite.w, sprite.h);
      }
      ctx.restore();

      if (b.ownerName) this._drawName(ctx, b);
      return;
    }

    // Standard physics shapes (circle, box, polygon, polyline)
    const color = b.color || '#60A5FA';
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.angle);

    if (b.kind === 'circle') {
      ctx.beginPath();
      ctx.arc(0, 0, b.radius || 24, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.stroke();
    } else if (b.kind === 'box') {
      this._roundRect(ctx, -b.width / 2, -b.height / 2, b.width, b.height, 8);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.stroke();
    } else if (b.kind === 'polygon' && b.vertices && b.vertices.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(b.vertices[0].x, b.vertices[0].y);
      for (let i = 1; i < b.vertices.length; i++) ctx.lineTo(b.vertices[i].x, b.vertices[i].y);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.5)';
      ctx.lineJoin = 'round';
      ctx.stroke();
    } else if (b.kind === 'polyline' && b.points && b.points.length >= 2) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(b.points[0].x, b.points[0].y);
      for (let i = 1; i < b.points.length; i++) ctx.lineTo(b.points[i].x, b.points[i].y);
      ctx.lineWidth = b.thickness || 14;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Shared by the drawing surface, exported PNG and released sprites.
  drawInk(ctx, strokes) {
    ctx.save();
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const s of strokes) {
      const pts = s.points;
      if (!pts?.length) continue;
      ctx.globalCompositeOperation = s.isEraser ? 'destination-out' : 'source-over';
      ctx.strokeStyle = ctx.fillStyle = s.color || '#60A5FA';
      ctx.lineWidth = s.width || (s.isEraser ? 30 : 8.5);
      ctx.beginPath();
      if (pts.length === 1) {
        ctx.arc(pts[0].x, pts[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawCreatureDraft(ctx, draft) {
    const strokes = (draft && draft.strokes) || [];
    if (strokes.length === 0) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    for (const s of strokes) {
      if (s.isEraser || !s.points) continue;
      for (const p of s.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }
    if (!isFinite(minX)) return;

    // Render draft on an offscreen canvas so brush eraser strokes ('destination-out') erase cleanly!
    const pad = 28;
    const dw = Math.max(40, Math.ceil(maxX - minX) + pad * 2);
    const dh = Math.max(40, Math.ceil(maxY - minY) + pad * 2);
    if (!this._draftCanvas) this._draftCanvas = document.createElement('canvas');
    if (this._draftCanvas.width !== dw || this._draftCanvas.height !== dh) {
      this._draftCanvas.width = dw;
      this._draftCanvas.height = dh;
    }
    const dctx = this._draftCanvas.getContext('2d');
    dctx.clearRect(0, 0, dw, dh);
    dctx.save();
    dctx.translate(-minX + pad, -minY + pad);
    dctx.lineCap = 'round';
    dctx.lineJoin = 'round';

    this.drawInk(dctx, strokes);
    dctx.restore();

    ctx.save();
    ctx.drawImage(this._draftCanvas, minX - pad, minY - pad);
    const framePad = 18;
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    this._roundRect(ctx, minX - framePad, minY - framePad, (maxX - minX) + framePad * 2, (maxY - minY) + framePad * 2, 14);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawEraserCursor(ctx) {
    if (!this.eraserCursor) return;
    const { x, y, radius } = this.eraserCursor;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.stroke();
    ctx.restore();
  }

  _drawLiveStroke(ctx, stroke) {
    const pts = stroke.points;
    if (!pts || pts.length < 2) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.strokeStyle = stroke.color || '#60A5FA';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.85;
    ctx.stroke();
    ctx.restore();
  }

  _drawPortals(ctx) {
    const now = performance.now();
    for (let i = this.portals.length - 1; i >= 0; i--) {
      const p = this.portals[i];
      const t = (now - p.born) / p.duration;
      if (t > 1) { this.portals.splice(i, 1); continue; }
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (0.4 + t * 1.05), 0, Math.PI * 2);
      ctx.lineWidth = 4 * (1 - t * 0.6);
      ctx.strokeStyle = p.color;
      ctx.stroke();
      ctx.restore();
    }
  }

  _updateAndDrawParticles(ctx) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.life -= p.decay;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * p.life, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawBadges(ctx) {
    const now = performance.now();
    for (let i = this.badges.length - 1; i >= 0; i--) {
      const b = this.badges[i];
      const t = (now - b.born) / b.duration;
      if (t > 1) { this.badges.splice(i, 1); continue; }
      const alpha = t < 0.15 ? t / 0.15 : t > 0.7 ? (1 - t) / 0.3 : 1;
      const y = b.y - t * 38;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = '600 15px "Inter", "Noto Sans Thai", system-ui, sans-serif';
      const tw = ctx.measureText(b.text).width;
      this._roundRect(ctx, b.x - tw / 2 - 12, y - 14, tw + 24, 28, 14);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.fill();
      ctx.fillStyle = '#18181B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.text, b.x, y + 0.5);
      ctx.restore();
    }
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}

window.PhysicsRenderer = PhysicsRenderer;
