const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright-core');
const { PNG } = require('pngjs');
const { createStudio } = require('../server');

test('mobile draw, tap eraser, disconnect, preview, release, Undo and scan', { timeout: 45000 }, async t => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
  t.after(() => browser.close());
  const { server, io, physics, queue } = createStudio();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => io.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const stage = await browser.newPage();
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  for (const page of [mobile, stage]) {
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => errors.push(error.message));
  }
  await stage.goto(url + '/stage');
  await stage.waitForSelector('#btnReset:visible');
  await mobile.goto(url + '/draw');
  await mobile.tap('#btnSkipName');
  await stage.waitForSelector('#ipadBadge:text("1 คน")');
  // The empty canvas should show falling snow between frames, without a reload.
  for (const page of [stage, mobile]) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const moved = await page.locator('#physicsCanvas').evaluate(async canvas => {
      const ctx = canvas.getContext('2d');
      const snapshot = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const before = snapshot();
      await new Promise(resolve => setTimeout(resolve, 400));
      const after = snapshot();
      return before.some((v, i) => Math.abs(v - after[i]) > 40);
    });
    assert.ok(moved, 'snow should move on ' + page.url());
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
  assert.equal(await mobile.locator('#btnClear').count(), 0);
  const box = await mobile.locator('#physicsCanvas').boundingBox();
  const y = Math.round(box.y + box.height / 2);
  const tap = (x, height = y) => mobile.touchscreen.tap(x, height);
  await tap(140, box.y + 30);
  assert.ok(await mobile.isDisabled('#btnAnimateMeta'));
  await tap(140);
  await tap(180);
  await tap(210);
  await mobile.tap('[data-tool=eraser]');
  await tap(180);
  await mobile.tap('#btnAnimateMeta');
  await mobile.waitForSelector('#rigModal.show #motionCanvas');
  assert.equal(await mobile.locator('#outputFormat, #animateModal').count(), 0);
  assert.equal(await mobile.locator('.rig-actions > *').count(), 1);
  assert.equal(await mobile.textContent('#btnReleaseLive'), 'ปล่อยขึ้นจอ');
  assert.equal(physics.bodyMeta.size, 0);
  const drawing = [...io.sockets.sockets.values()].find(s => s.handshake.auth.session);
  drawing.conn.close();
  await mobile.waitForSelector('#connDot.offline');
  assert.equal(await mobile.textContent('#playersCountBadge'), 'รอเชื่อมต่อ');
  assert.ok(await mobile.isDisabled('#btnReleaseLive'));
  await mobile.tap('#rigMotions [value=dab]');
  await mobile.tap('#btnReleaseLive');
  await stage.waitForSelector('.live-stage');
  await mobile.waitForSelector('#stageMotion:visible');
  const published = physics.getFullState().bodies[0];
  const submitted = PNG.sync.read(Buffer.from(published.imageDataUrl.split(',')[1], 'base64'));
  const alpha = x => submitted.data[4 * (24 * submitted.width + x) + 3];
  assert.ok(alpha(24) > 200);
  assert.equal(alpha(24 + Math.round(40 * 1600 / 390)), 0);
  assert.ok(await mobile.isDisabled('#btnAnimateMeta'));
  assert.equal(physics.bodyMeta.size, 1);
  assert.equal(queue.jobs.size, 0);
  await mobile.reload();
  await mobile.tap('#btnSkipName');
  await mobile.waitForSelector('#stageMotion:visible');
  assert.equal(await mobile.inputValue('#stageMotion'), 'dab');
  await mobile.selectOption('#stageMotion', 'wave_hello');
  await mobile.waitForSelector('#stageMotion:enabled');
  assert.equal(physics.getFullState().bodies[0].live.motion, 'wave_hello');
  assert.equal(await mobile.inputValue('#stageMotion'), 'wave_hello');
  assert.equal(physics.bodyMeta.size, 1);
  await mobile.tap('#btnDockUndo');
  await mobile.waitForSelector('#stageMotion', { state: 'hidden' });
  assert.equal(physics.bodyMeta.size, 0);
  assert.equal(queue.images.size, 0);
  await mobile.tap('[data-tool=creature]');
  await tap(120);
  await mobile.tap('#btnAnimateMeta');
  await mobile.tap('#btnCancelRig');
  assert.ok(await mobile.isEnabled('#btnBringToLife'));
  await mobile.tap('#btnBringToLife');
  await mobile.waitForSelector('#btnBringToLife:disabled');
  assert.equal(physics.bodyMeta.size, 1);
  const scan = new PNG({ width: 80, height: 80 });
  scan.data.fill(255);
  const upload = () => mobile.setInputFiles('#paperFileInput', { name: 'scan.png', mimeType: 'image/png', buffer: PNG.sync.write(scan) });
  await upload();
  await mobile.waitForSelector('#scanModal.show');
  assert.ok(await mobile.isDisabled('#btnConfirmScan'));
  await mobile.check('#scanOriginal');
  assert.ok(await mobile.isEnabled('#btnAnimateScan'));
  await mobile.tap('#btnAnimateScan');
  await mobile.waitForSelector('.rig-studio[data-motion-mode="safe"] #motionCanvas:visible');
  await mobile.tap('#btnCancelRig');
  await mobile.tap('#btnCancelScan');
  for (let x = 20; x < 60; x++) for (let row = 10; row < 70; row++) {
    scan.data[(row * 80 + x) * 4] = 0;
  }
  await upload();
  await mobile.tap('#btnAnimateScan');
  await mobile.tap('#btnCancelRig');
  await mobile.waitForSelector('#scanModal.show');
  await mobile.tap('#btnConfirmScan');
  await mobile.waitForSelector('#scanModal.show', { state: 'detached' });
  assert.equal(physics.bodyMeta.size, 2);
  assert.deepEqual(errors, []);
});

