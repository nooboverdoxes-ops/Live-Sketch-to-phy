// Planar skeletal motion. Bone lengths come from the actual drawing in pixels.
const SketchMotion = (() => {
  const rig = typeof module === 'undefined' ? SketchRig : require('./rig');
  const rad = Math.PI / 180;
  const rate = { jesse_dance: 0.86, wave_hello: 0.62, jumping: 0.78, jumping_jacks: 0.85, dab: 0.52, zombie: 0.51 };

  function pose(rest, motion, seconds, height, transition) {
    const phase = seconds * rate[motion] * Math.PI * 2;
    const swing = Math.sin(phase), beat = Math.cos(phase);
    const open = (1 - beat) / 2;
    const leap = Math.max(0, 1 - ((open - 1) / 0.64) ** 2);
    const dab = Math.min(1, open * 2) ** 2;
    let dx = 0, dy = 0, lean = 0, nod = 0;
    switch (motion) {
      case 'jesse_dance':
        dx = 0.046 * swing;
        dy = 0.025 * Math.sin(phase * 2);
        lean = -13 * swing;
        nod = 8 * Math.cos(phase * 2);
        break;
      case 'wave_hello':
        lean = 4 * swing; nod = 6 + 3 * beat; dy = 0.012 * beat;
        break;
      case 'jumping':
        dy = 0.05 * Math.sin(phase) ** 2 - 0.155 * leap;
        lean = 5 * (1 - leap); nod = 4 * swing;
        break;
      case 'jumping_jacks':
        dy = -0.08 * swing ** 2; nod = 4 * beat;
        break;
      case 'dab':
        lean = 22 * dab; nod = 22 * dab; dx = -0.034 * dab; dy = 0.033 * dab;
        break;
      case 'zombie':
        dx = 0.025 * swing; lean = -8 + 7 * swing; nod = -14 + 5 * beat; dy = 0.022 * Math.cos(phase * 2);
        break;
    }

    // Arm angles start at the outward horizontal. Leg angles start pointing down.
    const angle = { torso: lean, head: lean, crown: lean + nod };
    for (const s of ['r', 'l']) {
      const sign = s === 'r' ? -1 : 1;
      const stride = sign * swing;
      const hip = rest[s + '_hip'], knee = rest[s + '_knee'], foot = rest[s + '_foot'];
      const legAngle = (a, b) => Math.atan2(sign * (b[0] - a[0]), b[1] - a[1]) / rad;
      // Active steps start from the drawing's stance, with room for a kick.
      const stance = Math.max(0, Math.min(24, legAngle(hip, foot)));
      let upper, lower, thigh, shin;
      switch (motion) {
        case 'wave_hello':
          upper = sign < 0 ? -34 + 6 * swing : 65 + 4 * beat;
          lower = sign < 0 ? -85 + 34 * Math.sin(phase * 3) : 77;
          thigh = legAngle(hip, knee); shin = legAngle(knee, foot);
          break;
        case 'jumping':
          upper = 62 - 111 * leap; lower = 76 - 150 * leap;
          thigh = stance + 4 + 12 * swing ** 2;
          shin = stance - 3 - 10 * leap - 12 * swing ** 2;
          break;
        case 'jumping_jacks':
          upper = 74 - 134 * open; lower = 80 - 151 * open;
          thigh = stance * .45 + 22 * open; shin = thigh - 4 * swing ** 2;
          break;
        case 'dab':
          upper = 56 - (sign < 0 ? 66 : 85) * dab;
          lower = 60 - (sign < 0 ? 193 : 95) * dab;
          thigh = stance + (sign < 0 ? 16 : 3) * dab;
          shin = stance + (sign < 0 ? -12 : 7) * dab;
          break;
        case 'zombie':
          upper = 19 + 12 * stride; lower = -26 + 13 * Math.sin(phase + sign);
          thigh = stance + 12 * stride; shin = stance + 10 * stride - 12 * Math.max(0, sign * beat);
          break;
        default:
          upper = 12 + 42 * stride; lower = -38 + 45 * stride + 9 * Math.cos(phase * 2);
          thigh = stance + 4 - 6 * stride;
          shin = stance - 3 - 8 * stride - 3 * Math.cos(phase * 2);
      }
      angle[s + '_shoulder'] = lean;
      angle[s + '_hip'] = lean;
      angle[s + '_elbow'] = sign === 1 ? upper : 180 - upper;
      angle[s + '_hand'] = sign === 1 ? lower : 180 - lower;
      angle[s + '_knee'] = 90 - sign * thigh;
      angle[s + '_foot'] = 90 - sign * shin;
    }

    const points = { hip: [rest.hip[0] + dx * height, rest.hip[1] + dy * height] };
    // Interpolate angles through their shortest arc, keeping each link rigid.
    const previous = transition && pose(rest, transition.previous, seconds, height).points;
    const t = transition ? Math.max(0, Math.min(1, transition.elapsed / 0.32)) : 1;
    const blend = t * t * (3 - 2 * t);
    if (previous) {
      points.hip = points.hip.map((v, i) => previous.hip[i] * (1 - blend) + v * blend);
    }
    const matrices = new Float32Array(rig.bones.length * 9);
    rig.bones.forEach(([a, b], i) => {
      const [x, y] = rest[a];
      const vx = rest[b][0] - x, vy = rest[b][1] - y;
      const [px, py] = points[a];
      const limb = /_(elbow|hand|knee|foot)$/.test(b);
      const restAngle = Math.atan2(vy, vx);
      let rotation = angle[b] * rad - (limb ? restAngle : 0);
      if (previous) {
        const before = Math.atan2(previous[b][1] - previous[a][1], previous[b][0] - previous[a][0]) - restAngle;
        const delta = rotation - before;
        rotation = before + blend * Math.atan2(Math.sin(delta), Math.cos(delta));
      }
      const c = Math.cos(rotation), s = Math.sin(rotation);
      points[b] = [px + c * vx - s * vy, py + s * vx + c * vy];
      matrices.set([c, s, 0, -s, c, 0, px - c * x + s * y, py - s * x - c * y, 1], i * 9);
    });
    return { matrices, points };
  }

  function bind(joints, width, height) {
    return Object.fromEntries(rig.keys.map(key => [key, [joints[key][0] * width, joints[key][1] * height]]));
  }
  return { pose, bind, cycle: name => 1 / rate[name] };
})();
if (typeof module !== 'undefined') module.exports = SketchMotion;
