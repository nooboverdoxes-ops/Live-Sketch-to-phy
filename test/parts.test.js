const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const SketchRig = require('../public/js/rig');
const SketchMotion = require('../public/js/motion');
const AutoMotion = require('../public/js/autoMotion');
const PlayMotion = require('../public/js/playMotion');
const skirt = require('./skirt.cjs');

// Exercise the real mask builder without browser dependencies. Only store
// ImageData here. sketchTrials.cjs checks the rasterized result on each backend.
class Pixels {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}
const LiveRenderer = vm.runInNewContext(
  fs.readFileSync(require.resolve('../public/js/humanParts'), 'utf8') + '\n' +
  fs.readFileSync(require.resolve('../public/js/liveRenderer'), 'utf8') + '\nLiveRenderer',
  { SketchRig, SketchMotion, AutoMotion, PlayMotion, ImageData: Pixels,
    document: { createElement: () => ({
      getContext() { return this; },
      drawImage(image) { this.pixels = image; },
      getImageData() { return this.pixels; },
      putImageData(pixels) { this.pixels = pixels; }
    }) } }
);

function previewRenderer() {
  return new LiveRenderer({ dataset: {}, getContext: () => null });
}

function character(edited, collar = false) {
  const pixels = skirt(collar);
  const { width, height } = pixels;
  const drawing = LiveRenderer.prepareImage(pixels);
  const { analysis } = drawing;
  LiveRenderer.prepareRig(drawing);
  const { bounds, joints } = analysis;
  if (edited) {
    joints.hip[1] = .49;
    joints.r_hip[1] = joints.l_hip[1] = .53;
    joints.r_shoulder = [89 / width, 129 / height];
  }
  if (collar) for (const [key, [x, y]] of Object.entries(skirt.collar)) {
    joints[key] = [(bounds.left + x) / width, (bounds.top + y) / height];
  }
  assert.equal(SketchRig.issue(joints), '');
  const renderer = previewRenderer();
  renderer.addPrepared('preview', drawing, joints);
  const item = renderer.items.get('preview');
  assert.equal(item.mode, 'parts');
  const layers = renderer.humanParts(item);
  const byBone = key => layers.find(p => (p.offsetA ?? p.offset) ===
    SketchRig.bones.findIndex(([, b]) => b === key) * 9);
  return { item, pixels, byBone, layers, renderer };
}

test('preview reuses the scan but rebuilds masks for edited joints and a new drawing', t => {
  const analyze = t.mock.method(SketchRig, 'analyze');
  const classify = t.mock.method(AutoMotion, 'classify');
  const renderer = previewRenderer();
  const drawing = LiveRenderer.prepareImage(skirt());
  LiveRenderer.prepareRig(drawing);
  const { joints } = drawing.analysis;
  const read = t.mock.method(drawing.source, 'getImageData');
  const update = (points, kind) => {
    renderer.addPrepared('preview', drawing, points, kind);
    return renderer.items.get('preview');
  };
  const initial = update(joints);
  const original = renderer.humanParts(initial);
  const edited = update({ ...joints, r_shoulder: [89 / 240, 129 / 360] });
  const changed = renderer.humanParts(edited);
  assert.equal(edited.rest.r_shoulder[1], 129);
  assert.notEqual(initial.rest.r_shoulder[1], 129);
  assert.notDeepEqual(changed.find(p => p.isArmLimb).canvas.pixels.data,
    original.find(p => p.isArmLimb).canvas.pixels.data);
  assert.notEqual(update(joints, 'air').source, drawing.source);
  assert.equal(update(joints).source, drawing.source);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(analyze.mock.callCount(), 1);
  assert.equal(classify.mock.callCount(), 1);

  const next = skirt(true);
  renderer.add('preview', next, joints);
  assert.equal(analyze.mock.callCount(), 2);
  assert.equal(renderer.items.get('preview').source.pixels, next);
});

function ink(part, x, y) {
  x -= part.x0;
  y -= part.y0;
  if (x < 0 || x >= part.cw || y < 0 || y >= part.ch) return 0;
  return part.canvas.pixels.data[(y * part.cw + x) * 4 + 3];
}

for (const edited of [false, true]) {
  test('flared skirt and lowered hands keep their source pixels with ' + (edited ? 'edited' : 'automatic') + ' joints', () => {
    const { item, layers, byBone, pixels } = character(edited);
    assert.equal(layers.length, 6);
    assert.ok(item.rest.r_shoulder[1] < 145, 'shoulder must be above the elbow');
    if (edited) assert.equal(item.rest.r_shoulder[1], 129);
    const torso = byBone('torso');
    for (const side of ['r', 'l']) {
      const arm = byBone(side + '_elbow');
      assert.ok(layers.indexOf(arm) > layers.indexOf(byBone('crown')));
      const [x, y] = item.rest[side + '_shoulder'].map(Math.round);
      assert.ok(ink(arm, x, y) && ink(torso, x, y), 'shared shoulder patch');
      const leg = byBone(side + '_knee');
      assert.ok(leg.hipSplit > 260, 'ignore the one-row crease above the hem');
      assert.ok(ink(torso, side === 'r' ? 59 : 181, 254));
    }
    for (let y = 0; y < pixels.height; y++) for (let x = 0; x < pixels.width; x++) {
      const i = 4 * (y * pixels.width + x);
      if (!pixels.data[i + 3]) continue;
      if (!layers.some(p => ink(p, x, y))) assert.fail('unassigned ink at ' + [x, y]);
      if (pixels.data[i] === 230 || pixels.data[i + 1] === 197) {
        assert.ok(ink(byBone(x < 120 ? 'r_elbow' : 'l_elbow'), x, y));
        assert.equal(ink(torso, x, y), 0, 'hand left behind at waist');
      }
    }
  });
}

test('the shirt supports the full collar even where the arm rotates away', () => {
  const { byBone } = character(true, true);
  const shirt = byBone('torso');
  for (let y = 109; y <= 125; y++) for (let x = 93; x <= 103; x++) {
    assert.equal(ink(shirt, x, y), 255, 'unsupported collar at ' + [x, y]);
  }
  assert.equal(ink(shirt, 148, 111), 255, 'upper sleeve tip stays on the shirt');
  assert.equal(ink(byBone('crown'), 148, 111), 0, 'head must not carry the sleeve tip');
  assert.equal(ink(shirt, 76, 172), 0, 'sleeve should move with the arm');
});

test('elbow bends preserve arm length and mesh orientation throughout all six motions', () => {
  const { item, layers, renderer } = character(true);
  const { rest, face } = item;
  for (const name of SketchRig.motions) for (let k = 0; k < 32; k++) {
    const t = k * SketchMotion.cycle(name) / 32;
    const { points, matrices } = SketchMotion.pose(rest, name, t, 341, null, face);
    for (const [a, b] of SketchRig.bones) {
      const length = p => Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1]);
      assert.ok(Math.abs(length(points) - length(rest)) < 1e-6);
    }
    for (const arm of layers.filter(p => p.isArmLimb)) {
      renderer.deformLimb(arm, matrices);
      const { indices, glVerts: v } = arm;
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i] * 4, b = indices[i + 1] * 4, c = indices[i + 2] * 4;
        const det = (v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[c] - v[a]) * (v[b + 1] - v[a + 1]);
        assert.ok(det > 0, name + ' folded arm at ' + t);
      }
    }
  }
});
