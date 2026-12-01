import test from 'node:test';
import assert from 'node:assert/strict';
import { Race } from '../src/race.js';
import { getSignal, CROSSINGS } from '../src/transit.js';
import { makeFrame, applyFrame, createFramePlayback, rankPlayers } from '../src/group-frame.js';

test('a guest sees the shared world and applies its own driver state to the existing view', () => {
  const host = new Race();
  host.startGroup(['host', 'guest']);
  const driver = host.drivers.get('guest');
  driver.passengers = 9;
  driver.setMass();
  driver.lastDamage = {
    elapsed: 0,
    penalty: 2,
    amount: 8,
    damage: 8,
    impact: 22,
  };
  driver.serviceHistory = [{ boarded: 2 }];
  driver.addScore('Ascenso', 15);
  const keys = new Map([['guest', { gas: true }]]);
  for (let i = 0; i < 4; i++) host.stepGroup(0.25, keys);
  const guest = new Race();
  const car = guest.traffic[0];
  const frame = makeFrame(host, 0);
  assert.equal(frame.traffic.byteLength, 89 * 5 * 4);
  assert.equal(applyFrame(guest, structuredClone(frame), 'guest'), true);
  assert.equal(guest.groupElapsed, host.groupElapsed);
  assert.equal(guest.timeLeft, driver.timeLeft);
  assert.equal(guest.massKg, driver.massKg);
  assert.equal(guest.x, driver.x);
  assert.equal(guest.distance, driver.distance);
  assert.equal(guest.speed, driver.speed);
  assert.equal(guest.serviceHistory[0].boarded, 2);
  assert.deepEqual(guest.lastDamage, driver.lastDamage);
  assert.equal(guest.score, driver.score);
  assert.equal(guest.combo, driver.combo);
  assert.deepEqual(guest.lastScore, driver.lastScore);
  assert.deepEqual(
    guest.signals,
    CROSSINGS.map((c) => getSignal(c, frame.elapsed)),
  );
  assert.deepEqual([...guest.peers.keys()], ['host']);
  assert.equal(guest.traffic[0], car);
  assert.equal(car.distance, Math.fround(host.traffic[0].distance));
  assert.equal(
    car.body.velocity.z,
    Math.fround(host.traffic[0].body.velocity.z),
  );
  assert.equal(guest.traffic.at(-1).passengers, host.traffic.at(-1).passengers);
  const previousDamage = guest.lastDamage;
  host.stepGroup(0.1, keys);
  applyFrame(guest, structuredClone(makeFrame(host, 0)), 'guest');
  assert.equal(guest.lastDamage, previousDamage);
  host.removeDriver('host');
  applyFrame(guest, makeFrame(host, 0), 'guest');
  assert.equal(guest.peers.size, 0);
});

test('an invalid snapshot cannot update a portion of the game', () => {
  const host = new Race(),
    guest = new Race();
  host.startGroup(['host', 'guest']);
  const frame = makeFrame(host, 2);
  frame.players[1].x = 5;
  new Float32Array(frame.traffic)[0] = NaN;
  assert.equal(applyFrame(guest, frame, 'guest'), false);
  assert.equal(guest.x, 0);
  const invalidScore = makeFrame(host, 2);
  invalidScore.players[1].lastScore = { elapsed: 0, label: 'Choque', points: Infinity };
  assert.equal(applyFrame(guest, invalidScore, 'guest'), false);
  assert.equal(applyFrame(guest, makeFrame(host, 2), 'absent'), false);
});

test('standings rank finishers by points, then elapsed time, before active and retired drivers', () => {
  const players = [
    { slot: 0, failed: 'left', distance: 400 },
    { slot: 1, finished: true, score: 18, elapsed: 50 },
    { slot: 2, distance: 100, score: 5 },
    { slot: 3, finished: true, score: 20, elapsed: 60 },
    { slot: 4, distance: 200, score: 7 },
    { slot: 5, failed: 'time', distance: 20 },
    { slot: 6, finished: true, score: 20, elapsed: 54 },
  ];
  assert.deepEqual(
    rankPlayers(players).map((p) => p.slot),
    [6, 3, 1, 4, 2, 0, 5],
  );
  assert.equal(players[0].slot, 0);
});

