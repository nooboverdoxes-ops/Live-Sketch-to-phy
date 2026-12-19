const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PNG } = require('pngjs');
const auto = require('../public/js/autoMotion');
const rig = require('../public/js/rig');
const motion = require('../public/js/motion');

function shape(contains) {
  const img = new PNG({ width: 160, height: 200 });
  img.data.fill(0);
  for (let y = 0; y < 200; y++) for (let x = 0; x < 160; x++) {
    if (contains(x - 80, y)) img.data[(y * 160 + x) * 4 + 3] = 255;
  }
  return img;
}

test('large head, narrow lines, dots, blobs, and unrelated marks never need a skeleton', () => {
  const classify = image => auto.classify(image, rig.analyze(image));
  const bigHead = shape((x,y) => Math.hypot(x,y-65) < 63 || (Math.abs(x) < 34 && y > 106 && y < 185));
  assert.equal(classify(bigHead), 'chibi');
  assert.equal(classify(shape((x,y) => y === 78)), 'safe');
  assert.equal(classify(shape((x,y) => x === 0 && y === 80)), 'safe');
  assert.equal(classify(shape((x,y) => Math.hypot(x,y-80) < 60)), 'soft');
  assert.equal(classify(shape((x,y) => (x*y) % 347 === 5 || x === y-100)), 'safe');
  assert.equal(classify(require('./figure.cjs')()), 'full');
});

test('whole picture transforms preserve orientation and chibi proportions through every motion', () => {
  const bounds = { left: 0, right: 120, top: 0, bottom: 240 };
  for (const mode of ['safe', 'soft', 'chibi']) for (const name of rig.motions) {
    for (let i = 0; i < 60; i++) {
      const m = auto.whole(bounds, mode, name, i / 30);
      assert.ok(Math.abs(m[0]*m[4] - m[1]*m[3] - 1) < 1e-6);
      if (mode !== 'soft') assert.ok(Math.abs(Math.hypot(m[0],m[1]) - 1) < 1e-6);
    }
  }
});

test('mesh check rejects inversions and stretching and falls back when reduced movement also fails', () => {
  const mesh = { vertices: [0,0,0,0,0, 1,0,0,0,0, 0,1,0,0,0], indices: [0,1,2] };
  const matrix = scale => [scale,0,0,0,1,0,0,0,1];
  assert.ok(auto.quality(mesh, matrix(1)));
  assert.equal(auto.quality(mesh, matrix(-1)), false);
  assert.equal(auto.quality(mesh, matrix(12)), false);
  for (const [scale, expected] of [[1,'full'],[5,'gentle'],[30,'safe']]) {
    const item = { mesh, bounds: { top:0, bottom:1 }, checked: new Map(), mode:'full' };
    const engine = { cycle: motion.cycle, pose: () => ({ matrices: matrix(scale) }) };
    assert.equal(auto.choose(item, 'dab', engine), expected);
  }
});
