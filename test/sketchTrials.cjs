// Run with node --test test/sketchTrials.cjs. Checks visibility, not anatomy.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { chromium } = require('playwright-core');
const { PNG } = require('pngjs');
const { createStudio } = require('../server');
const skirt = require('./skirt.cjs');
const samples = require('./sketchSamples.cjs');
const animals = require('./animalSamples.cjs');

async function checkFrames(drawings) {
  // A slit through the shoulder can still leave the silhouette connected.
  // Sample in the moving drawing's coordinates using the preview transform.
  function checkShoulders({ rest, bounds, face }, motion, time, data, collar) {
    const h = bounds.bottom - bounds.top + 1;
    const scale = 161 / Math.max(h, bounds.right - bounds.left + 1);
    const { points, matrices: m } = SketchMotion.pose(rest, motion, time, h, null, face);
    const cx = (bounds.left + bounds.right) / 2;
    const cy = (bounds.top + bounds.bottom) / 2;
    function covered(x, y) {
      const px = Math.floor(120 + scale * (x - cx));
      const py = Math.floor(127 + scale * (y - cy));
      return data[4*(py*240 + px)+3] > 125;
    }
    if (collar) {
      // Follow the solid corner of the shirt when the head tilts away.
      for (let dx = -23; dx <= -15; dx++) for (let dy = -4; dy <= 9; dy++) {
        const x = rest.head[0] + dx, y = rest.head[1] + dy;
        if (!covered(m[0]*x + m[3]*y + m[6], m[1]*x + m[4]*y + m[7])) return 'collar gap';
      }
      return;
    }
    for (const side of ['r', 'l']) {
      const [sx, sy] = points[side + '_shoulder'];
      const [ex, ey] = points[side + '_elbow'];
      const dx = ex-sx, dy = ey-sy, length = Math.hypot(dx,dy);
      for (let step = 0; step <= 10; step++) {
        for (let k = -3; k <= 3; k++) {
          const offset = k*h*.004 / length;
          if (!covered(sx + step*dx/10 - dy*offset, sy + step*dy/10 + dx*offset)) return 'shoulder gap';
        }
      }
    }
  }

  // A folded thigh can still look like one connected silhouette. Check
  // winding in the actual vertices sent to WebGL or drawn on Canvas.
  function checkThighs(renderer, item) {
    for (const side of ['r', 'l']) {
      const knee = SketchRig.bones.findIndex(([, end]) => end === side + '_knee');
      const leg = item.layers?.find(part => part.offsetA === knee * 9);
      if (!leg) return side + ' missing leg';
      const { indices, gyArr, glVerts, dxArr, dyArr, jy } = leg;
      const x = i => renderer.gl ? glVerts[i*4] : dxArr[i];
      const y = i => renderer.gl ? glVerts[i*4+1] : dyArr[i];
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i], b = indices[i+1], c = indices[i+2];
        if (gyArr[a] > jy) continue;
        const area = (x(b)-x(a))*(y(c)-y(a)) - (y(b)-y(a))*(x(c)-x(a));
        if (!(area > 0)) return side + ' folded thigh';
      }
    }
  }

  // A joint can stay connected while the sleeve folds back on itself.
  // Check the actual deformed arm mesh in both rendering paths.
  function checkSleeves(renderer, item) {
    for (const part of item.layers.filter(p => p.isArmLimb)) {
      if (!part.shoulder) return 'unbound shoulder';
      const { indices, glVerts, dxArr, dyArr } = part;
      const x = i => renderer.gl ? glVerts[4*i] : dxArr[i];
      const y = i => renderer.gl ? glVerts[4*i+1] : dyArr[i];
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i], b = indices[i+1], c = indices[i+2];
        const area = (x(b)-x(a))*(y(c)-y(a)) - (y(b)-y(a))*(x(c)-x(a));
        if (!(area > 0)) return 'folded sleeve';
      }
    }
  }

  // Detect a separated arm even if every pixel stays inside the frame.
  function connectedFraction(data) {
    const queue = new Int32Array(240 * 240);
    let total = 0, largest = 0;
    for (let i = 0; i < queue.length; i++) {
      if (data[4*i+3] < 100) continue;
      let count = 1;
      queue[0] = i;
      data[4*i+3] = 0;
      for (let k = 0; k < count; k++) {
        const p = queue[k];
        for (const offset of [-241, -240, -239, -1, 1, 239, 240, 241]) {
          const j = p + offset;
          if (Math.abs(j % 240 - p % 240) <= 1 && data[4*j+3] >= 100) {
            queue[count++] = j;
            data[4*j+3] = 0;
          }
        }
      }
      total += count;
      largest = Math.max(largest, count);
    }
    return largest / Math.max(1, total);
  }
  const scanner = new PaperScanner();
  const canvas = document.createElement('canvas');
  const copy = document.createElement('canvas');
  canvas.width = canvas.height = copy.width = copy.height = 240;
  const renderer = new LiveRenderer(canvas);
  const context = copy.getContext('2d', { willReadFrequently: true });
  const failures = [];
  let frames = 0;
  for (const { id, src, collar } of drawings) {
    await scanner.loadFile(await (await fetch(src)).blob());
    const scan = collar ? scanner.process(52, false, false, false) : scanner.process();
    if (id === 'blank' || !scan) {
      if (Boolean(scan) !== (id !== 'blank')) failures.push([id, 'wrong blank detection']);
      continue;
    }
    const img = new Image();
    img.src = scan.dataUrl;
    await img.decode();
    const drawing = LiveRenderer.prepareImage(img);
    const { pixels, analysis } = drawing;
    const suggested = LiveRenderer.prepareRig(drawing);
    const { joints } = analysis;
    if (collar) for (const [key, [x, y]] of Object.entries(collar)) {
      joints[key] = [(analysis.bounds.left + x) / img.width, (analysis.bounds.top + y) / img.height];
    }
    if (id === 'standing') {
      if (suggested !== 'human') failures.push([id, suggested]);
      if (analysis.bounds.right-analysis.bounds.left > 200) failures.push([id, 'page edge']);
      for (const side of ['r','l']) {
        if (joints[side+'_hand'][1] <= joints.hip[1]) failures.push([id, side, 'hand too high']);
      }
    }
    if (id === 'bighead' && suggested !== 'human') failures.push([id, suggested]);
    if (id === 'fish' && suggested !== 'water') failures.push([id, suggested]);
    if (id === 'bird' && suggested !== 'air') failures.push([id, suggested]);
    const issue = SketchRig.issue(joints);
    if (issue) failures.push([id, issue]);
    if (id === 'broad') {
      // The fixture has straight legs with wide thighs. Their axes should
      // pass through the center of the observed runs from knee to ankle.
      const rest = SketchMotion.bind(joints, img.width, img.height);
      for (const side of ['r','l']) {
        const [hx, hy] = rest[side+'_hip'], [fx, fy] = rest[side+'_foot'];
        const [kx, ky] = rest[side+'_knee'];
        const sign = side === 'r' ? -1 : 1;
        const middle = Math.floor(rest.hip[0]);
        for (let y = Math.floor(ky); y <= fy; y += 4) {
          const filled = x => x >= 0 && x < img.width && pixels.data[(y*img.width+x)*4+3] >= 26;
          let x = middle;
          while (x >= 0 && x < img.width && !filled(x)) x += sign;
          const start = x;
          while (filled(x)) x += sign;
          const mid = (start + x + 1 - sign)/2;
          const axis = hx + (fx-hx)*(y+.5-hy)/(fy-hy);
          if (Math.abs(axis-mid) > 2 || (y === Math.floor(ky) && Math.abs(kx-mid) > 2)) {
            failures.push([id, side, 'off-center leg', y]);
            break;
          }
        }
      }
    }
    if (id === 'skirt') {
      // Keep the hands below a manually raised waist. Moving the pelvis
      // must not truncate the arms or leave stationary copies of the hands.
      joints.hip[1] = .49;
      joints.r_hip[1] = joints.l_hip[1] = .53;
    }
    const checkLimbs = ['broad', 'bighead', 'standing', 'skirt', 'collar'].includes(id);
    if (collar) renderer.addPrepared(id, drawing, joints);
    else renderer.add(id, img, joints, checkLimbs ? 'human' : suggested);
    if (checkLimbs && renderer.items.get(id).mode === 'safe') failures.push([id, 'lost limbs']);
    for (const motion of SketchRig.motions) {
      for (let k = 0; k < 12; k++) {
        renderer.begin();
        const time = k * SketchMotion.cycle(motion) / 12;
        renderer.draw(id, motion, time, 120, 127, 161);
        context.clearRect(0, 0, 240, 240);
        context.drawImage(canvas, 0, 0);
        const { data } = context.getImageData(0, 0, 240, 240);
        let visible = false, edge = false;
        for (let i = 3; i < data.length; i += 4) {
          if (data[i] <= 25) continue;
          visible = true;
          const j = i >> 2;
          if (j % 240 === 0 || j % 240 === 239 || j < 240 || j >= 239 * 240) edge = true;
        }
        if (!visible || edge) failures.push([id, motion, k, visible ? 'edge' : 'blank']);
        if (id === 'skirt') {
          let red = 0, green = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] < 128) continue;
            if (data[i] > 190 && data[i + 1] < 80) red++;
            if (data[i + 1] > 150 && data[i] < 80 && data[i + 2] < 100) green++;
          }
          // Each palm projects to about 150 pixels at this preview scale.
          if (Math.min(red, green) < 100) failures.push([id, motion, k, 'hidden hand', red, green]);
        }
        if (id === 'broad' || collar) {
          const issue = checkShoulders(renderer.items.get(id), motion, time, data, collar);
          if (issue) failures.push([id, motion, k, issue]);
        }
        if (checkLimbs) {
          if (id === 'standing') {
            const problem = checkSleeves(renderer, renderer.items.get(id));
            if (problem) failures.push([id, motion, k, problem]);
          }
          if (renderer.items.get(id).layers?.filter(p => p.limb).length !== 4) {
            failures.push([id, motion, k, 'missing limb']);
          }
          const issue = checkThighs(renderer, renderer.items.get(id));
          if (issue) failures.push([id, motion, k, issue]);
          if (connectedFraction(data) < .999) failures.push([id, motion, k, 'separated']);
        }
        frames++;
      }
    }
    renderer.remove(id);
  }
  return { backend: canvas.dataset.backend, frames, failures };
}