test('host can change QR on stage and recover when the chosen network disappears', { timeout: 30000 }, async t => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
  t.after(() => browser.close());
  const adapters = {
    'Wi-Fi': [{ family: 'IPv4', address: '10.2.3.4' }],
    'Hotspot': [{ family: 'IPv4', address: '192.168.137.1' }]
  };
  const { server, io } = createStudio({ networkInterfaces: () => adapters });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => io.close());
  const url = 'http://127.0.0.1:'+server.address().port;
  const context = await browser.newContext();
  const stage = await context.newPage();
  const home = await context.newPage();
  await stage.goto(url+'/stage');
  await home.goto(url);
  await stage.waitForSelector('#stageQrUrl:text("192.168.137.1")');
  const previous = await stage.getAttribute('#stageQrImg', 'src');
  await stage.selectOption('#qrNetwork', '10.2.3.4');
  await stage.waitForSelector('#stageQrUrl:text("10.2.3.4")');
  assert.notEqual(previous, await stage.getAttribute('#stageQrImg', 'src'));
  await home.waitForSelector('#drawUrlText:text("10.2.3.4")');
  delete adapters['Wi-Fi'];
  await stage.waitForSelector('#stageQrUrl:text("192.168.137.1")', { timeout: 12000 });
  assert.ok(await stage.isHidden('#qrNetwork'));
  assert.equal(await stage.getAttribute('#stageQrImg', 'src'), previous);
  delete adapters.Hotspot;
  await stage.evaluate(() => window.dispatchEvent(new Event('online')));
  await stage.waitForSelector('#stageQrUrl:text("เปิด Hotspot")');
  assert.ok(await stage.isHidden('#stageQrImg'));
});

test('phone camera and album open separate pickers, recover from errors and reuse a photo', { timeout: 30000 }, async t => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
  t.after(() => browser.close());
  const { server, io, physics } = createStudio();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => io.close());
  const page = await browser.newPage({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError'); } });
  });
  await page.goto('http://127.0.0.1:' + server.address().port + '/draw');
  await page.fill('#nameInput', 'Test');
  await page.tap('#btnSaveName');
  assert.equal(await page.textContent('#playerNameLabel'), 'Test');
  async function pick(button, capture) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.tap(button)]);
    assert.equal(await chooser.element().getAttribute('capture'), capture);
    assert.equal(await chooser.element().getAttribute('accept'), 'image/*');
    assert.equal(await chooser.element().inputValue(), '');
    return chooser;
  }
  const camera = await pick('#btnScanPaper', 'environment');
  await camera.setFiles([]);
  assert.ok(await page.isHidden('#scanModal'));
  const bad = await pick('#btnChoosePhoto', null);
  const dialog = page.waitForEvent('dialog');
  await bad.setFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('invalid') });
  const error = await dialog;
  assert.match(error.message(), /JPG/);
  await error.dismiss();
  const photo = { name: 'drawing.png', mimeType: 'image/png', buffer: PNG.sync.write(require('./figure.cjs')(0, true)) };
  for (const [button, capture] of [['#btnScanPaper', 'environment'], ['#btnChoosePhoto', null]]) {
    const chooser = await pick(button, capture);
    await chooser.setFiles(photo);
    await page.tap('#btnAnimateScan');
    await page.waitForSelector('#rigModal.show');
    assert.ok(await page.locator('#btnReleaseLive').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    await page.tap('#btnCancelRig');
    await page.tap('#btnCancelScan');
  }
  await page.setViewportSize({ width: 568, height: 320 });
  const again = await pick('#btnChoosePhoto', null);
  await again.setFiles(photo);
  await page.tap('#btnAnimateScan');
  await page.waitForSelector('#rigModal.show');
  assert.ok(await page.locator('#btnReleaseLive').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  await page.tap('#btnReleaseLive');
  await page.waitForSelector('#rigModal.show', { state: 'hidden' });
  assert.equal(physics.getFullState().bodies[0].live.kind, 'human');
});

