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
  const btnDockUndo = document.getElementById('btnDockUndo');
  const btnClear = document.getElementById('btnClear');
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
  const rigModal = document.getElementById('rigModal');
  const rigCanvas = document.getElementById('rigCanvas');
  const btnCancelRig = document.getElementById('btnCancelRig');
  const btnConfirmRig = document.getElementById('btnConfirmRig');

  // ==================== INTERACTIVE 7-DOT SKELETON RIGGER ====================
  const RIG_DEFS = [
    { key: 'head', label: 'คอ', color: '#FCD34D', x: 0.5, y: 0.34 },
    { key: 'torso', label: 'อก', color: '#60A5FA', x: 0.5, y: 0.46 },
    { key: 'hip', label: 'เอว', color: '#34D399', x: 0.5, y: 0.64 },
    { key: 'r_hand', label: 'มือ', color: '#FB7185', x: 0.18, y: 0.48 },
    { key: 'l_hand', label: 'มือ', color: '#FB7185', x: 0.82, y: 0.48 },
    { key: 'r_foot', label: 'เท้า', color: '#C084FC', x: 0.36, y: 0.88 },
    { key: 'l_foot', label: 'เท้า', color: '#C084FC', x: 0.64, y: 0.88 }
  ];
  const RIG_BONES = [
    ['head', 'torso'],
    ['torso', 'hip'],
    ['torso', 'r_hand'],
    ['torso', 'l_hand'],
    ['hip', 'r_foot'],
    ['hip', 'l_foot']
  ];

  let rigState = null; // { imageDataUrl, motion, img, drawRect, joints: { key: [nx, ny] }, draggingKey }

  function drawRigCanvas() {
    if (!rigCanvas || !rigState) return;
    const ctx = rigCanvas.getContext('2d');
    const W = rigCanvas.width;
    const H = rigCanvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0E1525';
    ctx.fillRect(0, 0, W, H);

    const { img, drawRect, joints } = rigState;
    if (img && img.complete) {
      ctx.drawImage(img, drawRect.x, drawRect.y, drawRect.w, drawRect.h);
    }

    const toCanvas = (key) => {
      const [nx, ny] = joints[key];
      return { x: drawRect.x + nx * drawRect.w, y: drawRect.y + ny * drawRect.h };
    };

    // Draw high-contrast skeleton bones (dark outline + white core -> readable on ANY color!)
    ctx.lineCap = 'round';
    for (const [aKey, bKey] of RIG_BONES) {
      const a = toCanvas(aKey);
      const b = toCanvas(bKey);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = 'rgba(24, 24, 27, 0.85)';
      ctx.lineWidth = 5.5;
      ctx.stroke();

      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Draw draggable joint handles + dark contrast label pills (sleek pinpoint size for tiny/chibi bodies!)
    for (const def of RIG_DEFS) {
      const p = toCanvas(def.key);
      const isDragging = rigState.draggingKey === def.key;

      ctx.beginPath();
      ctx.arc(p.x, p.y, isDragging ? 9 : 7.5, 0, Math.PI * 2);
      ctx.fillStyle = def.color;
      ctx.globalAlpha = isDragging ? 0.72 : 1;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#18181B';
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();

      // Tiny center pinpoint dot for exact placement
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = '#18181B';
      ctx.fill();

      // Compact high-contrast pill label
      ctx.font = 'bold 10.5px "Inter", "Noto Sans Thai", sans-serif';
      const tw = ctx.measureText(def.label).width;
      const pw = tw + 8;
      const ph = 15;
      const lx = p.x - pw / 2;
      const ly = p.y - 23;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(lx, ly, pw, ph, 7) : ctx.rect(lx, ly, pw, ph);
      ctx.fillStyle = 'rgba(24, 24, 27, 0.9)';
      ctx.fill();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(def.label, p.x, ly + ph / 2 + 0.5);
    }
  }

  function openRigModal(imageDataUrl, motion, clearDraftOnConfirm = false) {
    const img = new Image();
    img.onload = () => {
      const W = rigCanvas.width;
      const H = rigCanvas.height;
      const pad = 14;
      const sc = Math.min((W - pad * 2) / img.width, (H - pad * 2) / img.height);
      const dw = img.width * sc;
      const dh = img.height * sc;
      const drawRect = { x: (W - dw) / 2, y: (H - dh) / 2, w: dw, h: dh };
      const joints = {};
      for (const d of RIG_DEFS) joints[d.key] = [d.x, d.y];
      rigState = { imageDataUrl, motion, clearDraftOnConfirm, img, drawRect, joints, draggingKey: null };
      drawRigCanvas();
      rigModal.classList.add('show');
    };
    img.src = imageDataUrl;
  }

  function getRigPointerPos(e) {
    const rect = rigCanvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * rigCanvas.width,
      y: ((e.clientY - rect.top) / rect.height) * rigCanvas.height
    };
  }

  rigCanvas.addEventListener('pointerdown', (e) => {
    if (!rigState) return;
    e.preventDefault();
    rigCanvas.setPointerCapture(e.pointerId);
    const pt = getRigPointerPos(e);
    const { drawRect, joints } = rigState;
    let bestKey = null;
    let bestDist = 26;
    for (const d of RIG_DEFS) {
      const jx = drawRect.x + joints[d.key][0] * drawRect.w;
      const jy = drawRect.y + joints[d.key][1] * drawRect.h;
      const dist = Math.hypot(pt.x - jx, pt.y - jy);
      if (dist < bestDist) { bestDist = dist; bestKey = d.key; }
    }
    rigState.draggingKey = bestKey;
  });

  rigCanvas.addEventListener('pointermove', (e) => {
    if (!rigState || !rigState.draggingKey) return;
    e.preventDefault();
    const pt = getRigPointerPos(e);
    const { drawRect, joints, draggingKey } = rigState;
    const nx = Math.max(0.02, Math.min(0.98, (pt.x - drawRect.x) / drawRect.w));
    const ny = Math.max(0.02, Math.min(0.98, (pt.y - drawRect.y) / drawRect.h));
    joints[draggingKey] = [nx, ny];
    drawRigCanvas();
  });

  const endRigDrag = () => { if (rigState) rigState.draggingKey = null; };
  rigCanvas.addEventListener('pointerup', endRigDrag);
  rigCanvas.addEventListener('pointercancel', endRigDrag);

  btnCancelRig.addEventListener('click', () => {
    rigModal.classList.remove('show');
    rigState = null;
  });

  btnConfirmRig.addEventListener('click', () => {
    if (!rigState) return;
    const { imageDataUrl, motion, joints, clearDraftOnConfirm } = rigState;
    rigModal.classList.remove('show');
    rigState = null;
    if (clearDraftOnConfirm) clearCreatureDraft();
    socket.emit('character:animate', { imageDataUrl, motion, ownerName: playerName, joints });
  });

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
  });
  socket.on('world:tick', (dynamic) => renderer.applyTick(dynamic));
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

  const ERASER_WIDTH = 30;
  let activeEraserStroke = null;

  // Pointer & Apple Pencil / Pen Tablet drawing
  canvas.addEventListener('pointerdown', (e) => {
    if (activePointerId !== null) return;
    sound.unlock();
    activePointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    const pt = renderer.screenToWorld(e.clientX, e.clientY);

    if (activeTool === 'eraser') {
      renderer.eraserCursor = { x: pt.x, y: pt.y, radius: ERASER_WIDTH / 2 };
      if (creatureDraftStrokes.length > 0) {
        activeEraserStroke = { points: [pt], isEraser: true, width: ERASER_WIDTH };
        creatureDraftStrokes.push(activeEraserStroke);
        renderer.setCreatureDraft('local', creatureDraftStrokes);
      } else {
        socket.emit('tool:erase', pt);
      }
      return;
    }
    if (activeTool === 'grab') { socket.emit('grab:start', pt); return; }

    currentStrokeId = `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    strokePoints = [pt];
    renderer.setLiveStroke(`local:${currentStrokeId}`, { strokeId: currentStrokeId, points: strokePoints, color: activeColor, tool: activeTool });
  });

  canvas.addEventListener('pointermove', (e) => {
    const pt = renderer.screenToWorld(e.clientX, e.clientY);
    if (activeTool === 'eraser') {
      renderer.eraserCursor = { x: pt.x, y: pt.y, radius: ERASER_WIDTH / 2 };
    } else {
      renderer.eraserCursor = null;
    }

    if (e.pointerId !== activePointerId) return;
    const now = performance.now();

    if (activeTool === 'eraser') {
      if (activeEraserStroke) {
        const last = activeEraserStroke.points[activeEraserStroke.points.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) {
          activeEraserStroke.points.push(pt);
          renderer.setCreatureDraft('local', creatureDraftStrokes);
        }
      } else if (now - lastEraseEmit > 30) {
        lastEraseEmit = now;
        socket.emit('tool:erase', pt);
      }
      return;
    }
    if (activeTool === 'grab') { socket.emit('grab:move', pt); return; }

    if (currentStrokeId) {
      const last = strokePoints[strokePoints.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 4) {
        strokePoints.push(pt);
        renderer.setLiveStroke(`local:${currentStrokeId}`, { strokeId: currentStrokeId, points: strokePoints, color: activeColor, tool: activeTool });
      }
    }
  });

  function finishPointer(e) {
    if (e.pointerId !== activePointerId) return;
    activePointerId = null;

    if (activeTool === 'eraser') {
      activeEraserStroke = null;
      return;
    }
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
      }
      return;
    }

    socket.emit('stroke:commit', { strokeId: sid, points: pts, color: activeColor, tool: activeTool });
  }
  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);
  canvas.addEventListener('pointerleave', () => { renderer.eraserCursor = null; });

  function clearCreatureDraft() {
    creatureDraftStrokes = [];
    renderer.clearCreatureDraft('local');
    btnBringToLife.disabled = true;
    btnAnimateMeta.disabled = true;
  }

  function renderDraftToPng(strokes) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of strokes) {
      if (s.isEraser) continue;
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
      if (s.isEraser) {
        ctx.save();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        ctx.moveTo((pts[0].x - minX) * scale + pad, (pts[0].y - minY) * scale + pad);
        for (let i = 1; i < pts.length; i++) ctx.lineTo((pts[i].x - minX) * scale + pad, (pts[i].y - minY) * scale + pad);
        ctx.lineWidth = Math.max(12, (s.width || 30) * scale);
        ctx.stroke();
        ctx.restore();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo((pts[0].x - minX) * scale + pad, (pts[0].y - minY) * scale + pad);
      for (let i = 1; i < pts.length; i++) ctx.lineTo((pts[i].x - minX) * scale + pad, (pts[i].y - minY) * scale + pad);
      ctx.strokeStyle = s.color || '#60A5FA';
      ctx.lineWidth = Math.max(7, 10 * scale);
      ctx.stroke();
    }
    return off.toDataURL('image/png');
  }

  // Toolbar (keep draft intact when switching tools — never lose work accidentally!)
  const allToolButtons = document.querySelectorAll('.tool-btn[data-tool]');
  allToolButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      allToolButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeTool = btn.dataset.tool;
      canvas.style.cursor = activeTool === 'grab' ? 'grab' : activeTool === 'eraser' ? 'none' : 'crosshair';
      const showBar = activeTool === 'creature' || creatureDraftStrokes.length > 0;
      creatureBar.classList.toggle('show', showBar);
      requestAnimationFrame(() => renderer.resize());
      if (activeTool === 'creature') levelHint.textContent = 'วาดตัวละครแล้วกด "สร้างอนิเมชัน"';
      else if (activeTool === 'eraser') levelHint.textContent = 'ลากยางลบผ่านส่วนที่ต้องการลบออก';
      else if (activeTool === 'grab') levelHint.textContent = 'จับลากหรือเหวี่ยงตัวละครที่ลอยอยู่';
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
    // Keep draft intact until user confirms rigging (so Cancel lets them keep editing!)
    openRigModal(imageDataUrl, motion, true);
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
    const dataUrl = lastScanResult.dataUrl;
    scanModal.classList.remove('show');
    lastScanResult = null;
    openRigModal(dataUrl, motion);
  });

  // Top controls & Ctrl+Z keyboard shortcut
  function handleSmartUndo() {
    if (creatureDraftStrokes.length > 0) {
      creatureDraftStrokes.pop();
      renderer.setCreatureDraft('local', creatureDraftStrokes);
      const hasInk = creatureDraftStrokes.some((s) => !s.isEraser);
      if (!hasInk) {
        creatureDraftStrokes = [];
        renderer.clearCreatureDraft('local');
        btnBringToLife.disabled = true;
        btnAnimateMeta.disabled = true;
      }
      return;
    }
    socket.emit('world:undo');
  }

  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      handleSmartUndo();
    }
  });
  btnDockUndo.addEventListener('click', handleSmartUndo);
  btnClear.addEventListener('click', () => socket.emit('world:clear'));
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
