// Unified Live Sketch-to-Space Server (Express + Socket.io + Matter.js + Meta AnimatedDrawings)
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { RenderQueue, renderGif, validPng } = require('./renderQueue');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { PhysicsWorld, WORLD_WIDTH, WORLD_HEIGHT } = require('./physics/world');

const PlayMotion = require('./public/js/playMotion');
const SketchRig = require('./public/js/rig');
const PORT = process.env.PORT || 3000;


// Auto-detect Python inside Conda/Miniconda/Anaconda on ANY Windows/Mac/Linux machine
function resolvePythonExe() {
  if (process.env.ANIMATED_DRAWINGS_PYTHON && fs.existsSync(process.env.ANIMATED_DRAWINGS_PYTHON)) {
    return process.env.ANIMATED_DRAWINGS_PYTHON;
  }
  const home = os.homedir();
  const candidates = [
    path.join(home, 'miniconda3', 'envs', 'animated_drawings', 'python.exe'),
    path.join(home, 'anaconda3', 'envs', 'animated_drawings', 'python.exe'),
    path.join(home, 'Miniconda3', 'envs', 'animated_drawings', 'python.exe'),
    path.join(home, 'Anaconda3', 'envs', 'animated_drawings', 'python.exe'),
    'C:\\ProgramData\\miniconda3\\envs\\animated_drawings\\python.exe',
    'C:\\ProgramData\\anaconda3\\envs\\animated_drawings\\python.exe',
    path.join(home, 'miniconda3', 'envs', 'animated_drawings', 'bin', 'python'),
    path.join(home, 'anaconda3', 'envs', 'animated_drawings', 'bin', 'python')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return 'python';
}

const PYTHON_EXE = resolvePythonExe();

const isLoopback = ip => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);

function lanNetworks(interfaces) {
  const networks = new Map();
  for (const [name, addresses] of Object.entries(interfaces)) {
    for (const { family, internal, address: ip } of addresses || []) {
      if (family !== 'IPv4' || internal || /^(127\.|169\.254\.|0\.)/.test(ip)) continue;
      const virtual = /virtual|vmware|vbox|wsl|docker|hyper-v|cloud|vpn|tailscale|zerotier|radmin|hamachi|wireguard|\b(tun|tap)\d*/i.test(name);
      const wifi = /wi-?fi|wlan/i.test(name);
      const privateIp = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
      // Windows Internet Connection Sharing commonly uses this gateway.
      // Keep other interfaces selectable for custom hotspot subnets.
      const hotspot = ip === '192.168.137.1' && !virtual;
      const rank = hotspot ? 0 : virtual ? 5 : !privateIp ? 4 : wifi ? 1 : /ethernet/i.test(name) ? 2 : 3;
      if (!networks.has(ip) || rank < networks.get(ip).rank) networks.set(ip, { ip, name, rank });
    }
  }
  return [...networks.values()].sort((a,b) => a.rank-b.rank).map(({ ip, name }) => ({ ip, name }));
}

