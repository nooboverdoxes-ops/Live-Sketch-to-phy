const { test } = require('node:test');
const assert = require('node:assert/strict');
const rig = require('../public/js/rig');
const motion = require('../public/js/motion');
const figure = require('./figure.cjs');

test('auto rig follows the silhouette, including off-centre drawings', () => {
  const a = rig.analyze(figure(-20));
  const b = rig.analyze(figure(20));
  assert.equal(a.uncertain, false);
  assert.equal(rig.issue(a.joints), '');
  assert.equal(Object.keys(a.joints).length, 16);
  for (const key of rig.keys) {
    assert.ok(Math.abs((b.joints[key][0] - a.joints[key][0]) * 280 - 40) < 1);
  }
  assert.ok(Math.abs(a.joints.r_hand[0] * 280 - 25) < 10);
  assert.ok(Math.abs(a.joints.l_foot[1] * 320 - 285) < 10);
});

test('simple handles carry adjacent joints, detailed handles move independently and crossed limbs are flagged', () => {
  const { joints } = rig.analyze(figure());
  const before = joints.r_elbow;
  rig.move(joints, 'r_hand', [0.2, 0.3], false);
  assert.notDeepEqual(before, joints.r_elbow);
  const after = joints.r_elbow;
  rig.move(joints, 'r_hand', [0.96, 0.3], true);
  assert.deepEqual(after, joints.r_elbow);
  assert.ok(rig.issue(joints));
  assert.ok(rig.issue({ ...joints, hip: [NaN, 0] }));
});

test('all six motions preserve bone length and produce distinct animated poses', () => {
  const { joints } = rig.analyze(figure());
  const rest = motion.bind(joints, 280, 320);
  const poses = new Set();
  const distance = (p, a, b) => Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1]);
  for (const name of rig.motions) {
    const initial = motion.pose(rest, name, 0, 275);
    const next = motion.pose(rest, name, 0.43, 275);
    poses.add(JSON.stringify(next.points));
    assert.notDeepEqual(initial.points, next.points);
    for (const [a, b] of rig.bones) {
      assert.ok(Math.abs(distance(rest, a, b) - distance(next.points, a, b)) < 1e-6);
    }
  }
  assert.equal(poses.size, 6);
});

test('motion change starts at the old pose and reaches the new one without changing bone length', () => {
  const { joints } = rig.analyze(figure());
  const rest = motion.bind(joints, 280, 320);
  const oldPose = motion.pose(rest, 'wave_hello', 1, 275);
  const newPose = motion.pose(rest, 'dab', 1, 275);
  for (const elapsed of [0, 0.16, 0.32]) {
    const mixed = motion.pose(rest, 'dab', 1, 275, { previous: 'wave_hello', elapsed });
    for (const [a, b] of rig.bones) {
      const length = p => Math.hypot(p[a][0] - p[b][0], p[a][1] - p[b][1]);
      assert.ok(Math.abs(length(rest) - length(mixed.points)) < 1e-6);
    }
    if (elapsed === 0.16) continue;
    const expected = elapsed === 0 ? oldPose : newPose;
    for (const key of rig.keys) {
      assert.ok(mixed.points[key].every((v, i) => Math.abs(v - expected.points[key][i]) < 1e-6));
    }
  }
});

test('the hand keeps turning in the same direction across the 180 degree transition boundary', () => {
  const rest = motion.bind(rig.analyze(figure()).joints, 280, 320);
  const elbow = rest.r_elbow, hand = rest.r_hand;
  const length = Math.hypot(hand[0] - elbow[0], hand[1] - elbow[1]);
  let last;
  for (let frame = 0; frame <= 32; frame++) {
    const elapsed = frame / 100;
    const { points } = motion.pose(rest, 'jumping', .85 + elapsed, 275, { previous: 'wave_hello', elapsed });
    const [x, y] = points.r_hand;
    if (last) assert.ok(Math.hypot(x - last[0], y - last[1]) < length * .5, 'hand jumped at ' + elapsed);
    last = [x, y];
  }
});

test('dance steps keep knees near the leg axis and waving preserves each foot angle', () => {
  const rest = motion.bind(rig.analyze(figure()).joints, 280, 320);
  const angle = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
  const wave = motion.pose(rest, 'wave_hello', .2, 275).points;
  for (const side of ['r', 'l']) {
    const hip = side + '_hip', knee = side + '_knee', foot = side + '_foot';
    assert.ok(Math.abs(angle(wave[hip], wave[foot]) - angle(rest[hip], rest[foot])) < 1e-5);
    for (let step = 0; step < 48; step++) {
      const { points } = motion.pose(rest, 'jesse_dance', motion.cycle('jesse_dance') * step/48, 275);
      const bend = angle(points[hip], points[knee]) - angle(points[knee], points[foot]);
      assert.ok(Math.abs(bend) <= 12, 'unexpected dance knee bend ' + bend);
    }
  }
});