for (const backend of ['webgl', 'canvas']) {
  test('live preview, pose selection, release and stage reload on ' + backend, { timeout: 40000 }, async t => {
    const browser = await chromium.launch({
      channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true,
      args: backend === 'canvas' ? ['--disable-webgl'] : []
    });
    t.after(() => browser.close());
    const { server, io, physics, queue } = createStudio();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => io.close());
    const url = 'http://127.0.0.1:' + server.address().port;
    const stage = await browser.newPage();
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    for (const page of [mobile, stage]) {
      page.setDefaultTimeout(6000);
      page.on('pageerror', error => errors.push(error.message));
    }
    await stage.goto(url + '/stage');
    await mobile.goto(url + '/draw');
    await mobile.tap('#btnSkipName');
    const png = require('./figure.cjs')(0, true);
    await mobile.setInputFiles('#paperFileInput', { name: 'figure.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
    await mobile.tap('#btnAnimateScan');
    await mobile.waitForSelector('#motionCanvas:visible');
    assert.equal(await mobile.getAttribute('#motionCanvas', 'data-backend'), backend);
    await mobile.tap('#rigPause');
    assert.equal(await mobile.getAttribute('#rigPause', 'aria-pressed'), 'true');
    await mobile.tap('#rigSwitchPane');
    assert.ok(await mobile.isVisible('#motionCanvas'));
    assert.ok(await mobile.isHidden('#rigMotions'));
    assert.ok(await mobile.isHidden('#btnReleaseLive'));
    assert.equal(await mobile.locator('#formatGif, #outputFormat, #animateModal').count(), 0);
    await mobile.tap('#rigDetail');
    assert.equal(await mobile.getAttribute('#rigDetail', 'aria-pressed'), 'true');
    await mobile.tap('#rigReset');
    await mobile.tap('#rigSwitchPane');
    await mobile.tap('#rigMotions [value=wave_hello]');
    assert.equal(await mobile.getAttribute('#rigPause', 'aria-pressed'), 'false');
    const frame = () => mobile.locator('#motionCanvas').screenshot();
    const before = await frame();
    await mobile.waitForTimeout(210);
    assert.notDeepEqual(await frame(), before);
    assert.equal(physics.bodyMeta.size, 0);
    await mobile.tap('#btnReleaseLive');
    await stage.waitForSelector('.live-stage');
    await mobile.waitForSelector('#rigModal.show', { state: 'detached' });
    assert.equal(physics.getFullState().bodies[0].live.motion, 'wave_hello');
    assert.equal(queue.jobs.size, 0);
    await mobile.reload();
    await mobile.tap('#btnSkipName');
    await mobile.waitForSelector('#stageMotion:visible');
    assert.equal(await mobile.inputValue('#stageMotion'), 'wave_hello');
    const draft = await mobile.locator('#physicsCanvas').boundingBox();
    await mobile.touchscreen.tap(100, Math.round(draft.y + draft.height / 2));
    await mobile.waitForSelector('#btnAnimateMeta:enabled');
    await mobile.selectOption('#stageMotion', 'dab');
    await mobile.waitForSelector('#stageMotion:enabled');
    assert.equal(await mobile.inputValue('#motionSelect'), 'jesse_dance');
    await mobile.tap('#btnClearDraft');
    assert.equal(physics.getFullState().bodies[0].live.motion, 'dab');
    assert.equal(physics.getFullState().bodies[0].live.previous, 'wave_hello');
    await stage.reload();
    await stage.waitForSelector('.live-stage');
    assert.equal(await stage.getAttribute('.live-stage', 'data-backend'), backend);
    // A two-dot doodle must work without positioning any joints.
    const area = await mobile.locator('#physicsCanvas').boundingBox();
    const y = Math.round(area.y + area.height / 2);
    await mobile.touchscreen.tap(100, y);
    await mobile.touchscreen.tap(260, y);
    await mobile.tap('#btnAnimateMeta');
    await mobile.waitForSelector('.rig-studio[data-motion-mode="safe"] #motionCanvas:visible');
    await mobile.tap('#playKinds [value=human]');
    await mobile.waitForSelector('.rig-studio[data-motion-mode="safe"] #motionCanvas:visible');
    assert.match(await mobile.textContent('#rigMessage'), /ทั้งภาพ/);
    await mobile.tap('#rigMotions [value=jumping]');
    const still = await frame();
    await mobile.waitForTimeout(170);
    assert.notDeepEqual(await frame(), still);
    await mobile.tap('#btnReleaseLive');
    await mobile.waitForSelector('#stageMotion:visible');
    await mobile.waitForSelector('#myDancers button:nth-child(2)');
    assert.equal(physics.getFullState().bodies[1].live.motion, 'jumping');
    await mobile.tap('#myDancers button:first-child');
    assert.equal(await mobile.inputValue('#stageMotion'), 'dab');
    await mobile.selectOption('#stageMotion', 'zombie');
    await mobile.waitForSelector('#stageMotion:enabled');
    assert.deepEqual(physics.getFullState().bodies.map(b => b.live.motion), ['zombie','jumping']);
    await mobile.tap('#btnDockUndo');
    await mobile.waitForSelector('#myDancers button:nth-child(2)', { state: 'detached' });
    await mobile.tap('#btnDockUndo');
    await mobile.waitForSelector('#stageMotion', { state: 'hidden' });
    assert.equal(physics.bodyMeta.size, 0);
    // A broad head used to force whole-image motion even after choosing Human.
    const figure = (await mobile.evaluate(require('./sketchSamples.cjs'))).find(s => s.id === 'bighead');
    await mobile.setInputFiles('#paperFileInput', {
      name: 'head.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(figure.src.split(',')[1], 'base64')
    });
    await mobile.tap('#btnAnimateScan');
    await mobile.waitForSelector('#playKinds [value=human][aria-pressed=true]');
    await mobile.tap('#rigMotions [value=jesse_dance]');
    await mobile.waitForSelector('.rig-studio[data-motion-mode="parts"] #motionCanvas:visible');
    const dance = await frame();
    await mobile.tap('#rigMotions [value=wave_hello]');
    assert.equal(await mobile.textContent('#rigMotions [aria-pressed=true]'), 'โบกมือ');
    await mobile.waitForTimeout(230);
    assert.notDeepEqual(await frame(), dance);
    assert.equal(queue.jobs.size, 0);
    await mobile.tap('#btnReleaseLive');
    await mobile.waitForSelector('#stageMotion:visible');
    assert.equal(await mobile.textContent('#stageMotion option:checked'), 'โบกมือ');
    const { kind, joints } = physics.getFullState().bodies[0].live;
    assert.equal(kind, 'human');
    assert.ok(joints.head[1] > .55 && joints.r_hand[1] > joints.head[1]);
    assert.ok(joints.l_hand[1] > joints.head[1]);
    assert.deepEqual(errors, []);
  });
}

test('paper photo with uneven lighting, tiny outline breaks and dust produces a solid cutout', async t => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addScriptTag({ path: require.resolve('../public/js/paperScanner.js') });
  const samples = await page.evaluate(async () => {
    const photo = document.createElement('canvas');
    photo.width = 260;
    photo.height = 360;
    const ctx = photo.getContext('2d');
    const light = ctx.createLinearGradient(0, 0, 260, 0);
    light.addColorStop(0, '#a0a2a4');
    light.addColorStop(1, '#eeeeef');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, 260, 360);
    ctx.fillStyle = '#a53663';
    ctx.fillRect(65, 45, 130, 3);
    ctx.fillRect(65, 45, 3, 270);
    ctx.fillRect(192, 45, 3, 270);
    ctx.fillRect(65, 312, 64, 3);
    ctx.fillRect(132, 312, 63, 3);
    ctx.fillRect(12, 32, 2, 2);
    ctx.fillRect(0, 350, 10, 10);
    const scanner = new PaperScanner();
    await scanner.loadFile(await new Promise(resolve => photo.toBlob(resolve)));
    async function inspect(edge, original, seal) {
      const { dataUrl, width, height } = scanner.process(52, edge, original, seal);
      const img = new Image();
      img.src = dataUrl;
      await img.decode();
      ctx.clearRect(0, 0, 260, 360);
      ctx.drawImage(img, 0, 0);
      const pixel = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data);
      return { width, height, center: pixel(width / 2, height / 2), corner: pixel(0, 0),
        strip: Array.from({ length: 9 }, (_, i) => pixel(8 + i, height / 2)[3]) };
    }
    return [await inspect(true, false, true), await inspect(false, false, true),
      await inspect(false, false, false), await inspect(false, true, false)];
  });
  const [sticker, plain, unsealed, original] = samples;
  assert.deepEqual(plain.center, [255, 255, 255, 255]);
  assert.equal(plain.corner[3], 0);
  assert.equal(plain.width, 130 + 16);
  assert.equal(plain.height, 270 + 16);
  assert.ok(sticker.width > plain.width);
  assert.ok(sticker.strip.every(alpha => alpha >= 125));
  assert.equal(unsealed.center[3], 0);
  assert.equal(original.width, 260);
  assert.equal(original.corner[3], 255);
});

