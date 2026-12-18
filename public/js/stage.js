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
  const dancerLayer = document.getElementById('dancerLayer');

  // Floating Zero-G physics for Meta AI dancing characters in Space!
  const floatingDancers = []; // { el, x, y, vx, vy, rot, vrot }

  function createDancerCard(entry) {
    const wrap = document.createElement('div');
    wrap.dataset.charId = entry.id;
    wrap.style.cssText = `
      position:absolute;
      left:0;
      top:0;
      will-change:transform;
      display:flex;
      flex-direction:column;
      align-items:center;
    `;
    const img = document.createElement('img');
    img.src = entry.gifUrl;
    img.alt = entry.ownerName || 'Animated Character';
    img.style.cssText = 'width:clamp(190px, 21vw, 300px); height:auto; will-change:transform; filter:drop-shadow(0 8px 20px rgba(0,0,0,0.38));';
    wrap.appendChild(img);

    if (entry.ownerName) {
      const tag = document.createElement('div');
      tag.textContent = entry.ownerName;
      tag.style.cssText = 'margin-top:-36px; position:relative; z-index:2; background:rgba(255,255,255,0.95); color:#18181B; font-weight:600; font-size:13px; padding:3px 12px; border-radius:999px; box-shadow:0 2px 8px rgba(0,0,0,0.22);';
      wrap.appendChild(tag);
    }
    return { wrap, img };
  }

  function addFloatingDancer(entry) {
    if (!dancerLayer) return;
    const { wrap, img } = createDancerCard(entry);
    dancerLayer.appendChild(wrap);
    const rect = dancerLayer.getBoundingClientRect();
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.24 + Math.random() * 0.22; // Calm, dreamy Zero-G float
    floatingDancers.push({
      el: wrap,
      img,
      x: (entry.leftPct / 100) * w,
      y: (entry.topPct / 100) * h,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      rot: (Math.random() - 0.5) * 6,
      vrot: (Math.random() - 0.5) * 0.024
    });
    while (floatingDancers.length > 8) {
      const old = floatingDancers.shift();
      if (old && old.el && old.el.parentNode) old.el.parentNode.removeChild(old.el);
    }
  }

  function renderAllDancers(list) {
    if (!dancerLayer) return;
    dancerLayer.innerHTML = '';
    floatingDancers.length = 0;
    for (const item of list || []) {
      addFloatingDancer(item);
    }
  }

  function stepFloatingDancers() {
    if (!dancerLayer || floatingDancers.length === 0) return;
    const rect = dancerLayer.getBoundingClientRect();
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;
    const padX = Math.min(130, w * 0.14);
    const padY = Math.min(130, h * 0.16);

    for (const d of floatingDancers) {
      d.x += d.vx;
      d.y += d.vy;
      d.rot += d.vrot;

      if (d.x < padX && d.vx < 0) d.vx *= -1;
      if (d.x > w - padX && d.vx > 0) d.vx *= -1;
      if (d.y < padY && d.vy < 0) d.vy *= -1;
      if (d.y > h - padY && d.vy > 0) d.vy *= -1;
      if (d.rot > 7 || d.rot < -7) d.vrot *= -1;

      // Keep wrapper & name tag level and upright; gently tilt only the character image
      d.el.style.transform = `translate(${d.x.toFixed(1)}px, ${d.y.toFixed(1)}px) translate(-50%, -50%)`;
      if (d.img) d.img.style.transform = `rotate(${d.rot.toFixed(2)}deg)`;
    }
  }

  // Unlock audio on first click
  window.addEventListener('pointerdown', () => sound.unlock(), { once: true });

  // Load QR code info
  fetch('/api/info')
    .then((r) => r.json())
    .then((info) => {
      document.getElementById('stageQrImg').src = info.qrDataUrl;
      document.getElementById('stageQrUrl').textContent = info.drawUrl;
    })
    .catch(() => {});

  // Socket events
  socket.on('connect', () => {
    connDot.classList.remove('offline');
    socket.emit('client:role', 'stage');
  });

  socket.on('disconnect', () => {
    connDot.classList.add('offline');
  });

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
    if (levelHint) levelHint.textContent = 'วาดตัวละครแล้วกด "เต้นจริง (Meta AI)" เพื่อดูตัวละครเต้นบนจอใหญ่';
  });

  socket.on('world:tick', (dynamic) => {
    renderer.applyTick(dynamic);
  });

  socket.on('world:settings', () => {
    renderer.theme = 'paper';
  });

  socket.on('stroke:live', (payload) => {
    const key = `${payload.senderId}:${payload.strokeId}`;
    renderer.setLiveStroke(key, payload);
  });

  socket.on('stroke:clear-live', (payload) => {
    const key = `${payload.senderId}:${payload.strokeId}`;
    renderer.clearLiveStroke(key);
  });

  socket.on('creature:draft', ({ senderId, strokes, ownerName }) => {
    renderer.setCreatureDraft(senderId, strokes, ownerName || '');
  });

  socket.on('creature:clear-draft', ({ senderId }) => {
    renderer.clearCreatureDraft(senderId);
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

  socket.on('constraint:added', ({ constraint, badge }) => {
    renderer.addConstraint(constraint, badge);
    sound.playPop();
  });

  socket.on('entities:removed', (payload) => {
    renderer.removeEntities(payload);
    sound.playErase();
  });

  socket.on('fx:collision', ({ x, y, intensity }) => {
    renderer.spawnBurst(x, y, '#F59E0B', Math.max(4, Math.floor(intensity * 9)));
    if (intensity > 0.28) sound.playBounce(intensity);
  });

  socket.on('characters:sync', (list) => {
    renderAllDancers(list);
  });

  socket.on('character:rendering', ({ active, ownerName }) => {
    if (!levelHint) return;
    if (active) {
      levelHint.textContent = ownerName
        ? `กำลังสร้างท่าเต้นให้ผลงานของ ${ownerName}...`
        : 'กำลังสร้างท่าเต้นด้วย AnimatedDrawings...';
    } else {
      levelHint.textContent = 'วาดตัวละครแล้วกด "เต้นจริง" เพื่อดูตัวละครเต้นบนจอใหญ่';
    }
  });

  socket.on('character:animated', (entry) => {
    addFloatingDancer(entry);
    sound.playCreatureBirth();
  });

  // UI Controls
  btnReset.addEventListener('click', () => {
    socket.emit('world:reset');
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
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  });

  // 60fps Render Loop
  function loop() {
    renderer.render();
    stepFloatingDancers();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
