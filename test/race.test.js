import assert from 'node:assert/strict';
import test from 'node:test';
import { Race, STOPS, TRACK_LENGTH } from '../src/race.js';
import { CROSSINGS, getSignal } from '../src/transit.js';

function ticks(race, count, keys = {}) {
  for (let i = 0; i < count; i++) race.step(1 / 60, keys);
}

// This driver uses the same four digital inputs as the player.
function keyboard(race) {
  const stop = STOPS[race.stopIndex];
  const remaining = stop ? stop.distance - race.distance : Infinity;
  const speed = race.speed / 3.6;
  const crossing = CROSSINGS.find((c) => c.stopLine >= race.nose - 0.05);
  const signal = crossing && getSignal(crossing, race.elapsed);
  const line = crossing ? crossing.stopLine - race.nose - 1.75 : Infinity;
  const stopAtLine = signal && signal.phase !== 'green' && line >= -1.9;
  const gap = Math.min(remaining - 1.5, stopAtLine ? line : Infinity);
  let target = Math.min(31.5, Math.sqrt(Math.max(0, gap) * 21));
  const hold =
    race.boarding || Math.abs(remaining) < 4.8 || (stopAtLine && line < 1.3);
  for (const car of race.traffic) {
    if (car.distance < race.distance || Math.abs(car.x - race.x) > 2.6)
      continue;
    const space = car.distance - car.halfLength - race.nose;
    const safeSpeed = Math.max(0, -car.body.velocity.z + (space - 2.6) * 0.6);
    target = Math.min(target, safeSpeed);
  }
  const wantedHeading = -Math.max(
    -0.4,
    Math.min(0.4, (9 - race.x) / Math.max(5, speed * 0.9)),
  );
  const correction = wantedHeading - race.heading - race.yawRate * 0.31;
  return {
    gas: !hold && speed < target - 0.03,
    brake: hold || speed > target + 0.1,
    left: correction > 0.017,
    right: correction < -0.017,
  };
}

function place(race, body, x, distance, speed = 0) {
  body.position.x = x;
  body.position.z = -distance;
  body.velocity.set(0, 0, -speed);
  body.angularVelocity.setZero();
  body.quaternion.set(0, 0, 0, 1);
  body.aabbNeedsUpdate = true;
  race.world.broadphase.dirty = true;
}

test('the front steers first and the bus retains motion when keys are released', () => {
  const race = new Race();
  ticks(race, 45, { left: true });
  assert.equal(race.heading, 0);
  assert.equal(race.x, 0);
  assert.ok(race.steerAngle > 0.45);
  race.reset();
  ticks(race, 100, { gas: true });
  ticks(race, 2, { gas: true, left: true });
  const tap = race.steerAngle;
  ticks(race, 10, { gas: true, left: true });
  const front = race.x - 2.71 * Math.sin(race.heading);
  const rear = race.x + 2.04 * Math.sin(race.heading);
  assert.ok(front < 0 && Math.abs(front) > 2 * Math.abs(rear));
  assert.ok(race.steerAngle > 2 * tap && race.lean < 0);
  const heading = race.heading,
    steering = race.steerAngle,
    speed = race.speed;
  ticks(race, 6);
  assert.ok(
    race.heading > heading && race.steerAngle > 0 && race.steerAngle < steering,
  );
  assert.ok(race.speed > speed * 0.9);
  ticks(race, 42, { gas: true, right: true });
  assert.ok(race.steerAngle < 0 && race.yawRate < 0);
  for (let i = 0; i < 520; i++) {
    race.step(1 / 60, { gas: true, right: true });
    assert.ok(Math.abs(race.x) < 11.15);
  }
});

