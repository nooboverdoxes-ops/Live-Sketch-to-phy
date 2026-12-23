const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const Matter = require('matter-js');
const { io } = require('socket.io-client');
const { PNG } = require('pngjs');
const { createStudio } = require('../server');
const { PhysicsWorld } = require('../physics/world');

const strokes = [{ points: [{ x: 200, y: 200 }, { x: 1000, y: 600 }] }];
const png = new PNG({ width: 80, height: 80 });
png.data.fill(255);
const payload = { imageDataUrl: 'data:image/png;base64,' + PNG.sync.write(png).toString('base64'), motion: 'dab' };
const fakeGif = Buffer.from('GIF89a');

function event(socket, name, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Missing event: ' + name)), 3000);
    function handler(value) {
      if (!predicate(value)) return;
      socket.off(name, handler);
      clearTimeout(timer);
      resolve(value);
    }
    socket.on(name, handler);
  });
}
const state = (s, status) => event(s, 'character:state', data => data.status === status);
async function fixture(t, options = {}) {
  const app = createStudio({ render: async () => fakeGif, ...options });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const url = 'http://127.0.0.1:' + app.server.address().port;
  const clients = [];
  t.after(async () => {
    for (const s of clients) s.close();
    await app.io.close();
  });
  const connect = async (letter, role = 'ipad') => {
    const s = io(url, { auth: { session: letter.repeat(32) }, transports: ['websocket'], reconnection: false });
    clients.push(s);
    const initial = await event(s, 'character:state');
    s.emit('client:profile', { role, name: letter });
    const permissions = await event(s, 'world:permissions');
    return { s, initial, permissions };
  };
  return { ...app, connect, url };
}

test('QR uses a hotspot before school Wi-Fi, accepts only active addresses and handles offline mode', async t => {
  const ipv4 = address => ({ family: 'IPv4', internal: false, address });
  const adapters = {
    'Wi-Fi': [ipv4('10.10.4.18')],
    'Ethernet': [ipv4('169.254.1.10')],
    'Local Area Connection* 12': [ipv4('192.168.137.1')]
  };
  const { url, server } = await fixture(t, { networkInterfaces: () => adapters });
  const info = async (ip = '') => (await fetch(url+'/api/info?ip='+encodeURIComponent(ip))).json();
  const hotspot = await info();
  assert.equal(hotspot.drawUrl, 'http://192.168.137.1:'+server.address().port+'/draw');
  assert.equal(hotspot.networks.length, 2);
  assert.equal((await info('example.com')).ip, hotspot.ip);
  const wifi = await info('10.10.4.18');
  assert.equal(wifi.ip, '10.10.4.18');
  assert.notEqual(hotspot.qrDataUrl, wifi.qrDataUrl);
  delete adapters['Local Area Connection* 12'];
  assert.equal((await info(hotspot.ip)).ip, wifi.ip);
  delete adapters['Wi-Fi'];
  assert.equal((await info()).qrDataUrl, null);
});

test('ten concurrent drawers can all publish while the stage keeps the latest eight dancers', async t => {
  const { url, connect, physics } = await fixture(t);
  const { s: stage } = await connect('f', 'stage');
  const users = await Promise.all(Array.from('0123456789', key => connect(key)));
  const image = require('./figure.cjs')();
  const imageDataUrl = 'data:image/png;base64,' + PNG.sync.write(image).toString('base64');
  const { joints } = require('../public/js/rig').analyze(image);
  const seen = new Set();
  stage.on('body:added', ({ body }) => seen.add(body.id));
  const last = event(stage, 'body:added', () => seen.size === users.length);
  const receipts = await Promise.all(users.map(({ s }) => s.timeout(5000).emitWithAck('character:live', {
    imageDataUrl, joints, motion: 'jumping', kind: 'human', requestId: 'a'.repeat(32)
  })));
  await last;
  assert.ok(receipts.every(r => r.ok && seen.has(r.id)));
  assert.equal(physics.bodyMeta.size, 8);
  const { clients } = await (await fetch(url+'/api/info')).json();
  assert.equal(clients.ipads, 10);
  assert.equal(clients.stages, 1);
});