for (const backend of ['webgl', 'canvas']) {
  test('paper scan and six live motions across childlike sketches on ' + backend, async t => {
    const browser = await chromium.launch({
      channel: process.env.BROWSER_CHANNEL || 'msedge',
      args: backend === 'canvas' ? ['--disable-webgl'] : []
    });
    t.after(() => browser.close());
    const { server, io } = createStudio();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => io.close());
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:' + server.address().port + '/draw');
    const drawings = [...await page.evaluate(samples), ...await page.evaluate(animals)];
    drawings.push({ id: 'skirt', src: 'data:image/png;base64,' + PNG.sync.write(skirt()).toString('base64') });
    drawings.push({ id: 'collar', collar: skirt.collar, src: 'data:image/png;base64,' + PNG.sync.write(skirt(true)).toString('base64') });
    drawings.push(await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 220;
      canvas.height = 400;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 220, 400);
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#bb3366';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(110, 89, 60, 0, 2*Math.PI);
      ctx.stroke();
      ctx.stroke(new Path2D('M110 149V163 M72 163H148V284H72Z M72 166L20 246L34 257L72 204 M148 166L200 246L186 257L148 204 M72 284L51 373H72L106 284 M148 284L169 373H148L114 284'));
      return { id: 'broad', src: canvas.toDataURL() };
    }));
    const result = await page.evaluate(checkFrames, drawings);
    assert.equal(result.backend, backend);
    assert.deepEqual(result.failures, []);
    assert.equal(result.frames, (drawings.length - 1) * 6 * 12);
  });
}
