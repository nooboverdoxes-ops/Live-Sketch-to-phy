// Stage / Projector Display Controller
(() => {
  const socket = io();
  const canvas = document.getElementById('physicsCanvas');
  const renderer = new PhysicsRenderer(canvas);
  const sound = new SoundFX();

  const connDot = document.getElementById('connDot');
  const levelTitle = document.getElementById('levelTitle');
  const levelHint = document.getElementById('levelHint');
  const ipadBadge = document.getElementById('ipadBadge');
  const btnReset = document.getElementById('btnReset');
  const btnSound = document.getElementById('btnSound');
  const btnToggleQR = document.getElementById('btnToggleQR');
  const btnFullscreen = document.getElementById('btnFullscreen');
  const stageQrCard = document.getElementById('stageQrCard');
  // Unlock audio on first click
  window.addEventListener('pointerdown', () => sound.unlock(), { once: true });

  canvas.addEventListener('click', e => {
    const point = renderer.screenToWorld(e.clientX, e.clientY);
    if (socket.connected && renderer.contains(point)) socket.emit('character:tap', point);
  });

  // Socket events
  socket.on('connect', () => {
    connDot.classList.remove('offline');
    socket.emit('client:role', 'stage');
  });

  function showOffline() {
    connDot.classList.add('offline');
    ipadBadge.textContent = 'รอเชื่อมต่อ';
    btnReset.hidden = true;
  }
  socket.on('disconnect', showOffline);
  socket.on('connect_error', showOffline);

  socket.on('clients:count', (stats) => {
    if (stats.playerNames && stats.playerNames.length > 0) {
      const names = stats.playerNames.slice(0, 4).join(', ');
      const extra = stats.playerNames.length > 4 ? ` +${stats.playerNames.length - 4}` : '';
      ipadBadge.textContent = `ผู้วาด ${stats.ipads} คน · ${names}${extra}`;
    } else {
      ipadBadge.textContent = `ผู้วาด ${stats.ipads} คน`;
    }
  });

  socket.on('world:state', (state) => {
    renderer.setFullState(state);
    if (levelTitle) levelTitle.textContent = 'Space Sketch Studio';
  });

  socket.on('world:tick', (dynamic, time) => {
    renderer.applyTick(dynamic, time);
  });

  socket.on('character:motion', data => renderer.changeMotion(data));

  socket.on('world:permissions', ({ manage }) => {
    btnReset.hidden = !manage;
  });

  socket.on('body:added', ({ body, badge, isCreature }) => {
    renderer.addBody(body, badge);
    if (isCreature) {
      sound.playCreatureBirth();
      renderer.spawnBurst(body.x, body.y, '#F59E0B', 18);
    } else {
      sound.playPop();
    }
  });

  socket.on('entities:removed', (payload) => {
    renderer.removeEntities(payload);
    sound.playErase();
  });

  socket.on('fx:collision', ({ x, y, intensity }) => {
    renderer.spawnBurst(x, y, '#F59E0B', Math.max(4, Math.floor(intensity * 9)));
    if (intensity > 0.28) sound.playBounce(intensity);
  });

  socket.on('queue:summary', ({ active, waiting }) => {
    levelHint.textContent = active
      ? 'กำลังสร้างอนิเมชัน' + (waiting ? ' · รออีก ' + waiting + ' คิว' : '…')
      : 'วาดรูป เลือกท่า แล้วกด "ปล่อยขึ้นจอ"';
  });

  // UI Controls
  btnReset.addEventListener('click', () => {
    if (socket.connected && confirm('ลบผลงานทั้งหมดบนจอใหญ่หรือไม่? ภาพร่างและคิวที่รออยู่จะยังอยู่')) socket.emit('world:reset');
  });

  btnSound.addEventListener('click', () => {
    sound.setMuted(!sound.muted);
    btnSound.style.opacity = sound.muted ? '0.45' : '1';
  });

  btnToggleQR.addEventListener('click', () => {
    const hidden = stageQrCard.classList.toggle('hidden');
    btnToggleQR.classList.toggle('active', !hidden);
  });

  btnFullscreen.addEventListener('click', () => {
    const docEl = document.documentElement;
    const isFull = document.fullscreenElement || document.webkitFullscreenElement;
    if (!isFull) {
      const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
      if (req) Promise.resolve(req.call(docEl)).catch(() => {});
    } else {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) Promise.resolve(exit.call(document)).catch(() => {});
    }
  });

  // 60fps Render Loop
  function loop() {
    renderer.render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
