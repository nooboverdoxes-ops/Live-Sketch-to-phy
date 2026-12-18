// Unified Live Sketch-to-Space Server (Express + Socket.io + Matter.js + Meta AnimatedDrawings)
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const { spawn } = require('child_process');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { PhysicsWorld } = require('./physics/world');

const PORT = process.env.PORT || 3000;
const GENERATED_DIR = path.join(__dirname, 'public', 'generated');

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

fs.mkdirSync(GENERATED_DIR, { recursive: true });

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  maxHttpBufferSize: 5e6
});

// Detect best LAN IPv4 address (skip VPN/cloud virtual adapters)
function getLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, addrs] of Object.entries(nets)) {
    for (const addr of addrs || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        const lower = name.toLowerCase();
        const isVirtual =
          /virtual|vmware|vbox|wsl|docker|hyper-v|cloud|vpn|tailscale|zerotier|radmin|hamachi|wireguard|tun|tap/.test(lower);
        const isWifi = /wi-fi|wifi|wlan/.test(lower);
        const isEthernet = /ethernet|lan/.test(lower);
        const isPrivate192 = addr.address.startsWith('192.168.');
        candidates.push({ address: addr.address, isVirtual, isWifi, isEthernet, isPrivate192 });
      }
    }
  }
  const best =
    candidates.find((c) => !c.isVirtual && c.isWifi && c.isPrivate192) ||
    candidates.find((c) => !c.isVirtual && c.isEthernet && c.isPrivate192) ||
    candidates.find((c) => !c.isVirtual && c.isPrivate192) ||
    candidates.find((c) => !c.isVirtual && (c.isWifi || c.isEthernet)) ||
    candidates.find((c) => !c.isVirtual) ||
    candidates[0];
  return best ? best.address : 'localhost';
}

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
  const ip = getLanIp();
  const drawUrl = `http://${ip}:${PORT}/draw`;
  const stageUrl = `http://${ip}:${PORT}/stage`;
  try {
    const qrDataUrl = await QRCode.toDataURL(drawUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#18181B', light: '#FFFFFF' }
    });
    res.json({ ip, port: PORT, drawUrl, stageUrl, qrDataUrl, clients: getClientStats() });
  } catch (_) {
    res.status(500).json({ error: 'Failed to generate QR code' });
  }
});

// Authoritative Physics + Meta AnimatedDrawings Characters
let animatedCharacters = [];
const pendingCharacters = new Map(); // charId -> preview entry waiting for kid to tap "Release to Stage"
let isAnimatingNow = false;
let lastCollisionEmit = 0;

function clearGeneratedGifs() {
  animatedCharacters = [];
  pendingCharacters.clear();
  try {
    for (const f of fs.readdirSync(GENERATED_DIR)) {
      if (f.endsWith('.gif') || f.endsWith('.png')) {
        fs.unlinkSync(path.join(GENERATED_DIR, f));
      }
    }
  } catch (_) {}
}

const physics = new PhysicsWorld({
  onCollision: (evt) => {
    const now = Date.now();
    if (now - lastCollisionEmit < 40) return;
    lastCollisionEmit = now;
    io.emit('fx:collision', evt);
  }
});