test('traffic and rivals move between delayed and burst snapshots without moving through a respawn', () => {
  const server = new Race(), guest = new Race();
  server.startGroup(['host', 'guest']);
  const playback = createFramePlayback(guest, 'guest');
  const snapshot = (time, respawn = 0) => {
    server.groupElapsed = time;
    server.player.position.z = -time * 12;
    server.player.velocity.z = -12;
    server.traffic[0].distance = 40 + time * 12 + respawn;
    server.traffic[0].body.velocity.z = -12;
    return makeFrame(server, 0);
  };
  playback.receive(snapshot(0), 0);
  const samples = [];
  for (let i = 1; i <= 45; i++) {
    if (i % 6 === 0) {
      playback.receive(snapshot((i - 3) / 60), 0);
      playback.receive(snapshot(i / 60), 0);
    }
    playback.advance(1 / 60, {});
    samples.push([guest.traffic[0].distance, guest.peers.get('host').distance]);
  }
  for (let i = 13; i < samples.length; i++) {
    for (const [j, value] of samples[i].entries()) {
      const delta = value - samples[i - 1][j];
      assert.ok(delta > 0.12 && delta < 0.28, `frame displacement ${delta}`);
    }
  }
  playback.receive(snapshot(0.8, 500), 0);
  for (let i = 0; i < 20; i++) {
    playback.advance(1 / 60, {});
    assert.ok(guest.traffic[0].distance < 60 || guest.traffic[0].distance > 500);
  }
  // Queued snapshots can arrive together after the browser resumes rendering.
  for (let tick = 17; tick <= 48; tick++) playback.receive(snapshot(tick / 20, 500), 0);
  playback.advance(1 / 60, {});
  assert.ok(guest.groupElapsed >= 2.4 - 0.12);
});

test('guest input moves its bus before acknowledgement and authority corrects the pose after a network gap', () => {
  const server = new Race(), guest = new Race();
  server.startGroup(['host', 'guest']);
  const playback = createFramePlayback(guest, 'guest');
  playback.receive(makeFrame(server, 0), 0.08);
  for (let i = 0; i < 6; i++) playback.advance(1 / 60, { gas: true, left: true });
  assert.ok(guest.distance > 0);
  assert.ok(guest.heading > 0);
  const predicted = guest.distance;
  server.groupElapsed = 0.1;
  playback.receive(makeFrame(server, 0), 0.08);
  assert.ok(Math.abs(guest.distance - predicted) < 1e-8);
  for (let i = 0; i < 120; i++) playback.advance(1 / 60, { gas: true });
  const duringOutage = guest.distance;
  for (let i = 0; i < 60; i++) playback.advance(1 / 60, { gas: true });
  assert.equal(guest.distance, duringOutage);
  server.drivers.get('guest').player.position.z = -80;
  server.groupElapsed = 3.2;
  playback.receive(makeFrame(server, 0), 0);
  playback.advance(1 / 60, {});
  assert.equal(guest.distance, 80);
});

test('a collision after missing snapshots corrects guest movement and applies the host penalty once', () => {
  const host = new Race(), guest = new Race();
  host.startGroup(['host', 'guest']);
  const driver = host.drivers.get('guest');
  driver.player.position.z = -20;
  driver.player.velocity.z = -25;
  const playback = createFramePlayback(guest, 'guest');
  playback.receive(makeFrame(host, 0), 0.15);
  for (let i = 0; i < 14; i++) playback.advance(1 / 60, { gas: true });
  const before = guest.distance;
  assert.ok(before > 25);
  driver.player.position.z = -22;
  driver.player.velocity.setZero();
  driver.addScore('Choque', -75);
  for (let i = 0; i < 30; i++) {
    if (i % 4 === 0) {
      host.groupElapsed = (14 + i) / 60;
      playback.receive(makeFrame(host, 0), 0.15);
    }
    if (!i) assert.equal(guest.distance, before);
    playback.advance(1 / 60, { brake: true });
  }
  assert.ok(Math.abs(guest.distance - 22) < 0.05);
  assert.equal(guest.score, -75);
});
