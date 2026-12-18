// iPad / Mobile Drawing Studio Controller (Touch, Apple Pencil, Paper Scan & Meta AI Dance)
(() => {
  const socket = io();
  const canvas = document.getElementById('physicsCanvas');
  const renderer = new PhysicsRenderer(canvas);
  const sound = new SoundFX();

  // UI elements
  const connDot = document.getElementById('connDot');
  const btnPlayerName = document.getElementById('btnPlayerName');
  const playerNameLabel = document.getElementById('playerNameLabel');
  const playersCountBadge = document.getElementById('playersCountBadge');
  const nameModal = document.getElementById('nameModal');
  const nameInput = document.getElementById('nameInput');
  const btnSaveName = document.getElementById('btnSaveName');
  const btnSkipName = document.getElementById('btnSkipName');
  const levelHint = document.getElementById('levelHint');
  const btnPlayPause = document.getElementById('btnPlayPause');
  const btnUndo = document.getElementById('btnUndo');
  const btnDockUndo = document.getElementById('btnDockUndo');
  const btnClear = document.getElementById('btnClear');
  const btnReset = document.getElementById('btnReset');
  const btnGravity = document.getElementById('btnGravity');
  const btnBouncy = document.getElementById('btnBouncy');
  const btnSlowMo = document.getElementById('btnSlowMo');
  const btnSound = document.getElementById('btnSound');
  const creatureBar = document.getElementById('creatureBar');
  const motionSelect = document.getElementById('motionSelect');
  const btnAnimateMeta = document.getElementById('btnAnimateMeta');
  const btnBringToLife = document.getElementById('btnBringToLife');
  const btnClearDraft = document.getElementById('btnClearDraft');
  const btnScanPaper = document.getElementById('btnScanPaper');
  const paperFileInput = document.getElementById('paperFileInput');
  const scanModal = document.getElementById('scanModal');
  const scanPreviewImg = document.getElementById('scanPreviewImg');
  const scanThreshold = document.getElementById('scanThreshold');
  const scanPaperEdge = document.getElementById('scanPaperEdge');
  const btnCancelScan = document.getElementById('btnCancelScan');
  const btnConfirmScan = document.getElementById('btnConfirmScan');
  const btnAnimateScan = document.getElementById('btnAnimateScan');
  const animateModal = document.getElementById('animateModal');
  const animateLoadingView = document.getElementById('animateLoadingView');
  const animatePreviewView = document.getElementById('animatePreviewView');
  const animateProgressFill = document.getElementById('animateProgressFill');
  const animatePercentText = document.getElementById('animatePercentText');
  const previewDancerImg = document.getElementById('previewDancerImg');
  const btnDiscardDancer = document.getElementById('btnDiscardDancer');
  const btnReleaseToStage = document.getElementById('btnReleaseToStage');

  let pendingDancer = null;

  function showLoadingModal() {
    if (!animateModal) return;
    pendingDancer = null;
    animateLoadingView.style.display = 'block';
    animatePreviewView.style.display = 'none';
    animateProgressFill.style.width = '6%';
    animatePercentText.textContent = 'กำลังเตรียมตัวละคร...';
    animateModal.classList.add('show');
  }

  function showPreviewModal(entry) {
    if (!animateModal) return;
    pendingDancer = entry;
    previewDancerImg.src = entry.gifUrl;
    animateLoadingView.style.display = 'none';
    animatePreviewView.style.display = 'block';
    animateModal.classList.add('show');
    sound.playCreatureBirth();
  }

  function hideAnimateModal() {
    if (animateModal) animateModal.classList.remove('show');
    pendingDancer = null;
  }

  btnDiscardDancer.addEventListener('click', () => {
    if (pendingDancer) socket.emit('character:discard', { id: pendingDancer.id });
    hideAnimateModal();
  });

  btnReleaseToStage.addEventListener('click', () => {
    if (!pendingDancer) return;
    socket.emit('character:release', { id: pendingDancer.id });
    sound.playPop();
    hideAnimateModal();
  });

  // State
  let activeTool = 'creature';
  let activeColor = '#60A5FA';
  let playerName = (localStorage.getItem('sketch_player_name') || '').trim().slice(0, 16);
  let creatureDraftStrokes = [];
  let settings = { paused: false, slowMo: false, bouncy: true, gravityPreset: 'zero' };

  // Pointer drawing state
  let activePointerId = null;
  let currentStrokeId = null;
  let strokePoints = [];
  let lastLiveEmit = 0;
  let lastEraseEmit = 0;

  // Lock mobile zoom & scroll on canvas
  document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('gesturechange', (e) => e.preventDefault(), { passive: false });
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  canvas.addEventListener('touchend', (e) => e.preventDefault(), { passive: false });
  window.addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 180));

  // Nickname modal
  function syncPlayerNameUI() {
    if (playerNameLabel) playerNameLabel.textContent = playerName || 'ใส่ชื่อ';
    socket.emit('client:profile', { role: 'ipad', name: playerName });
  }
  function openNameModal() {
    nameInput.value = playerName;
    nameModal.classList.add('show');
    setTimeout(() => nameInput.focus(), 80);
  }
  function closeNameModal(save) {
    if (save) {
      playerName = nameInput.value.trim().slice(0, 16);
      localStorage.setItem('sketch_player_name', playerName);
      syncPlayerNameUI();
    }
    nameModal.classList.remove('show');
  }

  btnPlayerName.addEventListener('click', openNameModal);
  btnSaveName.addEventListener('click', () => closeNameModal(true));
  btnSkipName.addEventListener('click', () => closeNameModal(false));
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') closeNameModal(true); });
  if (!playerName) openNameModal();
  else playerNameLabel.textContent = playerName;

  function updateSettingsUI(s) {
    settings = { ...settings, ...s };
    btnPlayPause.textContent = settings.paused ? 'เล่น' : 'หยุด';
    btnPlayPause.classList.toggle('active', settings.paused);
    const gravMap = { zero: 'ไร้แรงโน้มถ่วง', moon: 'ดวงจันทร์', earth: 'โลก' };
    btnGravity.textContent = gravMap[settings.gravityPreset] || 'ไร้แรงโน้มถ่วง';
    btnGravity.classList.toggle('active', settings.gravityPreset !== 'zero');
    btnBouncy.classList.toggle('active', settings.bouncy);
    btnSlowMo.classList.toggle('active', settings.slowMo);
  }

  // Socket.io sync
  socket.on('connect', () => {
    connDot.classList.remove('offline');
    socket.emit('client:profile', { role: 'ipad', name: playerName });
  });
  socket.on('disconnect', () => connDot.classList.add('offline'));
  socket.on('clients:count', (stats) => {
    playersCountBadge.textContent = `${Math.max(1, stats.ipads || 1)} คน`;
  });
  socket.on('world:state', (state) => {
    renderer.setFullState(state);
    updateSettingsUI(state.settings);
  });
  socket.on('world:tick', (dynamic) => renderer.applyTick(dynamic));
  socket.on('world:settings', (s) => updateSettingsUI(s));
  socket.on('stroke:live', (p) => renderer.setLiveStroke(`${p.senderId}:${p.strokeId}`, p));
  socket.on('stroke:clear-live', (p) => renderer.clearLiveStroke(`${p.senderId}:${p.strokeId}`));
  socket.on('creature:draft', ({ senderId, strokes, ownerName }) => renderer.setCreatureDraft(senderId, strokes, ownerName || ''));
  socket.on('creature:clear-draft', ({ senderId }) => renderer.clearCreatureDraft(senderId));
  socket.on('body:added', ({ body, badge, isCreature }) => {
    renderer.addBody(body, badge);
    if (isCreature) sound.playCreatureBirth();
    else sound.playPop();
  });
  socket.on('entities:removed', (payload) => {
    renderer.removeEntities(payload);
    sound.playErase();
  });
  socket.on('fx:collision', ({ x, y, intensity }) => {
    renderer.spawnBurst(x, y, '#F59E0B', Math.max(4, Math.floor(intensity * 9)));
    if (intensity > 0.3) sound.playBounce(intensity);
  });
  socket.on('character:rendering', ({ active }) => {
    if (active) {
      showLoadingModal();
      btnAnimateMeta.disabled = true;
    } else {
      btnAnimateMeta.disabled = creatureDraftStrokes.length === 0;
    }
  });
  socket.on('character:progress', ({ percent }) => {
    const pct = Math.max(6, Math.min(99, percent || 0));
    animateProgressFill.style.width = `${pct}%`;
    animatePercentText.textContent = `${pct}%`;
  });
  socket.on('character:preview', (entry) => {
    animateProgressFill.style.width = '100%';
    animatePercentText.textContent = '100%';
    showPreviewModal(entry);
  });
  socket.on('character:error', ({ message }) => {
    hideAnimateModal();
    if (message) alert(message);
  });

  // Pointer & Apple Pencil drawing
  canvas.addEventListener('pointerdown', (e) => {
    if (activePointerId !== null) return;
    sound.unlock();
    activePointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    const pt = renderer.screenToWorld(e.clientX, e.clientY);

    if (activeTool === 'eraser') { socket.emit('tool:erase', pt); return; }
    if (activeTool === 'grab') { socket.emit('grab:start', pt); return; }

    currentStrokeId = `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    strokePoints = [pt];
    renderer.setLiveStroke(`local:${currentStrokeId}`, { strokeId: currentStrokeId, points: strokePoints, color: activeColor, tool: activeTool });
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointerId) return;
    const pt = renderer.screenToWorld(e.clientX, e.clientY);
    const now = performance.now();

    if (activeTool === 'eraser') {
      if (now - lastEraseEmit > 30) { lastEraseEmit = now; socket.emit('tool:erase', pt); }
      return;
    }
    if (activeTool === 'grab') { socket.emit('grab:move', pt); return; }

    if (currentStrokeId) {
      const last = strokePoints[strokePoints.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 4) {
        strokePoints.push(pt);
        renderer.setLiveStroke(`local:${currentStrokeId}`, { strokeId: currentStrokeId, points: strokePoints, color: activeColor, tool: activeTool });
        if (now - lastLiveEmit > 25) {
          lastLiveEmit = now;
          socket.emit('stroke:live', { strokeId: currentStrokeId, points: strokePoints, color: activeColor, tool: activeTool });
        }
      }
    }
  });

  function finishPointer(e) {
    if (e.pointerId !== activePointerId) return;
    activePointerId = null;

    if (activeTool === 'grab') { socket.emit('grab:end'); return; }
    if (!currentStrokeId) return;

    const sid = currentStrokeId;
    const pts = strokePoints.slice();
    currentStrokeId = null;
    strokePoints = [];
    renderer.clearLiveStroke(`local:${sid}`);

    if (activeTool === 'creature') {
      if (pts.length >= 1) {
        creatureDraftStrokes.push({ points: pts, color: activeColor });
        renderer.setCreatureDraft('local', creatureDraftStrokes);
        btnBringToLife.disabled = false;
        btnAnimateMeta.disabled = false;
        socket.emit('stroke:clear-live', { strokeId: sid });
        socket.emit('creature:draft', { strokes: creatureDraftStrokes });
      }
      return;
    }

    socket.emit('stroke:commit', { strokeId: sid, points: pts, color: activeColor, tool: activeTool });
  }
  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);

  function clearCreatureDraft() {
    creatureDraftStrokes = [];
    renderer.clearCreatureDraft('local');
    btnBringToLife.disabled = true;
    btnAnimateMeta.disabled = true;
    socket.emit('creature:clear-draft');
  }

  function renderDraftToPng(strokes) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of strokes) {
      for (const p of s.points || []) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }
    if (!isFinite(minX)) return null;
    const pad = 24;
    const rawW = Math.max(40, maxX - minX);
    const rawH = Math.max(40, maxY - minY);
    const scale = Math.min(1, (420 - pad * 2) / Math.max(rawW, rawH));
    const off = document.createElement('canvas');
    off.width = Math.round(rawW * scale + pad * 2);
    off.height = Math.round(rawH * scale + pad * 2);
    const ctx = off.getContext('2d');
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of strokes) {
      const pts = s.points || [];
      if (pts.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo((pts[0].x - minX) * scale + pad, (pts[0].y - minY) * scale + pad);
      for (let i = 1; i < pts.length; i++) ctx.lineTo((pts[i].x - minX) * scale + pad, (pts[i].y - minY) * scale + pad);
      ctx.strokeStyle = s.color || '#60A5FA';
      ctx.lineWidth = Math.max(7, 10 * scale);
      ctx.stroke();
    }
    return off.toDataURL('image/png');
  }

  // Toolbar
  const allToolButtons = document.querySelectorAll('.tool-btn[data-tool]');
  allToolButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      allToolButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const prevTool = activeTool;
      activeTool = btn.dataset.tool;
      canvas.style.cursor = activeTool === 'grab' ? 'grab' : activeTool === 'eraser' ? 'cell' : 'crosshair';
      const isCreature = activeTool === 'creature';
      creatureBar.classList.toggle('show', isCreature);
      requestAnimationFrame(() => renderer.resize());
      if (isCreature) levelHint.textContent = 'วาดตัวละครแล้วกด "เต้นจริง (Meta AI)"';
      else if (prevTool === 'creature' && creatureDraftStrokes.length > 0) clearCreatureDraft();
    });
  });

  document.querySelectorAll('#colorGroup .color-swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#colorGroup .color-swatch').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeColor = btn.dataset.color;
    });
  });

  btnAnimateMeta.addEventListener('click', () => {
    if (creatureDraftStrokes.length === 0) return;
    sound.unlock();
    const imageDataUrl = renderDraftToPng(creatureDraftStrokes);
    if (!imageDataUrl) return;
    const motion = (motionSelect && motionSelect.value) || 'jesse_dance';
    clearCreatureDraft();
    socket.emit('character:animate', { imageDataUrl, motion, ownerName: playerName });
  });

  btnBringToLife.addEventListener('click', () => {
    if (creatureDraftStrokes.length === 0) return;
    sound.unlock();
    const strokesToSend = creatureDraftStrokes.slice();
    clearCreatureDraft();
    socket.emit('creature:commit', { strokes: strokesToSend, ownerName: playerName });
  });

  btnClearDraft.addEventListener('click', clearCreatureDraft);

  // Paper Scanner
  const paperScanner = new PaperScanner();
  let lastScanResult = null;
  function updateScanPreview() {
    if (!paperScanner.loaded) return;
    const res = paperScanner.process(Number(scanThreshold.value) || 52, !scanPaperEdge || scanPaperEdge.checked);
    if (res) { lastScanResult = res; scanPreviewImg.src = res.dataUrl; }
  }

  btnScanPaper.addEventListener('click', () => {
    sound.unlock();
    paperFileInput.value = '';
    paperFileInput.click();
  });
  paperFileInput.addEventListener('change', async () => {
    const file = paperFileInput.files && paperFileInput.files[0];
    if (!file) return;
    try {
      await paperScanner.loadFile(file);
      scanThreshold.value = '52';
      updateScanPreview();
      scanModal.classList.add('show');
    } catch (_) {
      alert('ไม่สามารถอ่านไฟล์รูปภาพนี้ได้ กรุณาลองใหม่');
    }
  });
  scanThreshold.addEventListener('input', updateScanPreview);
  scanPaperEdge.addEventListener('change', updateScanPreview);
  btnCancelScan.addEventListener('click', () => { scanModal.classList.remove('show'); lastScanResult = null; });
  btnConfirmScan.addEventListener('click', () => {
    if (!lastScanResult) return;
    socket.emit('creature:scan-commit', { imageDataUrl: lastScanResult.dataUrl, width: lastScanResult.width, height: lastScanResult.height, ownerName: playerName });
    scanModal.classList.remove('show');
    lastScanResult = null;
  });
  btnAnimateScan.addEventListener('click', () => {
    if (!lastScanResult) return;
    const motion = (motionSelect && motionSelect.value) || 'jesse_dance';
    socket.emit('character:animate', { imageDataUrl: lastScanResult.dataUrl, motion, ownerName: playerName });
    scanModal.classList.remove('show');
    lastScanResult = null;
  });

  // Top controls
  function handleSmartUndo() {
    if (activeTool === 'creature' && creatureDraftStrokes.length > 0) {
      creatureDraftStrokes.pop();
      renderer.setCreatureDraft('local', creatureDraftStrokes);
      socket.emit('creature:draft', { strokes: creatureDraftStrokes });
      if (creatureDraftStrokes.length === 0) {
        btnBringToLife.disabled = true;
        btnAnimateMeta.disabled = true;
      }
      return;
    }
    socket.emit('world:undo');
  }
  btnUndo.addEventListener('click', handleSmartUndo);
  btnDockUndo.addEventListener('click', handleSmartUndo);
  btnPlayPause.addEventListener('click', () => socket.emit('world:settings', { paused: !settings.paused }));
  btnClear.addEventListener('click', () => socket.emit('world:clear'));
  btnReset.addEventListener('click', () => socket.emit('world:reset'));
  btnGravity.addEventListener('click', () => {
    const order = ['zero', 'moon', 'earth'];
    socket.emit('world:settings', { gravityPreset: order[(order.indexOf(settings.gravityPreset) + 1) % order.length] });
  });
  btnBouncy.addEventListener('click', () => socket.emit('world:settings', { bouncy: !settings.bouncy }));
  btnSlowMo.addEventListener('click', () => socket.emit('world:settings', { slowMo: !settings.slowMo }));
  btnSound.addEventListener('click', () => {
    sound.setMuted(!sound.muted);
    btnSound.style.opacity = sound.muted ? '0.45' : '1';
  });

  function loop() {
    renderer.render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