function createStudio({ render: customRender, reconnectMs = 90000, shuffleMs = 8000, previewMs, timeoutMs,
  networkInterfaces = os.networkInterfaces } = {}) {
  const render = customRender || ((...args) => renderGif(PYTHON_EXE, ...args));
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: 5e6,
    allowRequest(req, done) {
      const origin = req.headers.origin;
      done(null, !origin || origin === 'http://' + req.headers.host || origin === 'https://' + req.headers.host);
    }
  });

  app.use('/generated', (req, res) => res.sendStatus(404));
  app.use(express.static(path.join(__dirname, 'public')));
  app.get('/stage', (req, res) => res.sendFile(path.join(__dirname, 'public', 'stage.html')));
  app.get('/draw', (req, res) => res.sendFile(path.join(__dirname, 'public', 'draw.html')));

  // Connected players & screens
  const clientInfo = new Map(); // socketId -> { role, name }
  function getClientStats() {
    let ipads = 0;
    let stages = 0;
    const playerNames = [];
    for (const info of clientInfo.values()) {
      if (info.role === 'ipad') {
        ipads++;
        if (info.name) playerNames.push(info.name);
      } else if (info.role === 'stage') {
        stages++;
      }
    }
    return { ipads, stages, total: clientInfo.size, playerNames };
  }

  app.get('/api/info', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const networks = lanNetworks(networkInterfaces());
    const local = isLoopback(req.socket.remoteAddress);
    const requested = local ? req.query.ip : req.socket.localAddress?.replace(/^::ffff:/, '');
    const ip = (networks.find(n => n.ip === requested) || networks[0])?.ip;
    const port = server.address().port;
    const info = { port, clients: getClientStats(), networks: local ? networks : undefined };
    if (!ip) return res.json({ ...info, ip: null, drawUrl: null, stageUrl: null, qrDataUrl: null });
    const drawUrl = `http://${ip}:${port}/draw`;
    const stageUrl = `http://${ip}:${port}/stage`;
    try {
      const qrDataUrl = await QRCode.toDataURL(drawUrl, {
        width: 280,
        margin: 2,
        color: { dark: '#18181B', light: '#FFFFFF' }
      });
      res.json({ ...info, ip, drawUrl, stageUrl, qrDataUrl });
    } catch (_) {
      res.status(500).json({ error: 'Failed to generate QR code' });
    }
  });

  // All state belongs to one server instance, including the transient preview store.
  const sessions = new Map();
  const queue = new RenderQueue({
    render, previewMs, timeoutMs,
    notify: (owner, state, job = queue.jobs.get(owner)) => {
      if (!job?.targetId) return io.to(owner).emit('character:state', state);
      const id = job.targetId;
      if (state.status !== 'preview') {
        io.to(owner).emit('gif:progress', { ...state, id, motion: job.payload.motion });
        return;
      }
      // Replace only the artwork. Keep position, ownership, and Undo history.
      const { gifUrl, source } = queue.release(owner, state.id);
      const entry = physics.bodyMeta.get(id);
      if (!entry?.gifSource || entry.ownerId !== owner) {
        queue.images.delete(gifUrl);
      } else {
        queue.images.delete(entry.meta.gifUrl);
        entry.gifSource = source;
        Object.assign(entry.meta, { gifUrl, gifMotion: source.motion });
        io.emit('character:motion', { id, motion: source.motion, gifUrl });
      }
      io.to(owner).emit('gif:progress', { status: 'idle', id });
    },
    summary: stats => io.to('stages').emit('queue:summary', stats)
  });

  app.get('/renders/:filename', (req, res) => {
    const bytes = queue.images.get(req.path);
    if (!bytes) return res.sendStatus(404);
    res.set('Cache-Control', 'private, no-store').type('gif').send(bytes);
  });

  let lastCollisionEmit = 0;
  const physics = new PhysicsWorld({
    onRemove: meta => {
      if (!meta.gifUrl) return;
      queue.images.delete(meta.gifUrl);
      for (const job of queue.jobs.values()) {
        if (job.targetId === meta.id) queue.cancel(job.owner);
      }
    },
    onCollision: evt => {
      const now = Date.now();
      if (now - lastCollisionEmit < 40) return;
      lastCollisionEmit = now;
      io.emit('fx:collision', evt);
    }
  });

  function announce(result) {
    io.emit('body:added', { ...result, isCreature: true });
  }

  function publishDancer(options, gifSource) {
    const dancers = [...physics.bodyMeta.values()].filter(({ meta }) => meta.gifUrl || meta.live);
    if (dancers.length >= 8) {
      const removed = physics.removeBody(dancers[0].meta.id);
      io.emit('entities:removed', { removedBodies: [removed] });
    }
    const result = physics.addDancer(options);
    if (gifSource) {
      // Original drawing and joints stay private, outside serialized metadata.
      const entry = physics.bodyMeta.get(result.body.id);
      entry.gifSource = gifSource;
      result.body.gifMotion = entry.meta.gifMotion = gifSource.motion;
      result.body.gifKind = entry.meta.gifKind = gifSource.kind;
    }
    announce(result);
    return result.body.id;
  }

  function setLiveMotion(entry, choice) {
    const { id, live } = entry.meta;
    const shuffle = choice === 'shuffle';
    if (!shuffle && !live.shuffle && live.motion === choice) return;
    let motion = choice;
    if (shuffle) {
      const alternatives = SketchRig.motions.filter(m => m !== live.motion);
      motion = alternatives[Math.floor(Math.random() * alternatives.length)];
    }
    const changedAt = physics.engine.timing.timestamp / 1000;
    const change = { motion, previous: live.motion, changedAt, shuffle };
    Object.assign(live, change);
    io.emit('character:motion', { id, ...change });
  }

  function canManage(socket) {
    return clientInfo.get(socket.id)?.role === 'stage' &&
      isLoopback(socket.handshake.address);
  }

  function validPoint(p) {
    return Number.isFinite(p?.x) && Number.isFinite(p?.y) &&
      p.x >= 0 && p.x <= WORLD_WIDTH && p.y >= 0 && p.y <= WORLD_HEIGHT;
  }

  io.on('connection', socket => {
    const token = socket.handshake.auth?.session;
    const owner = 'player:' + (typeof token === 'string' && /^[a-f0-9]{32}$/.test(token) ? token : socket.id);
    const session = sessions.get(owner) || { connections: 0 };
    clearTimeout(session.expiry);
    session.connections++;
    sessions.set(owner, session);
    socket.join(owner);
    const info = { role: 'other', name: '' };
    clientInfo.set(socket.id, info);
    socket.emit('world:state', physics.getFullState());
    function sendStatus() {
      const job = queue.jobs.get(owner);
      if (job?.targetId) {
        socket.emit('gif:progress', { ...queue.status(owner), id: job.targetId, motion: job.payload.motion });
      } else {
        socket.emit('character:state', { ...queue.status(owner), lastReleased: session.lastReleased, bodyId: session.bodyId });
      }
    }
    sendStatus();
    io.emit('clients:count', getClientStats());

    function setRole(role) {
      info.role = role === 'ipad' || role === 'stage' ? role : 'other';
      if (info.role === 'stage') {
        socket.join('stages');
        socket.emit('queue:summary', { active: !!queue.active, waiting: queue.waiting.length });
      } else socket.leave('stages');
      socket.emit('world:permissions', { manage: canManage(socket), live: true });
      io.emit('clients:count', getClientStats());
    }
    socket.on('client:role', setRole);
    socket.on('client:profile', profile => {
      if (typeof profile?.name === 'string') info.name = profile.name.trim().slice(0, 16);
      setRole(profile?.role);
    });

    function commit(payload, ack, scan) {
      const reply = ok => { if (typeof ack === 'function') ack({ ok }); };
      if (!payload) return reply(false);
      const { requestId, imageDataUrl, width, height, strokes } = payload;
      if (requestId && session.lastCommit === requestId) return reply(true);
      const identity = { ownerId: owner, ownerName: info.name };
      const result = scan
        ? validPng(imageDataUrl) && physics.addScannedCreature({ ...identity, imageDataUrl, width, height })
        : physics.addCreature({ ...identity, strokes });
      if (!result) return reply(false);
      if (typeof requestId === 'string') session.lastCommit = requestId.slice(0, 64);
      announce(result);
      reply(true);
    }
    socket.on('creature:commit', (payload, ack) => commit(payload, ack, false));
    socket.on('creature:scan-commit', (payload, ack) => commit(payload, ack, true));

    // Preview is entirely local. Upload only after an explicit release.
    socket.on('character:live', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const { imageDataUrl, motion, joints, requestId, kind = 'human' } = payload || {};
      if (typeof requestId !== 'string' || !/^[0-9a-f]{32}$/.test(requestId)) return ack({ ok: false });
      if (session.liveReceipt?.requestId === requestId) return ack(session.liveReceipt);
      if (!PlayMotion.valid(kind) || !validPng(imageDataUrl) || !SketchRig.motions.includes(motion) || SketchRig.issue(joints)) {
        return ack({ ok: false });
      }
      const id = publishDancer({ imageDataUrl, live: { motion, joints, kind }, ownerId: owner, ownerName: info.name });
      session.liveReceipt = { ok: true, id, requestId };
      ack(session.liveReceipt);
    });

    socket.on('character:motion', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const { id, motion } = payload || {};
      const entry = physics.bodyMeta.get(id);
      if (!entry || entry.ownerId !== owner ||
          !(SketchRig.motions.includes(motion) || (entry.meta.live && motion === 'shuffle'))) {
        return ack({ ok: false });
      }
      if (entry.gifSource) {
        if (entry.meta.gifMotion === motion) return ack({ ok: true });
        if (queue.jobs.has(owner) || queue.jobs.size >= 24) return ack({ ok: false, busy: true });
        queue.enqueue(owner, { ...entry.gifSource, motion }, id);
        return ack({ ok: true });
      }
      if (!entry.meta.live) return ack({ ok: false });
      setLiveMotion(entry, motion);
      ack({ ok: true });
    });

    socket.on('character:animate', payload => {
      if ((!payload?.kind || payload.kind === 'human') && !fs.existsSync(path.join(__dirname, 'AnimatedDrawings')) && !customRender) {
        return socket.emit('character:state', { status: 'error', message: 'กรุณารัน setup.ps1 บนเครื่องที่เปิดจอใหญ่' });
      }
      if (queue.jobs.get(owner)?.targetId) {
        return socket.emit('character:state', { status: 'error', message: 'รอเปลี่ยนท่า GIF บนจอให้เสร็จก่อน' });
      }
      queue.enqueue(owner, payload);
    });
    socket.on('character:release', data => {
      if (queue.jobs.get(owner)?.targetId) return sendStatus();
      const result = queue.release(owner, data?.id);
      if (!result) return sendStatus();
      session.bodyId = publishDancer({ gifUrl: result.gifUrl, ownerId: owner, ownerName: info.name }, result.source);
      session.lastReleased = data.id;
      io.to(owner).emit('character:state', { status: 'released', id: data.id, bodyId: session.bodyId });
    });
    socket.on('character:discard', data => {
      const current = queue.status(owner);
      if (current.id && current.id === data?.id) queue.cancel(owner);
      else socket.emit('character:state', current);
    });

    socket.on('tool:erase', point => {
      if (!validPoint(point)) return;
      const result = physics.eraseAt(point.x, point.y, 15, owner);
      if (result.removedBodies.length) io.emit('entities:removed', result);
    });
    socket.on('grab:start', p => { if (validPoint(p)) physics.startGrab(socket.id, p.x, p.y); });
    socket.on('grab:move', p => { if (validPoint(p)) physics.moveGrab(socket.id, p.x, p.y); });
    socket.on('grab:end', data => {
      const id = physics.endGrab(socket.id);
      if (data?.tap === true) physics.bounce(id);
    });
    socket.on('character:tap', p => {
      if (validPoint(p)) physics.bounce(physics.hitAt(p.x, p.y));
    });
    socket.on('world:undo', () => {
      const result = physics.undo(owner);
      if (result) io.emit('entities:removed', result);
    });

    // Reset only the published scene. Private previews, drawings and queued work survive.
    const reset = () => {
      if (canManage(socket)) io.emit('world:state', physics.reset());
    };
    socket.on('world:clear', reset);
    socket.on('world:reset', reset);
    socket.on('world:settings', patch => {
      if (!canManage(socket) || !patch) return;
      if (typeof patch.paused === 'boolean') physics.setPaused(patch.paused);
      if (typeof patch.slowMo === 'boolean') physics.setSlowMo(patch.slowMo);
      if (typeof patch.bouncy === 'boolean') physics.setBouncy(patch.bouncy);
      if (['zero', 'earth', 'moon'].includes(patch.gravityPreset)) physics.setGravity(patch.gravityPreset);
      io.emit('world:settings', physics.getFullState().settings);
    });

    socket.on('disconnect', () => {
      physics.endGrab(socket.id);
      clientInfo.delete(socket.id);
      io.emit('clients:count', getClientStats());
      if (--session.connections === 0) {
        session.expiry = setTimeout(() => {
          queue.cancel(owner);
          sessions.delete(owner);
        }, reconnectMs);
        session.expiry.unref();
      }
    });
  });

  const tick = setInterval(() => {
    if (!clientInfo.size || physics.paused || !physics.bodyMeta.size) return;
    physics.step(1000 / 60);
    const now = physics.engine.timing.timestamp;
    for (const entry of physics.bodyMeta.values()) {
      const live = entry.meta.live;
      if (live?.shuffle && now - live.changedAt * 1000 >= shuffleMs) setLiveMotion(entry, 'shuffle');
    }
    io.volatile.emit('world:tick', physics.getTickState(), physics.engine.timing.timestamp);
  }, 1000 / 60);

  server.on('close', () => {
    clearInterval(tick);
    for (const session of sessions.values()) clearTimeout(session.expiry);
    for (const owner of queue.jobs.keys()) queue.cancel(owner);
  });
  return { server, io, physics, queue };
}

module.exports = { createStudio };

if (require.main === module) {
  const { server } = createStudio();
  server.listen(PORT, '0.0.0.0', () => {
    const ip = lanNetworks(os.networkInterfaces())[0]?.ip;
    const port = server.address().port;
    console.log('\n======================================================');
    console.log('   Space Sketch Studio (Unified Open House Server)');
    console.log('======================================================');
    console.log(`   Home  : http://localhost:${PORT}`);
    console.log(`   Stage : http://localhost:${PORT}/stage`);
    console.log(ip ? `   Draw  : http://${ip}:${port}/draw` : '   Connect to Wi-Fi or enable a hotspot to share the drawing page.');
    console.log('======================================================\n');
  });
}
