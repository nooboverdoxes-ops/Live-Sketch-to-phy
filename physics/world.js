// Unified Zero-G Space Physics World (Matter.js)
const Matter = require('matter-js');
const decomp = require('poly-decomp');
const { recognizeStroke, dist } = require('./sketchRecognizer');

Matter.Common.setDecomp(decomp);

const { Engine, World, Bodies, Body, Constraint, Events, Query, Vector } = Matter;

const WORLD_WIDTH = 1600;
const WORLD_HEIGHT = 900;

class PhysicsWorld {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.engine = Engine.create({ positionIterations: 8, velocityIterations: 6 });
    this.world = this.engine.world;

    // World settings (Default: Zero-G Space)
    this.paused = false;
    this.slowMo = false;
    this.bouncy = true;
    this.gravityPreset = 'zero'; // 'zero' | 'moon' | 'earth'

    this.nextId = 1;
    this.bodyMeta = new Map(); // id -> { body, meta }
    this.creatures = new Map(); // id -> { nextThrustAt }
    this.undoStack = []; // [{ id, ownerId }]
    this.activeGrabs = new Map(); // socketId -> { constraint, bodyId }

    this._setupCollisionEvents();
    this.reset();
  }

  _genId(prefix = 'e') {
    return `${prefix}_${this.nextId++}`;
  }

  _setupCollisionEvents() {
    Events.on(this.engine, 'collisionStart', (event) => {
      if (this.paused || !this.callbacks.onCollision) return;
      for (const pair of event.pairs) {
        const a = pair.bodyA.parent;
        const b = pair.bodyB.parent;
        const relVel = Vector.magnitude(Vector.sub(a.velocity, b.velocity));
        if (relVel > 3.2 && pair.collision.supports && pair.collision.supports.length > 0) {
          const pt = pair.collision.supports[0];
          this.callbacks.onCollision({
            x: pt.x,
            y: pt.y,
            intensity: Math.min(1, (relVel - 2.5) / 14)
          });
        }
      }
    });
  }

  _addSpaceBoundaries() {
    const opts = { isStatic: true, restitution: 0.85, friction: 0.05, label: 'boundary' };
    World.add(this.world, [
      Bodies.rectangle(-40, WORLD_HEIGHT / 2, 80, WORLD_HEIGHT + 200, opts),
      Bodies.rectangle(WORLD_WIDTH + 40, WORLD_HEIGHT / 2, 80, WORLD_HEIGHT + 200, opts),
      Bodies.rectangle(WORLD_WIDTH / 2, -40, WORLD_WIDTH + 200, 80, opts),
      Bodies.rectangle(WORLD_WIDTH / 2, WORLD_HEIGHT + 40, WORLD_WIDTH + 200, 80, opts)
    ]);
  }

  _applyGravity() {
    if (this.gravityPreset === 'moon') this.engine.gravity.y = 0.28;
    else if (this.gravityPreset === 'earth') this.engine.gravity.y = 1.05;
    else this.engine.gravity.y = 0;
  }

  reset() {
    for (const { meta } of this.bodyMeta.values()) this.callbacks.onRemove?.(meta);
    World.clear(this.world, false);
    this.bodyMeta.clear();
    this.creatures.clear();
    this.undoStack = [];
    this.activeGrabs.clear();
    this._addSpaceBoundaries();
    this._applyGravity();
    return this.getFullState();
  }

  setGravity(preset) {
    this.gravityPreset = preset;
    this._applyGravity();
  }

  setPaused(paused) {
    this.paused = !!paused;
  }

  setSlowMo(slowMo) {
    this.slowMo = !!slowMo;
  }

  setBouncy(bouncy) {
    this.bouncy = !!bouncy;
    const rest = this.bouncy ? 0.92 : 0.45;
    for (const { body, meta } of this.bodyMeta.values()) {
      if (!meta.isStatic) body.restitution = rest;
    }
  }

  _registerBody(id, body, meta) {
    body._customId = id;
    World.add(this.world, body);
    this.bodyMeta.set(id, { body, meta });
  }

  addStroke(rawPoints, { tool = 'smart', color = '#60A5FA', ownerId = null, ownerName = '' } = {}) {
    const shape = recognizeStroke(rawPoints, tool);
    if (!shape) return null;

    const rest = this.bouncy ? 0.9 : 0.45;
    const id = this._genId('draw');
    let body = null;
    let meta = null;
    let badgePos = { x: rawPoints[0].x, y: rawPoints[0].y };

    if (shape.type === 'circle') {
      body = Bodies.circle(shape.cx, shape.cy, shape.radius, {
        isStatic: shape.isStatic,
        restitution: rest,
        friction: 0.08,
        frictionAir: 0.008,
        density: 0.0022
      });
      meta = { id, kind: 'circle', isStatic: shape.isStatic, color, radius: shape.radius };
      badgePos = { x: shape.cx, y: shape.cy - shape.radius - 16 };
    } else if (shape.type === 'box') {
      body = Bodies.rectangle(shape.cx, shape.cy, shape.width, shape.height, {
        isStatic: shape.isStatic,
        restitution: rest,
        friction: 0.25,
        frictionAir: 0.008,
        density: 0.0022
      });
      meta = { id, kind: 'box', isStatic: shape.isStatic, color, width: shape.width, height: shape.height };
      badgePos = { x: shape.cx, y: shape.cy - shape.height / 2 - 16 };
    } else if (shape.type === 'polygon') {
      let cx = 0, cy = 0;
      for (const v of shape.vertices) { cx += v.x; cy += v.y; }
      cx /= shape.vertices.length;
      cy /= shape.vertices.length;
      try {
        body = Bodies.fromVertices(cx, cy, [shape.vertices], {
          isStatic: shape.isStatic,
          restitution: rest,
          friction: 0.25,
          frictionAir: 0.008,
          density: 0.0022
        }, true);
      } catch (_) {
        body = null;
      }
      if (!body) return null;
      const localVerts = shape.vertices.map((v) => ({ x: v.x - body.position.x, y: v.y - body.position.y }));
      meta = { id, kind: 'polygon', isStatic: shape.isStatic, color, vertices: localVerts };
      badgePos = { x: body.position.x, y: body.position.y - 30 };
    } else if (shape.type === 'polyline') {
      const pts = shape.points;
      if (pts.length < 2) return null;
      const parts = [];
      const thickness = shape.thickness || 16;
      for (let i = 0; i < pts.length - 1; i++) {
        const segLen = dist(pts[i], pts[i + 1]);
        if (segLen < 3) continue;
        parts.push(
          Bodies.rectangle((pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2, segLen + thickness * 0.4, thickness, {
            angle: Math.atan2(pts[i + 1].y - pts[i].y, pts[i + 1].x - pts[i].x),
            friction: 0.25,
            restitution: rest
          })
        );
      }
      if (parts.length === 0) return null;
      body = Body.create({ parts, isStatic: shape.isStatic, friction: 0.25, restitution: rest, density: 0.0022 });
      const localPts = pts.map((p) => ({ x: p.x - body.position.x, y: p.y - body.position.y }));
      meta = { id, kind: 'polyline', isStatic: shape.isStatic, color, points: localPts, thickness };
      const midPt = pts[Math.floor(pts.length / 2)];
      badgePos = { x: midPt.x, y: midPt.y - 24 };
    }

    if (!body || !meta) return null;
    this._registerBody(id, body, meta);
    this.undoStack.push({ id, ownerId });

    return {
      body: this._serializeBody(id, body, meta),
      badge: ownerName
        ? { x: badgePos.x, y: Math.max(40, badgePos.y), labelTh: ownerName, color }
        : null
    };
  }

  addCreature({ strokes = [], ownerId = null, ownerName = '' } = {}) {
    if (!Array.isArray(strokes) || strokes.length === 0) return null;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const cleanedStrokes = [];
    for (const s of strokes) {
      if (!Array.isArray(s?.points) || !s.points.length) return null;
      if (s.points.some(p => !Number.isFinite(p?.x) || !Number.isFinite(p?.y) ||
        p.x < 0 || p.y < 0 || p.x > WORLD_WIDTH || p.y > WORLD_HEIGHT)) return null;
      if (!s.isEraser) {
        for (const p of s.points) {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        }
      }
      cleanedStrokes.push({
        color: typeof s.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color) ? s.color : '#60A5FA',
        isEraser: Boolean(s.isEraser),
        width: s.isEraser ? 30 : 8.5,
        points: s.points
      });
    }
    if (cleanedStrokes.length === 0 || !isFinite(minX)) return null;

    const rawW = Math.max(44, maxX - minX);
    const rawH = Math.max(44, maxY - minY);
    const scale = Math.min(1, 320 / Math.max(rawW, rawH));
    const width = Math.max(44, rawW * scale);
    const height = Math.max(44, rawH * scale);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;

    const localStrokes = cleanedStrokes.map((s) => ({
      color: s.color,
      isEraser: s.isEraser,
      width: s.width * scale,
      points: s.points.map((p) => ({
        x: Math.round((p.x - cx) * scale * 10) / 10,
        y: Math.round((p.y - cy) * scale * 10) / 10
      }))
    }));

    return this._spawnSpaceCreature({
      cx,
      cy,
      width,
      height,
      color: cleanedStrokes[0].color || '#60A5FA',
      strokes: localStrokes,
      ownerId,
      ownerName
    });
  }

  addScannedCreature({ imageDataUrl, width = 180, height = 180, ownerId = null, ownerName = '' } = {}) {
    if (!imageDataUrl || typeof imageDataUrl !== 'string' || !imageDataUrl.startsWith('data:image/')) {
      return null;
    }
    if (![width, height].every(n => Number.isFinite(n) && n > 0 && n <= 520)) return null;
    const maxTarget = 220;
    const minTarget = 120;
    const rawMax = Math.max(1, width, height);
    const scale = rawMax > maxTarget ? maxTarget / rawMax : rawMax < minTarget ? minTarget / rawMax : 1;

    return this._spawnSpaceCreature({
      cx: 420 + Math.random() * (WORLD_WIDTH - 840),
      cy: 220 + Math.random() * (WORLD_HEIGHT - 440),
      width: Math.max(44, Math.round(width * scale)),
      height: Math.max(44, Math.round(height * scale)),
      color: '#60A5FA',
      imageDataUrl,
      ownerId,
      ownerName
    });
  }

  addDancer({ gifUrl = null, live = null, imageDataUrl = null, ownerId, ownerName }) {
    return this._spawnSpaceCreature({
      cx: 180 + Math.random() * (WORLD_WIDTH - 360),
      cy: 180 + Math.random() * (WORLD_HEIGHT - 360),
      width: 280, height: 280, color: '#60A5FA', gifUrl, live, imageDataUrl, ownerId, ownerName
    });
  }

  _spawnSpaceCreature({ cx, cy, width, height, color, strokes = null, imageDataUrl = null, gifUrl = null, live = null, ownerId = null, ownerName = '' }) {
    const id = this._genId(gifUrl || live ? 'dancer' : imageDataUrl ? 'scan' : 'pet');
    cx = Math.max(width / 2, Math.min(WORLD_WIDTH - width / 2, cx));
    cy = Math.max(height / 2, Math.min(WORLD_HEIGHT - height / 2, cy));
    const body = Bodies.rectangle(cx, cy, width * 0.84, height * 0.84, {
      isStatic: false,
      chamfer: { radius: Math.min(width, height) * 0.34 },
      restitution: this.bouncy ? 0.82 : 0.45,
      friction: 0.04,
      frictionAir: 0.016,
      density: 0.0016
    });

    const ang = Math.random() * Math.PI * 2;
    const spd = 0.8 + Math.random() * 0.7;
    Body.setVelocity(body, { x: Math.cos(ang) * spd, y: Math.sin(ang) * spd });
    if (gifUrl || live) Body.setInertia(body, Infinity);
    else Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.012);

    const cleanOwner = String(ownerName || '').trim().slice(0, 18);
    const meta = {
      id,
      kind: 'creature',
      isStatic: false,
      color,
      width,
      height,
      radius: Math.max(width, height) * 0.48,
      strokes,
      imageDataUrl,
      gifUrl,
      live,
      ownerName: cleanOwner,
      seed: Math.floor(Math.random() * 10000)
    };

    this._registerBody(id, body, meta);
    this.bodyMeta.get(id).ownerId = ownerId;
    this.creatures.set(id, { nextThrustAt: Date.now() + 3000 + Math.random() * 3000 });
    this.undoStack.push({ id, ownerId });

    return {
      body: this._serializeBody(id, body, meta),
      badge: {
        x: cx,
        y: Math.max(50, cy - height / 2 - 24),
        labelTh: cleanOwner ? `ผลงานของ${cleanOwner}` : 'ปล่อยลงอวกาศแล้ว',
        color
      }
    };
  }

  _stepCreatures() {
    const now = Date.now();
    const isZeroG = this.gravityPreset === 'zero';

    for (const [id, ai] of this.creatures.entries()) {
      const entry = this.bodyMeta.get(id);
      if (!entry) continue;
      const { body } = entry;

      if (isZeroG) {
        const speed = Math.hypot(body.velocity.x, body.velocity.y);
        if (speed < 0.35 || now > ai.nextThrustAt) {
          const tx = 240 + Math.random() * (WORLD_WIDTH - 480);
          const ty = 180 + Math.random() * (WORLD_HEIGHT - 360);
          const ang = Math.atan2(ty - body.position.y, tx - body.position.x) + (Math.random() - 0.5) * 0.8;
          const thrust = 0.75 + Math.random() * 0.65;
          Body.setVelocity(body, {
            x: body.velocity.x * 0.5 + Math.cos(ang) * thrust,
            y: body.velocity.y * 0.5 + Math.sin(ang) * thrust
          });
          const spin = Math.max(-0.016, Math.min(0.016, body.angularVelocity + (Math.random() - 0.5) * 0.008));
          if (!entry.meta.gifUrl && !entry.meta.live) Body.setAngularVelocity(body, spin);
          ai.nextThrustAt = now + 3400 + Math.random() * 3600;
        }
        if (Math.abs(body.angularVelocity) > 0.025) {
          Body.setAngularVelocity(body, body.angularVelocity * 0.94);
        }
      } else if (now > ai.nextThrustAt && Math.abs(body.velocity.y) < 1.0) {
        const dir = Math.random() < 0.5 ? 1 : -1;
        Body.setVelocity(body, { x: dir * (2.2 + Math.random() * 1.8), y: -(5.5 + Math.random() * 3.0) });
        ai.nextThrustAt = now + 2000 + Math.random() * 2000;
      }
    }
  }

  removeBody(id) {
    const entry = this.bodyMeta.get(id);
    if (!entry) return null;
    for (const [socketId, grab] of this.activeGrabs) {
      if (grab.bodyId === id) this.endGrab(socketId);
    }
    World.remove(this.world, entry.body);
    this.bodyMeta.delete(id);
    this.creatures.delete(id);
    this.undoStack = this.undoStack.filter(item => item.id !== id);
    this.callbacks.onRemove?.(entry.meta);
    return { id, x: entry.body.position.x, y: entry.body.position.y, color: entry.meta.color };
  }

  eraseAt(x, y, radius = 26, ownerId = null) {
    const removedBodies = [];
    for (const [id, entry] of this.bodyMeta.entries()) {
      if (ownerId && entry.ownerId !== ownerId) continue;
      const body = entry.body;
      if (
        x < body.bounds.min.x - radius || x > body.bounds.max.x + radius ||
        y < body.bounds.min.y - radius || y > body.bounds.max.y + radius
      ) continue;

      let hit = false;
      if (entry.meta.kind === 'circle') {
        hit = dist({ x, y }, body.position) <= entry.meta.radius + radius;
      } else if (Query.point([body], { x, y }).length > 0) {
        hit = true;
      } else {
        for (const part of body.parts) {
          if (part.vertices.some((v) => dist({ x, y }, v) <= radius + 10)) {
            hit = true;
            break;
          }
        }
      }

      if (hit) removedBodies.push(this.removeBody(id));
    }
    return { removedBodies };
  }

  undo(ownerId = null) {
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      const item = this.undoStack[i];
      if (!ownerId || item.ownerId === ownerId) {
        return { removedBodies: [this.removeBody(item.id)] };
      }
    }
    return null;
  }

  hitAt(x, y) {
    for (const [id, { meta, body }] of this.bodyMeta) {
      if (meta.isStatic) continue;
      const hit = meta.kind === 'circle'
        ? dist({ x, y }, body.position) <= meta.radius + 14
        : Query.point([body], { x, y }).length > 0;
      if (hit) return id;
    }
  }

  bounce(id) {
    const actor = this.creatures.get(id);
    const now = Date.now();
    if (!actor || this.paused || now < actor.nextTapAt) return;
    const { body, meta } = this.bodyMeta.get(id);
    actor.nextTapAt = now + 450;
    actor.nextThrustAt = Math.max(actor.nextThrustAt, now + 800);
    // Near the ceiling, push back into the play area.
    const direction = body.position.y < meta.height / 2 + 55 ? 1 : -1;
    Body.setVelocity(body, { x: body.velocity.x * 0.6, y: direction * 5.5 });
    this.callbacks.onCollision?.({ ...body.position, intensity: 0.9 });
  }

  startGrab(socketId, x, y) {
    this.endGrab(socketId);
    const id = this.hitAt(x, y);
    if (!id) return false;
    const { body } = this.bodyMeta.get(id);
    const constraint = Constraint.create({
      bodyA: body,
      pointA: { x: x - body.position.x, y: y - body.position.y },
      pointB: { x, y },
      stiffness: 0.16,
      damping: 0.1,
      length: 0
    });
    World.add(this.world, constraint);
    this.activeGrabs.set(socketId, { constraint, bodyId: id });
    return true;
  }

  moveGrab(socketId, x, y) {
    const grab = this.activeGrabs.get(socketId);
    if (grab) grab.constraint.pointB = { x, y };
  }

  endGrab(socketId) {
    const grab = this.activeGrabs.get(socketId);
    if (!grab) return;
    World.remove(this.world, grab.constraint);
    this.activeGrabs.delete(socketId);
    return grab.bodyId;
  }

  step(dtMs = 1000 / 60) {
    if (this.paused) return;
    this._stepCreatures();
    Engine.update(this.engine, this.slowMo ? dtMs * 0.35 : dtMs);

    // A fast pointer jump can pull a body through an entire wall in one solver step.
    for (const { body, meta } of this.bodyMeta.values()) {
      if (meta.isStatic) continue;
      const { x, y } = body.position;
      if (x < 0 || x > WORLD_WIDTH || y < 0 || y > WORLD_HEIGHT) {
        const pad = Math.max(meta.width || 0, meta.height || 0, 44) / 2;
        Body.setPosition(body, {
          x: Math.max(pad, Math.min(WORLD_WIDTH - pad, x)),
          y: Math.max(pad, Math.min(WORLD_HEIGHT - pad, y))
        });
        Body.setVelocity(body, { x: 0, y: 0 });
      }
      if (body.speed > 24) Body.setSpeed(body, 24);
      if (body.angularSpeed > 0.12) Body.setAngularSpeed(body, 0.12);
    }
  }

  _serializeBody(id, body, meta) {
    return {
      ...meta,
      x: Math.round(body.position.x * 10) / 10,
      y: Math.round(body.position.y * 10) / 10,
      angle: Math.round(body.angle * 1000) / 1000
    };
  }

  getFullState() {
    const bodies = [];
    for (const [id, { body, meta }] of this.bodyMeta.entries()) {
      bodies.push(this._serializeBody(id, body, meta));
    }
    return {
      time: this.engine.timing.timestamp,
      worldWidth: WORLD_WIDTH,
      worldHeight: WORLD_HEIGHT,
      settings: {
        paused: this.paused,
        slowMo: this.slowMo,
        bouncy: this.bouncy,
        gravityPreset: this.gravityPreset
      },
      bodies
    };
  }

  getTickState() {
    const dynamic = [];
    for (const [id, { body, meta }] of this.bodyMeta.entries()) {
      if (!meta.isStatic) {
        dynamic.push([
          id,
          Math.round(body.position.x * 10) / 10,
          Math.round(body.position.y * 10) / 10,
          Math.round(body.angle * 1000) / 1000
        ]);
      }
    }
    return dynamic;
  }
}

module.exports = { PhysicsWorld, WORLD_WIDTH, WORLD_HEIGHT };