test('one scale preserves the drawing, edge positions stay inside and invalid coordinates are rejected', () => {
  const world = new PhysicsWorld();
  const { body } = world.addCreature({ strokes });
  assert.deepEqual([body.width, body.height], [320, 160]);
  assert.equal(world.addCreature({ strokes: [{ points: [{ x: 50, y: -500 }] }] }), null);
  assert.equal(world.addCreature({ strokes: [null] }), null);
  const dot = world.addCreature({ strokes: [{ points: [{ x: 0, y: 0 }] }] }).body;
  assert.equal(dot.x, dot.width / 2);
  assert.equal(dot.y, dot.height / 2);
});

test('rotated grab stays under the pointer and removal frees every constraint and undo entry', () => {
  const world = new PhysicsWorld();
  const pet = world.addCreature({ strokes, ownerId: 'a' }).body;
  Matter.Body.setAngle(world.bodyMeta.get(pet.id).body, Math.PI / 2);
  for (const user of ['a', 'b']) {
    assert.ok(world.startGrab(user, 640, 400));
    const constraint = world.activeGrabs.get(user).constraint;
    assert.deepEqual(Matter.Constraint.pointAWorld(constraint), constraint.pointB);
  }
  assert.equal(world.eraseAt(600, 400, 15, 'b').removedBodies.length, 0);
  assert.equal(world.eraseAt(600, 400, 15, 'a').removedBodies.length, 1);
  assert.equal(world.activeGrabs.size + world.world.constraints.length + world.undoStack.length, 0);
});

test('a sudden drag and release cannot throw a character through the walls', () => {
  const world = new PhysicsWorld();
  const { body } = world.addCreature({ strokes: [{ points: [{ x: 100, y: 120 }] }] });
  world.startGrab('a', body.x, body.y);
  world.moveGrab('a', 1580, 800);
  world.step();
  world.endGrab('a');
  for (let i = 0; i < 120; i++) {
    world.step();
    const [[, x, y]] = world.getTickState();
    assert.ok(x >= 0 && x <= 1600 && y >= 0 && y <= 900);
  }
});

test('FIFO queue, reconnect, permissions, private preview and Undo after release', async t => {
  const work = [];
  const { connect, physics, queue, url } = await fixture(t, {
    render: () => new Promise(resolve => work.push(resolve))
  });
  const { s: stage, permissions } = await connect('c', 'stage');
  assert.ok(permissions.manage);
  const { s: a } = await connect('a');
  const { s: b, permissions: player } = await connect('b');
  assert.equal(player.manage, false);
  for (let i = 0; i < 2; i++) {
    assert.ok((await a.timeout(1000).emitWithAck('creature:commit', { strokes, requestId: 'once' })).ok);
  }
  assert.equal(physics.bodyMeta.size, 1);
  a.emit('character:animate', payload);
  await state(a, 'rendering');
  b.emit('world:clear');
  b.emit('world:reset');
  b.emit('character:animate', payload);
  assert.equal((await state(b, 'queued')).ahead, 1);
  assert.equal(work.length, 1);
  assert.equal(physics.bodyMeta.size, 1);
  a.close();
  const rendering = state(b, 'rendering');
  work.shift()(fakeGif);
  await rendering;
  const { s: resumed, initial } = await connect('a');
  assert.equal(initial.status, 'preview');
  b.emit('character:release', { id: initial.id });
  await state(b, 'rendering');
  assert.equal(physics.bodyMeta.size, 1);
  resumed.emit('character:release', { id: initial.id });
  const dancer = (await event(stage, 'body:added')).body;
  assert.equal(dancer.gifUrl, initial.gifUrl);
  assert.equal((await fetch(url + dancer.gifUrl)).status, 200);
  assert.ok(physics.startGrab('b', dancer.x, dancer.y));
  resumed.emit('world:undo');
  assert.equal((await event(stage, 'entities:removed')).removedBodies[0].id, dancer.id);
  assert.equal(physics.activeGrabs.size, 0);
  assert.equal(physics.bodyMeta.size, 1);
  assert.equal((await fetch(url + dancer.gifUrl)).status, 404);
  const preview = state(b, 'preview');
  work.shift()(fakeGif);
  const next = await preview;
  stage.emit('world:reset');
  assert.equal((await event(stage, 'world:state')).bodies.length, 0);
  assert.ok(queue.images.has(next.gifUrl));
  b.emit('character:discard', { id: next.id });
  await state(b, 'idle');
  assert.equal(queue.images.size, 0);
});