test('fish supports live poses, shuffle, reconnect and tap without joints', { timeout: 30000 }, async t => {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
  t.after(() => browser.close());
  const { server, io, physics } = createStudio();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => io.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const stage = await browser.newPage();
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  mobile.setDefaultTimeout(7000);
  stage.setDefaultTimeout(7000);
  await stage.goto(url + '/stage');
  await mobile.goto(url + '/draw');
  await mobile.tap('#btnSkipName');
  const fish = (await mobile.evaluate(require('./animalSamples.cjs'))).find(s => s.id === 'fish');
  await mobile.setInputFiles('#paperFileInput', {
    name: 'fish.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(fish.src.split(',')[1], 'base64')
  });
  await mobile.tap('#btnAnimateScan');
  await mobile.waitForSelector('#playKinds [value=water][aria-pressed=true]');
  assert.ok(await mobile.isHidden('#rigCanvas'));
  await mobile.tap('#playKinds [value=air]');
  assert.equal(await mobile.textContent('#rigMotions [value=wave_hello]'), 'กระพือปีก');
  await mobile.tap('#playKinds [value=water]');
  assert.equal(await mobile.locator('#rigModal').getByText(/GIF/).count(), 0);
  await mobile.tap('#btnReleaseLive');
  await stage.waitForSelector('.live-stage');
  await mobile.waitForSelector('#stageMotion:visible');
  assert.equal(await mobile.textContent('#stageMotion option[value=wave_hello]'), 'สะบัดหาง');
  await mobile.selectOption('#stageMotion', 'wave_hello');
  await mobile.waitForSelector('#stageMotion:enabled');
  const body = physics.getFullState().bodies[0];
  assert.equal(body.live.kind, 'water');
  assert.equal(body.live.motion, 'wave_hello');
  await mobile.selectOption('#stageMotion', 'shuffle');
  await mobile.waitForSelector('#stageMotion:enabled');
  assert.equal(await mobile.inputValue('#stageMotion'), 'shuffle');
  assert.ok(physics.getFullState().bodies[0].live.shuffle);
  // The previous connection may still be closing when the new page is ready.
  const [[reconnected]] = await Promise.all([
    once(io.of('/'), 'connection', { signal: AbortSignal.timeout(7000) }),
    mobile.reload()
  ]);
  await mobile.tap('#btnSkipName');
  await mobile.waitForSelector('#stageMotion:visible');
  assert.equal(await mobile.inputValue('#stageMotion'), 'shuffle');
  await mobile.selectOption('#stageMotion', 'jumping');
  await mobile.waitForSelector('#stageMotion:enabled');
  assert.equal(physics.getFullState().bodies[0].live.shuffle, false);
  await mobile.tap('[data-tool=grab]');
  const box = await mobile.locator('#physicsCanvas').boundingBox();
  const scale = Math.min(box.width/1600, box.height/900);
  const { x, y } = physics.getFullState().bodies[0];
  const [[tapEffect]] = await Promise.all([
    once(reconnected, 'grab:end', { signal: AbortSignal.timeout(5000) }),
    mobile.touchscreen.tap(box.x + box.width/2 + (x-800)*scale, box.y + box.height/2 + (y-450)*scale)
  ]);
  assert.ok(tapEffect.tap);
  assert.ok(physics.creatures.get(body.id).nextTapAt);
  assert.equal(physics.getFullState().bodies[0].live.motion, 'jumping');
  assert.equal(physics.activeGrabs.size, 0);
  await mobile.tap('#btnDockUndo');
  await mobile.waitForSelector('#stageMotion', { state: 'hidden' });
});