io.on('connection', (socket) => {
  clientInfo.set(socket.id, { role: 'other', name: '' });
  socket.emit('world:state', physics.getFullState());
  socket.emit('characters:sync', animatedCharacters);
  io.emit('clients:count', getClientStats());

  socket.on('client:role', (role) => {
    const prev = clientInfo.get(socket.id) || { role: 'other', name: '' };
    prev.role = role === 'ipad' || role === 'stage' ? role : 'other';
    clientInfo.set(socket.id, prev);
    io.emit('clients:count', getClientStats());
  });

  socket.on('client:profile', ({ role, name } = {}) => {
    const prev = clientInfo.get(socket.id) || { role: 'ipad', name: '' };
    if (role === 'ipad' || role === 'stage') prev.role = role;
    if (typeof name === 'string') prev.name = name.trim().slice(0, 18);
    clientInfo.set(socket.id, prev);
    io.emit('clients:count', getClientStats());
  });

  // Live stroke preview
  socket.on('stroke:live', (payload) => socket.broadcast.emit('stroke:live', { ...payload, senderId: socket.id }));
  socket.on('stroke:clear-live', (payload) => socket.broadcast.emit('stroke:clear-live', { ...payload, senderId: socket.id }));

  socket.on('stroke:commit', (payload) => {
    socket.broadcast.emit('stroke:clear-live', { strokeId: payload.strokeId, senderId: socket.id });
    const info = clientInfo.get(socket.id) || {};
    const result = physics.addStroke(payload.points, {
      tool: payload.tool,
      color: payload.color,
      ownerId: socket.id,
      ownerName: info.name || ''
    });
    if (result) io.emit('body:added', result);
  });

  // Multi-stroke draft & instant Zero-G float
  socket.on('creature:draft', (payload) => {
    const info = clientInfo.get(socket.id) || {};
    socket.broadcast.emit('creature:draft', {
      strokes: payload.strokes || [],
      ownerName: info.name || '',
      senderId: socket.id
    });
  });

  socket.on('creature:clear-draft', () => {
    socket.broadcast.emit('creature:clear-draft', { senderId: socket.id });
  });

  socket.on('creature:commit', (payload) => {
    io.emit('creature:clear-draft', { senderId: socket.id });
    const info = clientInfo.get(socket.id) || {};
    const result = physics.addCreature({
      strokes: payload.strokes,
      ownerId: socket.id,
      ownerName: (payload && payload.ownerName) || info.name || ''
    });
    if (result) io.emit('body:added', { ...result, isCreature: true });
  });

  socket.on('creature:scan-commit', (payload) => {
    const info = clientInfo.get(socket.id) || {};
    const result = physics.addScannedCreature({
      imageDataUrl: payload && payload.imageDataUrl,
      width: payload && payload.width,
      height: payload && payload.height,
      ownerId: socket.id,
      ownerName: (payload && payload.ownerName) || info.name || ''
    });
    if (result) io.emit('body:added', { ...result, isCreature: true });
  });

  // Meta AnimatedDrawings (Docker-free Python bridge)
  socket.on('character:animate', (payload) => {
    const imageDataUrl = payload && payload.imageDataUrl;
    if (!imageDataUrl || typeof imageDataUrl !== 'string') return;
    if (isAnimatingNow) {
      socket.emit('character:error', { message: 'ระบบกำลังสร้างท่าเต้นให้อีกคนอยู่ รอสักครู่นะครับ' });
      return;
    }

    const match = imageDataUrl.match(/^data:image\/[a-zA-Z+]+;base64,(.+)$/);
    if (!match) return;

    const info = clientInfo.get(socket.id) || {};
    const ownerName = ((payload && payload.ownerName) || info.name || '').trim().slice(0, 18);
    const motion = (payload && payload.motion) || 'jesse_dance';
    const charId = `ad_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const inPath = path.join(GENERATED_DIR, `${charId}_in.png`);
    const outPath = path.join(GENERATED_DIR, `${charId}.gif`);

    const repoDir = path.join(__dirname, 'AnimatedDrawings');
    if (!fs.existsSync(repoDir)) {
      socket.emit('character:error', { message: 'เครื่องนี้ยังไม่ได้ติดตั้ง AnimatedDrawings กรุณารัน .\\setup.ps1 ก่อนครับ' });
      return;
    }

    fs.writeFileSync(inPath, Buffer.from(match[1], 'base64'));
    isAnimatingNow = true;
    socket.emit('character:rendering', { active: true, ownerName });

    const proc = spawn(
      PYTHON_EXE,
      [path.join(__dirname, 'animate_bridge.py'), '--input', inPath, '--output', outPath, '--motion', motion],
      { cwd: __dirname }
    );

    proc.on('error', (err) => {
      isAnimatingNow = false;
      try { fs.unlinkSync(inPath); } catch (_) {}
      socket.emit('character:rendering', { active: false, ownerName });
      console.error('[AnimatedDrawings] Spawn error:', err.message);
      socket.emit('character:error', { message: 'ไม่พบ Python สำหรับ AnimatedDrawings กรุณารัน .\\setup.ps1 บนเครื่องนี้ก่อนครับ' });
    });

    let stderrBuf = '';
    let lastPct = -1;
    proc.stderr.on('data', (d) => {
      const chunk = d.toString();
      stderrBuf += chunk;
      const pctMatch = chunk.match(/(\d{1,3})%\|/);
      if (pctMatch) {
        const pct = Math.min(99, parseInt(pctMatch[1], 10));
        if (pct !== lastPct) {
          lastPct = pct;
          socket.emit('character:progress', { percent: pct });
        }
      }
    });

    proc.on('close', (code) => {
      isAnimatingNow = false;
      try { fs.unlinkSync(inPath); } catch (_) {}
      socket.emit('character:rendering', { active: false, ownerName });

      if (code === 0 && fs.existsSync(outPath)) {
        const entry = {
          id: charId,
          gifUrl: `/generated/${charId}.gif`,
          ownerName,
          motion
        };
        pendingCharacters.set(charId, entry);
        // Send preview to the drawing user first — Stage receives it when they tap "Release"!
        socket.emit('character:preview', entry);
      } else {
        console.error('[AnimatedDrawings] Failed:', stderrBuf.slice(-400));
        socket.emit('character:error', { message: 'ไม่สามารถสร้างท่าเต้นได้ ลองวาดให้มีหัว แขน ขา ชัดเจนขึ้นนะครับ' });
      }
    });
  });

  // Kid taps "ปล่อยขึ้นจอใหญ่" -> Release previewed character onto the Big Screen Stage!
  socket.on('character:release', ({ id } = {}) => {
    const entry = pendingCharacters.get(id);
    if (!entry) return;
    pendingCharacters.delete(id);

    const slot = animatedCharacters.length % 6;
    const staged = {
      ...entry,
      leftPct: 16 + (slot % 3) * 32 + Math.round((Math.random() - 0.5) * 8),
      topPct: 26 + Math.floor(slot / 3) * 38 + Math.round((Math.random() - 0.5) * 6)
    };
    animatedCharacters.push(staged);
    if (animatedCharacters.length > 8) animatedCharacters.shift();
    io.emit('character:animated', staged);
  });

  socket.on('character:discard', ({ id } = {}) => {
    const entry = pendingCharacters.get(id);
    if (!entry) return;
    pendingCharacters.delete(id);
    try {
      fs.unlinkSync(path.join(GENERATED_DIR, `${id}.gif`));
    } catch (_) {}
  });

  // Erase, Grab, Undo, Reset, Settings
  socket.on('tool:erase', ({ x, y }) => {
    const result = physics.eraseAt(x, y);
    if (result.removedBodies.length > 0) io.emit('entities:removed', result);
  });
  socket.on('grab:start', ({ x, y }) => physics.startGrab(socket.id, x, y));
  socket.on('grab:move', ({ x, y }) => physics.moveGrab(socket.id, x, y));
  socket.on('grab:end', () => physics.endGrab(socket.id));

  socket.on('world:undo', () => {
    const result = physics.undo(socket.id);
    if (result) io.emit('entities:removed', result);
  });

  socket.on('world:clear', () => {
    clearGeneratedGifs();
    io.emit('world:state', physics.reset());
    io.emit('characters:sync', animatedCharacters);
  });

  socket.on('world:reset', () => {
    clearGeneratedGifs();
    io.emit('world:state', physics.reset());
    io.emit('characters:sync', animatedCharacters);
  });

  socket.on('world:settings', (patch = {}) => {
    if (typeof patch.paused === 'boolean') physics.setPaused(patch.paused);
    if (typeof patch.slowMo === 'boolean') physics.setSlowMo(patch.slowMo);
    if (typeof patch.bouncy === 'boolean') physics.setBouncy(patch.bouncy);
    if (typeof patch.gravityPreset === 'string') physics.setGravity(patch.gravityPreset);
    io.emit('world:settings', {
      paused: physics.paused,
      slowMo: physics.slowMo,
      bouncy: physics.bouncy,
      gravityPreset: physics.gravityPreset
    });
  });

  socket.on('disconnect', () => {
    physics.endGrab(socket.id);
    socket.broadcast.emit('creature:clear-draft', { senderId: socket.id });
    clientInfo.delete(socket.id);
    io.emit('clients:count', getClientStats());
  });
});

// 60Hz Physics Tick Loop
const TICK_MS = 1000 / 60;
setInterval(() => {
  if (clientInfo.size === 0 || physics.paused) return;
  physics.step(TICK_MS);
  io.emit('world:tick', physics.getTickState());
}, TICK_MS);

server.listen(PORT, '0.0.0.0', () => {
  const ip = getLanIp();
  console.log('\n======================================================');
  console.log('   Space Sketch Studio (Unified Open House Server)');
  console.log('======================================================');
  console.log(`   Home  : http://localhost:${PORT}`);
  console.log(`   Stage : http://localhost:${PORT}/stage`);
  console.log(`   Draw  : http://${ip}:${PORT}/draw`);
  console.log('======================================================\n');
});