test('the keyboard driver serves all four stops in dense traffic without a penalty', () => {
  const race = new Race();
  const cars = race.traffic.filter((car) => car.kind === 'car');
  const buses = race.traffic.filter((car) => car.kind === 'bus');
  assert.equal(cars.length, 170);
  assert.equal(buses.length, 4);
  assert.deepEqual(
    new Set(cars.map((car) => car.service).filter(Boolean)),
    new Set(['police', 'ambulance', 'fire']),
  );

  const boardingAt = new Map();
  const departed = new Set();
  const pickedUp = new Set();
  const droppedOff = new Set();
  const previousLoads = new Map(
    buses.map((bus) => [
      bus.id,
      { people: bus.passengers, mass: bus.body.mass },
    ]),
  );
  for (let step = 0; step < 8 * 350 && !race.finished && !race.failed; step++) {
    race.step(0.125, keyboard(race));
    for (const bus of buses) {
      const previous = previousLoads.get(bus.id);
      if (bus.boarding) {
        const people = bus.passengers - previous.people;
        assert.equal(bus.body.mass - previous.mass, people * 75);
        if (people > 0) pickedUp.add(bus.id);
        if (people < 0) droppedOff.add(bus.id);
        boardingAt.set(bus.id, bus.stopIndex);
        assert.ok(Math.abs(bus.distance - STOPS[bus.stopIndex].distance) < 12);
        assert.ok(bus.dwell > 0 && bus.dwell < 1);
      } else if (
        bus.stopIndex > boardingAt.get(bus.id) &&
        -bus.body.velocity.z > 1 &&
        bus.x < 8
      ) {
        departed.add(bus.id);
      }
      previous.people = bus.passengers;
      previous.mass = bus.body.mass;
    }
  }
  assert.equal(pickedUp.size, buses.length, 'Every bus picks up passengers.');
  assert.equal(
    droppedOff.size,
    buses.length,
    'Every bus drops off passengers.',
  );
  assert.equal(
    departed.size,
    buses.length,
    'Every bus boards and rejoins traffic.',
  );
  assert.equal(race.failed, null);
  assert.ok(race.finished && race.timeLeft > 0);
  assert.equal(race.distance, TRACK_LENGTH);
  assert.equal(race.served, STOPS.length);
  assert.equal(race.crashes, 0);
  assert.equal(race.violations, 0);
  assert.equal(race.penaltySeconds, 0);
  assert.equal(race.cleanBonusSeconds, 4 * STOPS.length);
  let passengers = 3;
  for (const [index, stop] of STOPS.entries()) {
    const service = race.serviceHistory[index];
    assert.equal(service.name, stop.name);
    assert.equal(service.boarded, stop.board);
    assert.equal(service.alighted, stop.alight);
    assert.equal(service.bonus, stop.bonus);
    assert.equal(service.cleanBonus, 4);
    passengers += stop.board - stop.alight;
  }
  assert.equal(race.passengers, passengers);
  const time = race.elapsed;
  ticks(race, 15, { gas: true });
  assert.equal(race.elapsed, time);
});

test('the fourth traffic bus serves San Juan while the player stays at the start', () => {
  const race = new Race();
  const bus = race.traffic.filter((car) => car.kind === 'bus')[3];
  const stop = STOPS[0];
  const initial = bus.passengers;
  const initialMass = bus.body.mass;
  const expectedDropOff = Math.min(initial, stop.alight);
  let lowestLoad = initial;
  let servedAtCurb = false;
  for (let i = 0; i < 60 * 60 && bus.stopIndex === 0; i++) {
    ticks(race, 1);
    if (
      bus.boarding &&
      Math.abs(bus.distance - stop.distance) < 12 &&
      bus.x > 7.5
    )
      servedAtCurb = true;
    lowestLoad = Math.min(lowestLoad, bus.passengers);
    assert.equal(bus.body.mass - initialMass, (bus.passengers - initial) * 75);
  }
  assert.equal(race.distance, 0);
  assert.ok(servedAtCurb);
  assert.equal(bus.stopIndex, 1);
  assert.equal(lowestLoad, initial - expectedDropOff);
  assert.equal(bus.passengers, lowestLoad + stop.board);
});

test('a heavier traffic vehicle transfers more momentum during a rear collision', () => {
  function collide(service) {
    const race = new Race();
    const target = race.traffic[0];
    const striker = race.traffic.find(
      (car) => car !== target && car.service === service,
    );
    const length = striker.halfLength + target.halfLength;
    place(race, target.body, 0, -100);
    place(race, striker.body, 0, -100 - length - 0.5, 15);
    for (let i = 0; i < 60; i++) race.world.step(1 / 60);
    const speed = -target.body.velocity.z;
    assert.ok(speed > 1);
    assert.ok(-striker.body.velocity.z < 15);
    assert.ok(
      striker.body.position.z - target.body.position.z >= length - 0.08,
    );
    return speed;
  }
  assert.ok(collide('fire') > collide(null) * 1.35);
});

test('a player collision pushes the other vehicle and charges damage once', () => {
  const race = new Race();
  const car = race.traffic.find((v) => v.lane === 0 && !v.service);
  function lineUp() {
    car.x = 0;
    car.distance = 6.4;
    place(race, car.body, car.x, car.distance);
    place(race, race.player, 0, 0, 15);
  }
  lineUp();
  const time = race.timeLeft;
  ticks(race, 15, { gas: true });
  assert.ok(-car.body.velocity.z > 4);
  assert.ok(race.speed / 3.6 < 15);
  assert.ok(car.distance - race.distance >= car.halfLength + 3.8 - 0.08);
  assert.equal(race.crashes, 1);
  assert.ok(race.damage > 0 && race.lastDamage.penalty > 0);
  assert.equal(race.penaltySeconds, race.lastDamage.penalty);
  const timeSpent = race.penaltySeconds + race.elapsed;
  assert.ok(Math.abs(time - race.timeLeft - timeSpent) < 1e-6);
  const initialDamage = race.damage;
  const initialCharge = race.penaltySeconds;
  lineUp();
  ticks(race, 12, { gas: true });
  assert.ok(-car.body.velocity.z > 4);
  assert.equal(race.crashes, 1);
  assert.equal(race.damage, initialDamage);
  assert.equal(race.penaltySeconds, initialCharge);
});