test('expired disconnect aborts the worker and advances the queue, abandoned preview expires', async t => {
  let calls = 0;
  const { connect, queue } = await fixture(t, {
    reconnectMs: 60, previewMs: 90,
    render: (data, progress, signal) => ++calls === 1
      ? new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Error('aborted'))))
      : Promise.resolve(fakeGif)
  });
  const { s: a } = await connect('a');
  const { s: b } = await connect('b');
  a.emit('character:animate', payload);
  await state(a, 'rendering');
  b.emit('character:animate', payload);
  await state(b, 'queued');
  const ready = state(b, 'preview');
  a.close();
  await ready;
  assert.equal(queue.images.size, 1);
  await state(b, 'error');
  assert.equal(queue.images.size + queue.jobs.size, 0);
});

test('cancel and timeout never publish a stale result, retry succeeds', async t => {
  let calls = 0;
  const { connect, queue } = await fixture(t, {
    timeoutMs: 100,
    render: async (data, progress, signal) => {
      if (++calls < 3) await delay(150, null, { signal });
      return fakeGif;
    }
  });
  const { s } = await connect('a');
  s.emit('character:animate', payload);
  const active = await state(s, 'rendering');
  s.emit('character:discard', { id: active.id });
  await state(s, 'idle');
  s.emit('character:animate', payload);
  await state(s, 'error');
  assert.equal(queue.images.size, 0);
  s.emit('character:animate', payload);
  await state(s, 'preview');
  assert.equal(queue.images.size, 1);
});

test('the ninth dancer evicts the oldest body and GIF, reset releases all remaining images', async t => {
  const { connect, physics, queue } = await fixture(t);
  const { s } = await connect('a');
  const { s: stage } = await connect('c', 'stage');
  let first;
  for (let i = 0; i < 9; i++) {
    s.emit('character:animate', payload);
    const item = await state(s, 'preview');
    first ||= item.gifUrl;
    s.emit('character:release', { id: item.id });
    await state(s, 'released');
  }
  assert.equal(queue.images.size, 8);
  assert.equal(physics.bodyMeta.size, 8);
  assert.equal(physics.undoStack.length, 8);
  assert.equal(queue.images.has(first), false);
  stage.emit('world:reset');
  await event(stage, 'world:state');
  assert.equal(queue.images.size, 0);
});

test('ten concurrent drawers get FIFO progress, cancelling a queued entry updates the people behind', async t => {
  const work = [];
  const { connect, queue } = await fixture(t, {
    render: () => new Promise(resolve => work.push(resolve))
  });
  const clients = await Promise.all('0123456789'.split('').map(key => connect(key)));
  for (let i = 0; i < clients.length; i++) {
    const { s } = clients[i];
    s.emit('character:animate', payload);
    const position = await state(s, i ? 'queued' : 'rendering');
    if (i) assert.equal(position.ahead, i);
  }
  const middle = queue.status('player:' + '5'.repeat(32));
  const changed = event(clients[9].s, 'character:state', result => result.ahead === 8);
  clients[5].s.emit('character:discard', { id: middle.id });
  await changed;
  clients.splice(5, 1);
  for (const { s } of clients) {
    assert.equal(work.length, 1);
    const ready = state(s, 'preview');
    work.shift()(fakeGif);
    const item = await ready;
    s.emit('character:discard', { id: item.id });
    await state(s, 'idle');
  }
  assert.equal(queue.images.size + queue.jobs.size + work.length, 0);
});

