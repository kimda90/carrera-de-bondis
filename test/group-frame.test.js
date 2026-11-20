import test from 'node:test';
import assert from 'node:assert/strict';
import { Race } from '../src/race.js';
import { getSignal, CROSSINGS } from '../src/transit.js';
import { makeFrame, applyFrame, rankPlayers } from '../src/group-frame.js';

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
  const keys = new Map([['guest', { gas: true }]]);
  for (let i = 0; i < 4; i++) host.stepGroup(0.25, keys);
  const guest = new Race();
  const car = guest.traffic[0];
  const frame = makeFrame(host, 0);
  assert.equal(frame.traffic.byteLength, 174 * 5 * 4);
  assert.equal(applyFrame(guest, structuredClone(frame), 'guest'), true);
  assert.equal(guest.groupElapsed, host.groupElapsed);
  assert.equal(guest.timeLeft, driver.timeLeft);
  assert.equal(guest.massKg, driver.massKg);
  assert.equal(guest.x, driver.x);
  assert.equal(guest.distance, driver.distance);
  assert.equal(guest.speed, driver.speed);
  assert.equal(guest.serviceHistory[0].boarded, 2);
  assert.deepEqual(guest.lastDamage, driver.lastDamage);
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
  assert.equal(applyFrame(guest, makeFrame(host, 2), 'absent'), false);
});

test('standings put finishers in adjusted time order before active and retired drivers', () => {
  const players = [
    { slot: 0, failed: 'left', distance: 400 },
    { slot: 1, finished: true, result: 18 },
    { slot: 2, distance: 100 },
    { slot: 3, finished: true, result: 15 },
    { slot: 4, distance: 200 },
    { slot: 5, failed: 'time', distance: 20 },
  ];
  assert.deepEqual(
    rankPlayers(players).map((p) => p.slot),
    [3, 1, 4, 2, 0, 5],
  );
  assert.equal(players[0].slot, 0);
});