test('a stopped bus retains backward and lateral momentum after an impact', () => {
  for (const axis of ['x', 'z']) {
    const race = new Race();
    const car = race.traffic.find((v) => v.service === 'fire');
    const width = race.player.shapes[0].halfExtents[axis];
    const separation = width + car.body.shapes[0].halfExtents[axis] + 0.05;
    car.x = axis === 'x' ? -separation : 0;
    car.distance = axis === 'z' ? separation : 0;
    place(race, car.body, car.x, car.distance);
    car.body.velocity[axis] = 12;
    for (let i = 0; i < 8 && !race.crashes; i++) ticks(race, 1);
    assert.equal(race.crashes, 1);
    const position = race.player.position[axis];
    const speed = race.player.velocity[axis];
    assert.ok(speed > 1);
    // Separate the vehicles to measure the motion after contact ends.
    car.distance = 25;
    place(race, car.body, car.x, car.distance);
    ticks(race, 1);
    assert.ok(race.player.velocity[axis] > speed * 0.5);
    assert.ok(race.player.position[axis] > position);
  }
});

test('passengers increase body mass and braking distance at the same speed', () => {
  function brake(passengers) {
    const race = new Race();
    race.passengers = passengers;
    race.setMass();
    place(race, race.player, 0, -40, 15);
    ticks(race, 120, { brake: true });
    assert.equal(race.speed, 0);
    assert.equal(race.crashes, 0);
    return { mass: race.massKg, distance: 40 - race.player.position.z };
  }
  const empty = brake(0);
  const loaded = brake(30);
  assert.equal(loaded.mass - empty.mass, 30 * 75);
  assert.ok(loaded.distance > empty.distance * 1.35);
});

test('the player can depart during boarding and pays only for unfinished transfers', () => {
  const race = new Race();
  const stop = STOPS[0];
  Object.assign(race.checkpoint, { x: stop.x, distance: stop.distance });
  race.retry();
  const startMass = race.massKg;
  for (let i = 0; i < 360 && race.boarded < 2; i++)
    ticks(race, 1, { brake: true });
  assert.ok(race.boarding);
  assert.equal(race.boarded, 2);
  assert.equal(race.alighted, stop.alight);
  assert.equal(race.massKg, startMass + 75 * (race.boarded - race.alighted));
  const waiting = race.waiting;
  const distance = race.distance;
  ticks(race, 3, { gas: true });
  assert.equal(race.boarding, false);
  assert.ok(race.speed > 0 && race.distance > distance);
  assert.equal(race.lastService.complete, false);
  assert.equal(race.lastService.leftAtCurb, stop.board - 2);
  assert.equal(race.lastService.waiting, waiting);
  assert.equal(race.lastService.penalty, 2 * waiting);
  assert.equal(race.penaltySeconds, 2 * waiting);
  assert.equal(race.cleanBonusSeconds, 0);
  assert.equal(race.served, 0);
  assert.equal(race.stopIndex, 1);
});

test('passing a stop incurs the full transfer penalty and retry restores that checkpoint', () => {
  const race = new Race();
  const stop = STOPS[0];
  place(race, race.player, 0, stop.distance + 14);
  ticks(race, 1);
  assert.ok(race.missedStop);
  assert.equal(race.failed, null);
  assert.equal(race.stopIndex, 1);
  assert.equal(race.penaltySeconds, 2 * (stop.alight + stop.board));
  const saved = race.checkpoint;
  race.timeLeft = 0.02;
  ticks(race, 4);
  assert.equal(race.failed, 'time');
  const expired = race.elapsed;
  ticks(race, 10, { gas: true });
  assert.equal(race.elapsed, expired);
  race.retry();
  assert.equal(race.failed, null);
  assert.equal(race.distance, saved.distance);
  assert.equal(race.passengers, saved.passengers);
  assert.equal(race.penaltySeconds, saved.penaltySeconds);
  assert.equal(race.stopIndex, 1);
  assert.equal(race.speed, 0);
  assert.equal(race.timeLeft, saved.timeLeft);
  race.reset();
  assert.equal(race.distance, 0);
  assert.equal(race.stopIndex, 0);
  assert.equal(race.passengers, 3);
});

test('waiting at a red light pauses the clock and a crossing incurs at most one penalty', () => {
  const crossing = CROSSINGS[0];
  for (const [phaseTime, reason] of [
    [25.2, 'red'],
    [29, 'pedestrian'],
  ]) {
    const race = new Race();
    race.elapsed = phaseTime - crossing.offset;
    place(race, race.player, -8.5, crossing.stopLine - 3.8 - 0.1);
    const time = race.timeLeft;
    ticks(race, 2, { brake: true });
    assert.ok(race.waitingForSignal);
    assert.equal(race.timeLeft, time);
    assert.equal(race.violations, 0);
    race.player.velocity.z = -10;
    ticks(race, 35, { gas: true });
    assert.ok(race.nose > crossing.distance);
    assert.equal(race.violations, 1);
    assert.equal(race.lastViolation.reason, reason);
    assert.equal(race.penaltySeconds, 4);
  }
});