test('live release validates, skips the render queue, deduplicates retries and syncs to a new stage', async t => {
  const image = require('./figure.cjs')();
  const { joints } = require('../public/js/rig').analyze(image);
  const { connect, queue, physics } = await fixture(t);
  const { s, permissions } = await connect('b');
  assert.ok(permissions.live);
  const data = {
    imageDataUrl: 'data:image/png;base64,' + PNG.sync.write(image).toString('base64'),
    motion: 'jumping', joints, requestId: 'e'.repeat(32)
  };
  const publish = patch => s.timeout(2000).emitWithAck('character:live', { ...data, ...patch });
  assert.equal((await publish({ motion: 'unknown' })).ok, false);
  assert.equal((await publish({ joints: { ...joints, head: [0, 1] } })).ok, false);
  const receipt = await publish();
  assert.ok(receipt.ok);
  assert.deepEqual(await publish(), receipt);
  assert.equal(physics.bodyMeta.size, 1);
  const body = physics.getFullState().bodies[0];
  assert.equal(body.live.motion, 'jumping');
  assert.deepEqual(body.live.joints, joints);
  assert.ok(!body.ownerId);
  assert.equal(queue.jobs.size, 0);
  const { s: stage } = await connect('c', 'stage');
  const tick = await event(stage, 'world:tick');
  assert.equal(tick[0][0], receipt.id);
  const change = { id: receipt.id, motion: 'wave_hello' };
  assert.equal((await stage.timeout(1000).emitWithAck('character:motion', change)).ok, false);
  const broadcast = event(stage, 'character:motion');
  assert.ok((await s.timeout(1000).emitWithAck('character:motion', change)).ok);
  assert.equal((await broadcast).previous, 'jumping');
  assert.equal(physics.getFullState().bodies[0].live.motion, 'wave_hello');
  s.emit('world:undo');
  await event(stage, 'entities:removed');
  assert.equal(physics.bodyMeta.size, 0);
});

test('GIF pose swap preserves the body and private source, checks ownership and cancels on Undo', async t => {
  const attempts = [];
  const { connect, physics, queue, url } = await fixture(t, {
    render: (input, progress, signal) => {
      if (!attempts.length) {
        attempts.push(input);
        return fakeGif;
      }
      return new Promise(resolve => attempts.push({ input, resolve, signal }));
    }
  });
  const { s } = await connect('a');
  const { s: other } = await connect('b');
  s.emit('character:animate', payload);
  const preview = await state(s, 'preview');
  s.emit('character:release', { id: preview.id });
  const { bodyId: id } = await state(s, 'released');
  const change = (client, motion) => client.timeout(1000).emitWithAck('character:motion', { id, motion });
  assert.equal((await change(other, 'jumping')).ok, false);
  assert.equal((await change(s, 'unknown')).ok, false);
  assert.equal((await change(s, payload.motion)).ok, true);
  assert.equal(attempts.length, 1);
  const original = physics.bodyMeta.get(id);
  assert.ok((await change(s, 'jumping')).ok);
  assert.ok((await change(s, 'zombie')).busy);
  assert.equal(original.meta.gifUrl, preview.gifUrl);
  assert.equal(attempts[1].input.imageDataUrl, payload.imageDataUrl);
  assert.equal(attempts[1].input.motion, 'jumping');
  s.close();
  const resumed = io(url, { auth: { session: 'a'.repeat(32) } });
  t.after(() => resumed.close());
  assert.equal((await event(resumed, 'gif:progress')).id, id);
  const changed = event(other, 'character:motion');
  attempts[1].resolve(fakeGif);
  const result = await changed;
  assert.equal(result.id, id);
  assert.notEqual(result.gifUrl, preview.gifUrl);
  assert.equal(physics.bodyMeta.get(id), original);
  assert.equal(queue.images.has(preview.gifUrl), false);
  const published = physics.getFullState().bodies[0];
  assert.equal(published.gifMotion, 'jumping');
  assert.equal(published.gifUrl, result.gifUrl);
  assert.ok(!JSON.stringify(published).includes(payload.imageDataUrl));
  assert.ok((await change(resumed, 'wave_hello')).ok);
  const failed = event(resumed, 'gif:progress', v => v.status === 'error');
  queue.cancel('player:' + 'a'.repeat(32), 'failed');
  attempts[2].resolve(fakeGif);
  await failed;
  assert.equal(original.meta.gifUrl, result.gifUrl);
  assert.ok((await change(resumed, 'zombie')).ok);
  const removed = event(other, 'entities:removed');
  resumed.emit('world:undo');
  await removed;
  assert.ok(attempts[3].signal.aborted);
  attempts[3].resolve(fakeGif);
  await delay(10);
  assert.equal(physics.bodyMeta.size, 0);
  assert.equal(queue.images.size, 0);
  assert.equal(queue.jobs.size, 0);
});

