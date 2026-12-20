// iPad / Mobile Drawing Studio Controller (Touch, Apple Pencil, Paper Scan & Meta AI Dance)
(() => {
  // Keep control of published characters on a reload of this tab only.
  const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  const reloading = performance.getEntriesByType('navigation')[0]?.type === 'reload';
  let saved;
  try {
    if (reloading) saved = JSON.parse(sessionStorage.getItem('sketch_live'));
  } catch {}
  const session = saved?.session || randomId();
  const socket = io({ auth: { session } });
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
  const scanOriginal = document.getElementById('scanOriginal');
  const scanSeal = document.getElementById('scanSeal');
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

  const stageControls = document.getElementById('stageControls');
  const stageMotion = document.getElementById('stageMotion');
  const myDancers = document.getElementById('myDancers');
  const myDancerIds = saved?.ids || [];
  let selectedId = saved?.selected;
  let changing = false;
  const gifProgress = document.getElementById('gifProgress');
  let pendingGif = null;

  function selectDancer(id) {
    if (!renderer.bodies.has(id)) return;
    if (!myDancerIds.includes(id)) myDancerIds.push(id);
    selectedId = id;
  }
  const actionLabels = ['เต้น', 'โยกทักทาย', 'กระโดด', 'เด้งตัว', 'เอียงตัว', 'ลอยไปมา'];
  for (const option of motionSelect.options) stageMotion.add(option.cloneNode(true));

  function updateMotionControl() {
    if (!myDancerIds.includes(selectedId)) selectedId = myDancerIds.at(-1);
    const body = renderer.bodies.get(selectedId);
    const motion = body?.live?.motion || body?.gifMotion;
    stageControls.hidden = !motion;
    creatureBar.classList.toggle('show', creatureDraftStrokes.length > 0 || (!motion && activeTool === 'creature'));
    if (motion) {
      if (myDancers.dataset.ids !== myDancerIds.join(',')) {
        myDancers.dataset.ids = myDancerIds.join(',');
        myDancers.replaceChildren();
        myDancerIds.forEach((id, index) => {
          const button = document.createElement('button');
          const thumb = document.createElement('img');
          const dancer = renderer.bodies.get(id);
          thumb.src = dancer.gifUrl || dancer.imageDataUrl;
          thumb.alt = 'ตัวละครที่ ' + (index + 1);
          button.append(thumb);
          button.dataset.id = id;
          button.onclick = () => { selectedId = id; updateMotionControl(); };
          myDancers.append(button);
        });
      }
      for (const button of myDancers.children) {
        const active = button.dataset.id === selectedId;
        button.setAttribute('aria-pressed', active);
        if (active) myDancers.scrollLeft = button.offsetLeft - myDancers.firstChild.offsetLeft;
      }
      stageMotion.value = pendingGif?.id === selectedId ? pendingGif.motion : motion;
      stageMotion.disabled = changing || !socket.connected || !!(body.gifUrl && pendingGif);
      updateMotionLabels();
    } else {
      myDancers.replaceChildren();
      delete myDancers.dataset.ids;
    }
    try {
      sessionStorage.setItem('sketch_live', JSON.stringify({ session, ids: myDancerIds, selected: selectedId }));
    } catch {}
  }

  stageMotion.addEventListener('change', async () => {
    if (changing || !socket.connected || !selectedId) return updateMotionControl();
    changing = stageMotion.disabled = true;
    try {
      const result = await socket.timeout(5000).emitWithAck('character:motion', { id: selectedId, motion: stageMotion.value });
      if (result.busy) return alert('คิว GIF เต็มหรือมีงานค้างอยู่ ลองอีกครั้งเมื่อคิวว่าง');
      if (!result.ok) throw new Error();
      sound.playPop();
    } catch {
      alert('เปลี่ยนท่าไม่สำเร็จ กรุณาตรวจการเชื่อมต่อและตัวละครบนจอ');
    } finally {
      changing = false;
      updateMotionControl();
    }
  });
  socket.on('character:motion', data => {
    renderer.changeMotion(data);
    if (data.id === selectedId) stageMotion.value = data.motion;
    if (data.gifUrl) {
      const thumb = myDancers.children[myDancerIds.indexOf(data.id)]?.firstChild;
      if (thumb) thumb.src = data.gifUrl;
    }
  });
  socket.on('gif:progress', state => {
    const working = state.status === 'queued' || state.status === 'rendering';
    const started = !pendingGif;
    pendingGif = working ? state : null;
    gifProgress.hidden = !working;
    gifProgress.textContent = state.status === 'queued' ? 'เปลี่ยนท่า GIF · รออีก ' + state.ahead + ' คิว'
      : working ? 'กำลังสร้าง GIF ท่าใหม่ ' + state.percent + '% · ระหว่างนี้เล่นท่าเดิม' : '';
    if (started || !working) {
      updateMotionControl();
      if (rigState) updateRig();
    }
    if (state.status === 'error') alert('ยังเล่นท่าเดิมอยู่ · ' + state.message);
  });
  let labeledItem;
  function updateMotionLabels() {
    const item = renderer.live?.items.get(selectedId);
    if (item === labeledItem) return;
    labeledItem = item;
    Array.from(stageMotion.options).forEach((option, index) => {
      const mode = item && AutoMotion.choose(item, option.value, SketchMotion);
      option.textContent = mode && mode !== 'full' && mode !== 'gentle'
        ? actionLabels[index] : motionSelect.options[index].textContent;
    });
  }

  const rigCard = rigModal.querySelector('.rig-studio');
  const motionCanvas = document.getElementById('motionCanvas');
  const pane = document.getElementById('rigSwitchPane');
  const message = document.getElementById('rigMessage');
  const simple = document.getElementById('rigSimple');
  const detail = document.getElementById('rigDetail');
  const pause = document.getElementById('rigPause');
  const releaseLive = document.getElementById('btnReleaseLive');
  const motions = document.getElementById('rigMotions');
  const formatLive = document.getElementById('formatLive');
  const formatGif = document.getElementById('formatGif');
  const rigHint = document.getElementById('rigHint');
  function setFormat(gif) {
    if (!rigState || sending) return;
    rigState.gif = gif;
    if (gif) rigState.detailed = false;
    rigState.editingJoints = false;
    rigCard.classList.remove('editing');
    updateRig();
  }
  formatLive.onclick = () => setFormat(false);
  formatGif.onclick = () => setFormat(true);
  const labels = { crown: 'หัว', head: 'คอ', torso: 'อก', hip: 'เอว', shoulder: 'ไหล่', elbow: 'ศอก', hand: 'มือ', knee: 'เข่า', foot: 'เท้า' };
  const colors = { crown: '#FCD34D', head: '#FCD34D', torso: '#60A5FA', hip: '#34D399', hand: '#FB7185', foot: '#C084FC' };
  const simpleBones = [['head', 'torso'], ['torso', 'hip'], ['torso', 'r_hand'], ['torso', 'l_hand'], ['hip', 'r_foot'], ['hip', 'l_foot']];
  let livePreview, lastRig, rigState;
  let canGoLive = false;
  socket.on('world:permissions', permissions => {
    canGoLive = !!permissions.live;
    if (rigState) updateRig();
  });

  function handles() {
    return (rigState.detailed ? SketchRig.keys : SketchRig.simple).map(key => {
      const part = key.split('_').at(-1);
      return { key, label: key.endsWith('_hip') ? 'สะโพก' : labels[part], color: colors[part] || '#94D8FF' };
    });
  }

  function modeFor(r) {
    const item = livePreview?.items.get('preview');
    return item ? AutoMotion.choose(item, r.motion, SketchMotion) : 'safe';
  }

  function updateRig() {
    const r = rigState;
    if (!r) return;
    const mode = modeFor(r);
    const whole = !r.gif && mode !== 'full' && mode !== 'gentle';
    rigCard.classList.toggle('gif-mode', r.gif);
    formatLive.setAttribute('aria-pressed', !r.gif);
    formatGif.setAttribute('aria-pressed', r.gif);
    releaseLive.hidden = r.gif;
    btnConfirmRig.hidden = !r.gif;
    rigHint.textContent = r.gif ? 'เปลี่ยนท่าบนจอได้ โดยรอสร้าง GIF ใหม่' : 'เปลี่ยนท่าบนจอได้ทันที';
    rigCard.dataset.motionMode = mode;
    const issue = SketchRig.issue(r.joints);
    rigCard.classList.toggle('whole-photo', whole && !r.editingJoints && !issue);
    rigCard.classList.toggle('whole-edit', whole && !!r.editingJoints);
    if (issue) rigCard.classList.add('editing');
    if (whole && !r.editingJoints && !issue) rigCard.classList.remove('editing');
    releaseLive.disabled = !!issue || !canGoLive || !livePreview || sending;
    btnConfirmRig.disabled = sending || !!pendingGif;
    simple.setAttribute('aria-pressed', !r.detailed);
    detail.setAttribute('aria-pressed', r.detailed);
    pane.textContent = rigCard.classList.contains('editing') ? 'ดูตัวอย่างสด' :
      'ปรับข้อต่อ';
    pane.hidden = whole && !issue && !r.editingJoints && !!livePreview;
    pause.textContent = r.paused ? 'เล่นต่อ' : 'หยุดชั่วคราว';
    pause.setAttribute('aria-pressed', r.paused);
    for (const button of motions.children) button.setAttribute('aria-pressed', button.value === r.motion);
    Array.from(motions.children).forEach((button, index) => {
      button.textContent = whole ? actionLabels[index] : motionSelect.options[index].textContent;
    });
    if (r.gif) {
      message.classList.toggle('warning', !!pendingGif);
      message.textContent = pendingGif ? 'รอเปลี่ยนท่า GIF บนจอให้เสร็จก่อนสร้างตัวใหม่'
        : 'เลือกท่าแล้วกดสร้างตัวอย่าง GIF · เหมาะกับรูปคนที่เห็นแขนขาชัด';
      drawRigCanvas();
      return;
    }
    const warning = issue || (!livePreview ? 'อุปกรณ์นี้เปิดตัวอย่างไม่ได้ ลองเลือก GIF' :
      !canGoLive ? 'เซิร์ฟเวอร์ยังไม่พร้อมสำหรับโหมดสด ใช้ GIF ได้' : '');
    message.classList.toggle('warning', !!warning);
    message.textContent = warning || (whole
      ? AutoMotion.names[mode] + ' · เก็บรูปไว้ทั้งภาพ เลือกท่าแล้วปล่อยขึ้นจอได้เลย'
      : mode === 'gentle' ? 'ปรับให้ขยับเบาลงเพื่อรักษารูปวาด' :
        r.detailed ? 'ลากจุดเพื่อปรับท่าทางแบบละเอียด · GIF ใช้เฉพาะ 7 จุดหลัก' :
        'ลองเปลี่ยนท่าหรือปรับข้อต่อให้ตรงรูป ก่อนปล่อยขึ้นจอ');
    drawRigCanvas();
  }

  function refreshMesh() {
    if (!rigState || !livePreview) return;
    if (SketchRig.issue(rigState.joints)) return;
    livePreview.add('preview', rigState.img, rigState.joints);
  }

  function animatePreview() {
    if (!rigState || !livePreview || !motionCanvas.clientWidth) return;
    const r = rigState;
    const now = performance.now();
    if (!r.paused) r.seconds += Math.min(0.1, (now - r.lastFrame) / 1000);
    r.lastFrame = now;
    livePreview.begin();
    livePreview.draw('preview', r.motion, r.seconds, 320, 338, 430);
  }

  function closeRig() {
    livePreview?.clear();
    rigState = null;
    rigModal.classList.remove('show');
  }

  for (const option of motionSelect.options) {
    const button = document.createElement('button');
    button.value = option.value;
    button.textContent = option.textContent;
    button.addEventListener('click', () => {
      if (!rigState || sending) return;
      if (!rigState.gif && SketchRig.issue(rigState.joints)) return;
      if (rigState.motion !== button.value) rigState.requestId = randomId();
      rigState.motion = motionSelect.value = button.value;
      rigState.paused = false;
      rigState.editingJoints = false;
      rigCard.classList.remove('editing');
      updateRig();
    });
    motions.appendChild(button);
  }
  simple.onclick = () => { rigState.detailed = false; updateRig(); };
  detail.onclick = () => { rigState.detailed = true; updateRig(); };
  pause.onclick = () => { rigState.paused = !rigState.paused; updateRig(); };
  pane.onclick = () => {
    rigState.editingJoints = rigCard.classList.toggle('editing');
    updateRig();
  };
  document.getElementById('rigReset').onclick = () => {
    if (!rigState || sending) return;
    rigState.joints = lastRig.joints = JSON.parse(JSON.stringify(rigState.analysis.joints));
    rigState.uncertain = rigState.analysis.uncertain;
    rigState.requestId = randomId();
    refreshMesh();
    updateRig();
  };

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
    for (const [aKey, bKey] of (rigState.detailed ? SketchRig.bones : simpleBones)) {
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
    for (const def of handles()) {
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
      const ly = Math.max(1, p.y - 23);
      if (rigState.detailed && !isDragging) continue;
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

  function openRigModal(imageDataUrl, motion, fromDraft = false, gif = false) {
    const img = new Image();
    img.onload = () => {
      const W = rigCanvas.width;
      const H = rigCanvas.height;
      const pad = 14;
      const sc = Math.min((W - pad * 2) / img.width, (H - pad * 2) / img.height);
      const dw = img.width * sc;
      const dh = img.height * sc;
      const drawRect = { x: (W - dw) / 2, y: (H - dh) / 2, w: dw, h: dh };
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.canvas.width = img.width;
      ctx.canvas.height = img.height;
      ctx.drawImage(img, 0, 0);
      const analysis = SketchRig.analyze(ctx.getImageData(0, 0, img.width, img.height));
      // A dot or a horizontal line can have no usable joint spacing. Keep an
      // editable reference layout for the legacy GIF adapter only.
      if (SketchRig.issue(analysis.joints)) {
        analysis.joints = {
          crown: [0.5, 0.1], head: [0.5, 0.28], torso: [0.5, 0.41], hip: [0.5, 0.62],
          r_shoulder: [0.38, 0.41], r_elbow: [0.25, 0.45], r_hand: [0.12, 0.49],
          l_shoulder: [0.62, 0.41], l_elbow: [0.75, 0.45], l_hand: [0.88, 0.49],
          r_hip: [0.44, 0.65], r_knee: [0.4, 0.77], r_foot: [0.34, 0.9],
          l_hip: [0.56, 0.65], l_knee: [0.6, 0.77], l_foot: [0.66, 0.9]
        };
      }
      const joints = lastRig?.imageDataUrl === imageDataUrl ? lastRig.joints : JSON.parse(JSON.stringify(analysis.joints));
      lastRig = { imageDataUrl, joints };
      rigState = { imageDataUrl, motion, fromDraft, gif, img, drawRect, joints, analysis, requestId: randomId(),
        uncertain: analysis.uncertain, detailed: false, seconds: 0, paused: false, lastFrame: performance.now() };
      rigCard.classList.toggle('editing', !!SketchRig.issue(joints));
      try {
        livePreview ||= new LiveRenderer(motionCanvas);
        refreshMesh();
      } catch (error) {
        console.warn('Live preview unavailable', error);
        livePreview = null;
        rigCard.classList.add('editing');
      }
      updateRig();
      rigModal.classList.add('show');
      rigCard.scrollTop = 0;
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
    if (!rigState || sending || rigState.draggingKey) return;
    e.preventDefault();
    rigCanvas.setPointerCapture(e.pointerId);
    const pt = getRigPointerPos(e);
    const { drawRect, joints } = rigState;
    let bestKey = null;
    let bestDist = 26;
    for (const d of handles()) {
      const jx = drawRect.x + joints[d.key][0] * drawRect.w;
      const jy = drawRect.y + joints[d.key][1] * drawRect.h;
      const dist = Math.hypot(pt.x - jx, pt.y - jy);
      if (dist < bestDist) { bestDist = dist; bestKey = d.key; }
    }
    rigState.draggingKey = bestKey;
    rigState.pointer = e.pointerId;
    drawRigCanvas();
  });

  rigCanvas.addEventListener('pointermove', (e) => {
    if (!rigState?.draggingKey || sending || rigState.pointer !== e.pointerId) return;
    e.preventDefault();
    const pt = getRigPointerPos(e);
    const { drawRect, joints, draggingKey } = rigState;
    const nx = Math.max(0.02, Math.min(0.98, (pt.x - drawRect.x) / drawRect.w));
    const ny = Math.max(0.02, Math.min(0.98, (pt.y - drawRect.y) / drawRect.h));
    SketchRig.move(joints, draggingKey, [nx, ny], rigState.detailed);
    rigState.uncertain = false;
    updateRig();
  });

  function endRigDrag(e) {
    if (!rigState?.draggingKey || rigState.pointer !== e.pointerId) return;
    const { joints, draggingKey, analysis, detailed } = rigState;
    const near = analysis.snap(joints[draggingKey], 0.025);
    SketchRig.move(joints, draggingKey, near, detailed);
    rigState.draggingKey = null;
    rigState.requestId = randomId();
    refreshMesh();
    updateRig();
  }
  rigCanvas.addEventListener('pointerup', endRigDrag);
  rigCanvas.addEventListener('pointercancel', endRigDrag);
  rigCanvas.addEventListener('lostpointercapture', endRigDrag);

  let animation = null;
  let sending = false;
  const statusText = document.getElementById('animateStatusText');
  const cancelRender = document.getElementById('btnCancelRender');

  function returnToDrawing(released = false) {
    const { fromDraft, chooseAgain, imageDataUrl, motion } = animation;
    animation = null;
    animateModal.classList.remove('show');
    previewDancerImg.removeAttribute('src');
    if (released) {
      lastRig = null;
      if (fromDraft) clearCreatureDraft();
      else lastScanResult = null;
      updateMotionControl();
      sound.playPop();
    } else if (chooseAgain) {
      openRigModal(imageDataUrl, motion, fromDraft, true);
    } else if (!fromDraft && lastScanResult) {
      scanModal.classList.add('show');
    }
  }

  function showLoading(text, percent = 0) {
    statusText.textContent = text;
    animateLoadingView.style.display = 'block';
    animatePreviewView.style.display = 'none';
    animateProgressFill.style.width = percent + '%';
    animatePercentText.textContent = percent ? percent + '%' : '';
    cancelRender.disabled = socket.connected && !animation.id;
    animateModal.classList.add('show');
  }

  btnCancelRig.addEventListener('click', () => {
    if (sending) return;
    if (rigState && !rigState.fromDraft) scanModal.classList.add('show');
    closeRig();
  });

  releaseLive.addEventListener('click', async () => {
    if (!rigState || sending || !canGoLive || SketchRig.issue(rigState.joints)) return;
    if (!socket.connected) return alert('รอเชื่อมต่อกับจอใหญ่ก่อนส่งภาพ');
    const { imageDataUrl, motion, joints, fromDraft, requestId } = rigState;
    sending = true;
    releaseLive.textContent = 'กำลังส่ง…';
    updateRig();
    try {
      const reply = await socket.timeout(8000).emitWithAck('character:live', { requestId, imageDataUrl, motion, joints });
      if (!reply.ok) throw new Error();
      selectDancer(reply.id);
      closeRig();
      lastRig = null;
      if (fromDraft) clearCreatureDraft();
      else lastScanResult = null;
      updateMotionControl();
      sound.playPop();
    } catch {
      alert('ยังไม่ได้รับคำยืนยันจากจอใหญ่ รูปของคุณยังอยู่ ลองส่งอีกครั้ง');
    } finally {
      sending = false;
      releaseLive.textContent = 'ปล่อยขึ้นจอ';
      updateRig();
    }
  });

  btnConfirmRig.addEventListener('click', () => {
    if (!rigState || animation || sending) return;
    if (!socket.connected) return alert('รอเชื่อมต่อกับจอใหญ่ก่อนส่งภาพ');
    const { imageDataUrl, motion, fromDraft } = rigState;
    const joints = Object.fromEntries(SketchRig.simple.map(key => [key, rigState.joints[key]]));
    animation = { fromDraft, imageDataUrl, motion };
    closeRig();
    showLoading('กำลังส่งภาพเข้าคิว');
    socket.emit('character:animate', { imageDataUrl, motion, joints });
  });

  function discard() {
    if (!animation) return;
    if (!socket.connected) {
      returnToDrawing();
      return;
    }
    if (animation.id) socket.emit('character:discard', { id: animation.id });
  }
  cancelRender.addEventListener('click', discard);
  btnDiscardDancer.addEventListener('click', () => {
    if (!animation || animation.releasing) return;
    animation.chooseAgain = true;
    discard();
  });
  btnReleaseToStage.addEventListener('click', () => {
    if (!socket.connected || !animation?.id || animation.releasing) return;
    animation.releasing = true;
    btnReleaseToStage.disabled = true;
    socket.emit('character:release', { id: animation.id });
  });

  socket.on('character:state', state => {
    if (!animation) {
      // The user went back to editing while offline.
      if (state.id && state.status !== 'released') socket.emit('character:discard', { id: state.id });
      return;
    }
    if (state.status === 'released' || (animation.releasing && state.lastReleased === animation.id)) {
      selectDancer(state.bodyId);
      return returnToDrawing(true);
    }
    if (state.status === 'idle' || state.status === 'error') {
      returnToDrawing();
      if (state.message) alert(state.message);
      return;
    }
    animation.id = state.id;
    if (state.status === 'queued') return showLoading('รออีก ' + state.ahead + ' คิว');
    if (state.status === 'rendering') return showLoading('กำลังสร้างท่าทางให้ตัวละคร', state.percent);
    if (state.status === 'preview') {
      animation.releasing = false;
      btnReleaseToStage.disabled = false;
      previewDancerImg.src = state.gifUrl;
      animateLoadingView.style.display = 'none';
      animatePreviewView.style.display = 'block';
      animateModal.classList.add('show');
      sound.playCreatureBirth();
    }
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
    pendingGif = null;
    gifProgress.hidden = true;
    if (rigState) updateRig();
    stageMotion.disabled = changing;
    socket.emit('client:profile', { role: 'ipad', name: playerName });
  });
  socket.on('disconnect', () => {
    connDot.classList.add('offline');
    stageMotion.disabled = true;
    if (animation) showLoading('ขาดการเชื่อมต่อ กำลังเชื่อมต่อใหม่…');
  });
  socket.on('clients:count', (stats) => {
    playersCountBadge.textContent = `${Math.max(1, stats.ipads || 1)} คน`;
  });
  socket.on('world:state', (state) => {
    renderer.setFullState(state);
    delete myDancers.dataset.ids;
    for (let i = myDancerIds.length - 1; i >= 0; i--) {
      const body = renderer.bodies.get(myDancerIds[i]);
      if (!body?.live && !body?.gifMotion) myDancerIds.splice(i, 1);
    }
    updateMotionControl();
  });
  socket.on('world:tick', (dynamic, time) => renderer.applyTick(dynamic, time));
  socket.on('body:added', ({ body, badge, isCreature }) => {
    renderer.addBody(body, badge);
    if (isCreature) sound.playCreatureBirth();
    else sound.playPop();
  });
  socket.on('entities:removed', (payload) => {
    renderer.removeEntities(payload);
    for (const { id } of payload.removedBodies) {
      const index = myDancerIds.indexOf(id);
      if (index >= 0) myDancerIds.splice(index, 1);
    }
    updateMotionControl();
    sound.playErase();
  });
  socket.on('fx:collision', ({ x, y, intensity }) => {
    renderer.spawnBurst(x, y, '#F59E0B', Math.max(4, Math.floor(intensity * 9)));
    if (intensity > 0.3) sound.playBounce(intensity);
  });
  const ERASER_WIDTH = 30;
  let activeEraserStroke = null;

  // Pointer & Apple Pencil / Pen Tablet drawing
  canvas.addEventListener('pointerdown', (e) => {
    if (activePointerId !== null || sending || animation) return;
    const pt = renderer.screenToWorld(e.clientX, e.clientY);
    if (!renderer.contains(pt)) return;
    sound.unlock();
    activePointerId = e.pointerId;
    canvas.setPointerCapture(e.pointerId);
    draftRequest = null;

    if (activeTool === 'eraser') {
      renderer.eraserCursor = { x: pt.x, y: pt.y, radius: ERASER_WIDTH / 2 };
      if (creatureDraftStrokes.length > 0) {
        activeEraserStroke = { points: [pt], isEraser: true, width: ERASER_WIDTH };
        creatureDraftStrokes.push(activeEraserStroke);
        renderer.setCreatureDraft('local', creatureDraftStrokes);
      } else {
        if (socket.connected) socket.emit('tool:erase', pt);
      }
      return;
    }
    if (activeTool === 'grab') {
      if (socket.connected) socket.emit('grab:start', pt);
      return;
    }

    currentStrokeId = `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    strokePoints = [pt];
    renderer.setLiveStroke(`local:${currentStrokeId}`, { strokeId: currentStrokeId, points: strokePoints, color: activeColor, tool: activeTool });
  });

  canvas.addEventListener('pointermove', (e) => {
    const raw = renderer.screenToWorld(e.clientX, e.clientY);
    const pt = renderer.clampPoint(raw);
    if (activeTool === 'eraser' && renderer.contains(raw)) {
      renderer.eraserCursor = { x: pt.x, y: pt.y, radius: ERASER_WIDTH / 2 };
    } else {
      renderer.eraserCursor = null;
    }

    if (e.pointerId !== activePointerId) return;
    if (!renderer.contains(raw) && activeTool !== 'grab') {
      // Stop the line at the frame so returning to the canvas cannot join unrelated points.
      finishPointer(e);
      return;
    }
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
        if (socket.connected) socket.emit('tool:erase', pt);
      }
      return;
    }
    if (activeTool === 'grab') { socket.volatile.emit('grab:move', pt); return; }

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
    if (activeTool === 'grab') {
      if (socket.connected) socket.emit('grab:end');
      return;
    }
    if (!currentStrokeId) return;

    const sid = currentStrokeId;
    const pts = strokePoints.slice();
    currentStrokeId = null;
    strokePoints = [];
    renderer.clearLiveStroke(`local:${sid}`);

    if (pts.length) {
      creatureDraftStrokes.push({ points: pts, color: activeColor });
      renderer.setCreatureDraft('local', creatureDraftStrokes);
      btnBringToLife.disabled = false;
      btnAnimateMeta.disabled = false;
      updateMotionControl();
    }
  }
  canvas.addEventListener('pointerup', finishPointer);
  canvas.addEventListener('pointercancel', finishPointer);
  canvas.addEventListener('lostpointercapture', finishPointer);
  canvas.addEventListener('pointerleave', () => { renderer.eraserCursor = null; });

  function clearCreatureDraft() {
    lastRig = null;
    draftRequest = null;
    creatureDraftStrokes = [];
    renderer.clearCreatureDraft('local');
    btnBringToLife.disabled = true;
    btnAnimateMeta.disabled = true;
    updateMotionControl();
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
    ctx.translate(pad, pad);
    ctx.scale(scale, scale);
    ctx.translate(-minX, -minY);
    renderer.drawInk(ctx, strokes);
    const pixels = ctx.getImageData(0, 0, off.width, off.height).data;
    if (!pixels.some((v, i) => i % 4 === 3 && v > 25)) return null;
    return off.toDataURL('image/png');
  }

  // Toolbar (keep draft intact when switching tools — never lose work accidentally!)
  const allToolButtons = document.querySelectorAll('.tool-btn[data-tool]');
  allToolButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      if (activePointerId !== null || sending) return;
      allToolButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeTool = btn.dataset.tool;
      renderer.eraserCursor = null;
      canvas.style.cursor = activeTool === 'grab' ? 'grab' : activeTool === 'eraser' ? 'none' : 'crosshair';
      updateMotionControl();
      requestAnimationFrame(() => renderer.resize());
      if (activeTool === 'creature') levelHint.textContent = 'วาดตัวละครแล้วกด "สร้างอนิเมชัน"';
      else if (activeTool === 'eraser') levelHint.textContent = 'ลบเส้นร่าง หรือแตะลบผลงานของตัวเองเมื่อไม่มีภาพร่าง';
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
    if (sending || animation || activePointerId !== null || !creatureDraftStrokes.length) return;
    sound.unlock();
    const imageDataUrl = renderDraftToPng(creatureDraftStrokes);
    if (!imageDataUrl) return alert('ภาพร่างว่างเปล่า กรุณาวาดก่อนส่ง');
    const motion = (motionSelect && motionSelect.value) || 'jesse_dance';
    openRigModal(imageDataUrl, motion, true);
  });

  let draftRequest = null;
  async function commit(scan) {
    if (sending || animation || activePointerId !== null) return;
    if (!socket.connected) return alert('รอเชื่อมต่อกับจอใหญ่ก่อนส่งภาพ');
    if (scan ? !lastScanResult : !creatureDraftStrokes.length) return;
    if (!scan && !renderDraftToPng(creatureDraftStrokes)) return alert('ภาพร่างว่างเปล่า กรุณาวาดก่อนส่ง');
    sound.unlock();
    sending = true;
    if (scan) scanOriginal.disabled = scanThreshold.disabled = scanSeal.disabled = scanPaperEdge.disabled = true;
    const payload = scan ? {
      requestId: lastScanResult.requestId, imageDataUrl: lastScanResult.dataUrl,
      width: lastScanResult.width, height: lastScanResult.height
    } : { requestId: draftRequest ||= randomId(), strokes: creatureDraftStrokes };
    try {
      const result = await socket.timeout(8000).emitWithAck(scan ? 'creature:scan-commit' : 'creature:commit', payload);
      if (!result.ok) throw new Error();
      if (scan) {
        scanModal.classList.remove('show');
        lastScanResult = null;
      } else clearCreatureDraft();
    } catch {
      alert('ยังไม่ได้รับการยืนยันจากจอใหญ่ กรุณาลองอีกครั้ง ภาพของคุณยังอยู่');
    } finally {
      sending = false;
      if (scan) {
        scanOriginal.disabled = false;
        scanThreshold.disabled = scanSeal.disabled = scanPaperEdge.disabled = scanOriginal.checked;
      }
    }
  }
  btnBringToLife.addEventListener('click', () => commit(false));
  btnClearDraft.addEventListener('click', () => {
    if (!sending && !animation && activePointerId === null) clearCreatureDraft();
  });

  // Paper Scanner
  const paperScanner = new PaperScanner();
  let lastScanResult = null;
  function updateScanPreview() {
    if (!paperScanner.loaded) return;
    scanThreshold.disabled = scanSeal.disabled = scanPaperEdge.disabled = scanOriginal.checked;
    const res = paperScanner.process(Number(scanThreshold.value) || 52, scanPaperEdge.checked, scanOriginal.checked, scanSeal.checked);
    lastScanResult = res && { ...res, requestId: randomId() };
    btnConfirmScan.disabled = btnAnimateScan.disabled = !res;
    if (res) scanPreviewImg.src = res.dataUrl;
    else {
      scanPreviewImg.removeAttribute('src');
      scanPreviewImg.alt = 'ไม่พบภาพวาด ลองใช้ภาพเต็มพร้อมพื้นหลัง';
    }
  }

  btnScanPaper.addEventListener('click', () => {
    if (sending || animation || activePointerId !== null) return;
    sound.unlock();
    paperFileInput.value = '';
    paperFileInput.click();
  });
  paperFileInput.addEventListener('change', async () => {
    const file = paperFileInput.files && paperFileInput.files[0];
    if (!file) return;
    try {
      await paperScanner.loadFile(file);
      scanOriginal.checked = false;
      scanSeal.checked = true;
      scanThreshold.value = '52';
      updateScanPreview();
      scanModal.classList.add('show');
    } catch (_) {
      alert('ไม่สามารถอ่านไฟล์รูปภาพนี้ได้ กรุณาลองใหม่');
    }
  });
  scanOriginal.addEventListener('change', updateScanPreview);
  scanThreshold.addEventListener('input', updateScanPreview);
  scanSeal.addEventListener('change', updateScanPreview);
  scanPaperEdge.addEventListener('change', updateScanPreview);
  btnCancelScan.addEventListener('click', () => {
    if (sending) return;
    scanModal.classList.remove('show');
    lastScanResult = null;
    lastRig = null;
  });
  btnConfirmScan.addEventListener('click', () => commit(true));
  btnAnimateScan.addEventListener('click', () => {
    if (sending || !lastScanResult) return;
    const motion = (motionSelect && motionSelect.value) || 'jesse_dance';
    const dataUrl = lastScanResult.dataUrl;
    scanModal.classList.remove('show');
    openRigModal(dataUrl, motion);
  });

  // Top controls & Ctrl+Z keyboard shortcut
  function handleSmartUndo() {
    if (sending || activePointerId !== null || document.querySelector('.victory-overlay.show')) return;
    draftRequest = null;
    if (creatureDraftStrokes.length > 0) {
      creatureDraftStrokes.pop();
      renderer.setCreatureDraft('local', creatureDraftStrokes);
      const hasInk = creatureDraftStrokes.some((s) => !s.isEraser);
      if (!hasInk) clearCreatureDraft();
      return;
    }
    if (socket.connected) socket.emit('world:undo');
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
  btnSound.addEventListener('click', () => {
    sound.setMuted(!sound.muted);
    btnSound.style.opacity = sound.muted ? '0.45' : '1';
  });

  function loop() {
    renderer.render();
    updateMotionLabels();
    animatePreview();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();