test('shuffle is owner-only, skips repeats and stops on manual selection', async t => {
  const { connect, physics } = await fixture(t, { shuffleMs: 200 });
  const { s } = await connect('e');
  const { s: stage } = await connect('f', 'stage');
  const { joints } = require('../public/js/rig').analyze(require('./figure.cjs')());
  const { id } = await s.timeout(1000).emitWithAck('character:live', {
    ...payload, joints, requestId: '2'.repeat(32)
  });
  const choose = (client, motion) => client.timeout(1000).emitWithAck('character:motion', { id, motion });
  assert.equal((await choose(stage, 'shuffle')).ok, false);
  const first = event(stage, 'character:motion');
  assert.ok((await choose(s, 'shuffle')).ok);
  const a = await first;
  assert.equal(a.shuffle, true);
  assert.notEqual(a.motion, payload.motion);
  const b = await event(stage, 'character:motion');
  assert.notEqual(b.motion, a.motion);
  assert.equal(b.previous, a.motion);
  assert.ok((await choose(s, b.motion)).ok);
  await delay(300);
  const { live } = physics.getFullState().bodies[0];
  assert.equal(live.shuffle, false);
  assert.equal(live.motion, b.motion);
});

test('stage tap bounces a creature and a normal drag release does not', async t => {
  const { connect, physics } = await fixture(t);
  const { s } = await connect('e', 'stage');
  const { body } = physics.addCreature({ strokes });
  const point = { x: body.x, y: body.y };
  s.emit('grab:start', point);
  s.emit('grab:end');
  await event(s, 'world:tick');
  assert.equal(physics.creatures.get(body.id).nextTapAt, undefined);
  const response = event(s, 'fx:collision', e => e.intensity === .9);
  s.emit('character:tap', point);
  await response;
  assert.ok(physics.bodyMeta.get(body.id).body.velocity.y < -4);
  assert.equal(physics.activeGrabs.size, 0);
});

for (const kind of ['human', 'water']) {
  test(`legacy ${kind} GIF can render and change pose with the Node worker`, async t => {
    await checkGifMotion(t, kind);
  });
}

async function checkGifMotion(t, kind) {
  const { connect, url } = await fixture(t, { render: undefined });
  const { s } = await connect('a');
  const image = require('./figure.cjs')();
  s.emit('character:animate', {
    imageDataUrl: 'data:image/png;base64,' + PNG.sync.write(image).toString('base64'),
    motion: 'jumping', kind
  });
  const preview = await state(s, 'preview');
  const gif = Buffer.from(await (await fetch(url + preview.gifUrl)).arrayBuffer());
  assert.equal(gif.toString('ascii', 0, 3), 'GIF');
  assert.equal(gif.readUInt16LE(6), 288);
  s.emit('character:release', { id: preview.id });
  const { bodyId: id } = await state(s, 'released');
  const change = event(s, 'character:motion');
  assert.ok((await s.timeout(1000).emitWithAck('character:motion', { id, motion: 'wave_hello' })).ok);
  const next = await change;
  assert.notEqual(next.gifUrl, preview.gifUrl);
  const updated = Buffer.from(await (await fetch(url + next.gifUrl)).arrayBuffer());
  assert.equal(updated.toString('ascii', 0, 3), 'GIF');
  assert.notDeepEqual(updated, gif);
}
