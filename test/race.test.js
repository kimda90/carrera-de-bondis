import assert from 'node:assert/strict';
import test from 'node:test';
import { ON_TIME_WINDOW, Race, STOPS, TRACK_LENGTH } from '../src/race.js';
import { CROSSINGS, getSignal } from '../src/transit.js';
import { AVENUES, ROAD_LIMITS, ROAD_PROPS } from '../src/map.js';

function makeRace() {
  let seed = 7;
  return new Race(() => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
}

function ticks(race, count, keys = {}) {
  for (let i = 0; i < count; i++) race.step(1 / 60, keys);
}

// This driver uses the same four digital inputs as the player.
function keyboard(race) {
  const stop = STOPS[race.stopIndex];
  const remaining = stop ? stop.distance - race.distance : Infinity;
  const speed = race.speed / 3.6;
  const forward = -race.player.velocity.x * Math.sin(race.heading) -
    race.player.velocity.z * Math.cos(race.heading);
  const crossing = CROSSINGS.find((c) => c.stopLine >= race.nose - 0.05);
  const signal = crossing && getSignal(crossing, race.elapsed);
  const line = crossing ? crossing.stopLine - race.nose - 1.75 : Infinity;
  const stopAtLine = signal && signal.phase !== 'green' && line >= -1.9;
  const gap = Math.min(remaining - 1.5, stopAtLine ? line : Infinity);
  let target = Math.min(31.5, Math.sqrt(Math.max(0, gap) * 21));
  const holdAtStop = race.boarding || Math.abs(remaining) < 4.8;
  const hold = holdAtStop || (stopAtLine && line < 1.3);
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
    gas: !hold && forward < target - 0.03,
    brake: holdAtStop || forward > (hold ? 0.1 : target + 0.1),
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
  const race = makeRace();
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
  let enteredSideStreet = false;
  for (let i = 0; i < 520; i++) {
    race.step(1 / 60, { gas: true, right: true });
    if (race.offRoute) enteredSideStreet = true;
    assert.ok(race.x > ROAD_LIMITS.min && race.x < ROAD_LIMITS.max);
  }
  assert.ok(enteredSideStreet);
});

test('each side carriageway carries moving traffic near the starting grid', () => {
  const race = makeRace();
  for (const { x, width, name } of AVENUES.slice(1)) {
    const nearby = race.traffic.filter(car =>
      car.distance > 0 && car.distance < 140 && Math.abs(car.x - x) < width / 2,
    );
    assert.ok(nearby.length >= 2, `Expected passing traffic on ${name}`);
    for (const car of nearby) {
      assert.ok(Math.abs(car.body.velocity.z) > 1);
      assert.ok(Math.abs(car.body.velocity.z) > Math.abs(car.body.velocity.x));
    }
  }
});

test('the keyboard driver serves every stop and finishes in dense traffic', () => {
  const race = makeRace();
  const cars = race.traffic.filter((car) => car.kind === 'car');
  const buses = race.traffic.filter((car) => car.kind === 'bus');
  assert.equal(cars.length, 106);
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
  assert.ok(race.finished, 'Driver stopped at ' + race.distance);
  assert.equal(race.distance, TRACK_LENGTH);
  assert.equal(race.served, STOPS.length);
  assert.equal(race.violations, 0);
  assert.equal(
    race.transported,
    3 + STOPS.reduce((total, stop) => total + stop.board, 0),
  );
  assert.equal(race.timeLeft, 0);
  assert.equal(race.lastScore.points, 500);
  for (const [index, stop] of STOPS.entries()) {
    const service = race.serviceHistory[index];
    assert.equal(service.name, stop.name);
    assert.equal(service.boarded, stop.board);
    assert.equal(service.alighted, stop.alight);
    assert.ok(service.complete);
    assert.equal(service.timing, 'late');
  }
  assert.equal(race.passengers, 0);
  const time = race.elapsed;
  ticks(race, 15, { gas: true });
  assert.equal(race.elapsed, time);
});

test('the fourth traffic bus serves San Juan while the player stays at the start', () => {
  const race = makeRace();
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
    const race = makeRace();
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
  const race = makeRace();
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
  assert.equal(race.score, -race.lastDamage.penalty);
  assert.ok(Math.abs(time - race.timeLeft - race.elapsed) < 1e-6);
  const initialDamage = race.damage;
  const initialScore = race.score;
  lineUp();
  ticks(race, 12, { gas: true });
  assert.ok(-car.body.velocity.z > 4);
  assert.equal(race.crashes, 1);
  assert.equal(race.damage, initialDamage);
  assert.equal(race.score, initialScore);
});

test('a stopped bus retains backward and lateral momentum after an impact', () => {
  for (const axis of ['x', 'z']) {
    const race = makeRace();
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
    const race = makeRace();
    race.passengers = passengers;
    race.setMass();
    place(race, race.player, 0, 0, 15);
    for (let i = 0; i < 120 && race.player.velocity.z < 0; i++)
      ticks(race, 1, { brake: true });
    assert.equal(race.speed, 0);
    assert.equal(race.crashes, 0);
    return { mass: race.massKg, distance: race.distance };
  }
  const empty = brake(0);
  const loaded = brake(30);
  assert.equal(loaded.mass - empty.mass, 30 * 75);
  assert.ok(loaded.distance > empty.distance * 1.35);
});

test('the player can depart during boarding and pays only for unfinished transfers', () => {
  const race = makeRace();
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
  const score = race.score;
  ticks(race, 3, { gas: true });
  assert.equal(race.boarding, false);
  assert.ok(race.speed > 0 && race.distance > distance);
  assert.equal(race.lastService.complete, false);
  assert.equal(race.lastService.leftAtCurb, stop.board - 2);
  assert.equal(race.lastService.waiting, waiting);
  assert.equal(race.lastService.penalty, 30 * waiting);
  assert.equal(race.score, score - race.lastService.penalty);
  assert.equal(race.combo, 0);
  assert.equal(race.served, 0);
  assert.equal(race.stopIndex, 1);
});

test('holding the brake parks at the stop until released, then a new press reverses', () => {
  const race = makeRace();
  const stop = STOPS[0];
  Object.assign(race.checkpoint, { x: stop.x, distance: stop.distance - 3 });
  race.retry();
  race.player.velocity.z = -8;
  ticks(race, 60, { brake: true });
  assert.ok(race.boarding);
  const parked = race.distance;
  ticks(race, 240, { brake: true, gas: true });
  assert.equal(race.served, 1);
  assert.equal(race.distance, parked);
  ticks(race, 1);
  ticks(race, 30, { brake: true });
  assert.ok(race.distance < parked && race.player.velocity.z > 0);
});

test('passing a stop incurs the full transfer penalty and retry restores that checkpoint', () => {
  const race = makeRace();
  const stop = STOPS[0];
  assert.equal(race.timeLeft, 20);
  place(race, race.player, 0, stop.distance + 14);
  ticks(race, 1);
  assert.ok(race.missedStop);
  assert.equal(race.failed, null);
  assert.equal(race.stopIndex, 1);
  assert.equal(race.score, -30 * (stop.alight + stop.board));
  assert.equal(race.lastService.timing, 'missed');
  assert.equal(race.timeLeft, 20);
  const saved = race.checkpoint;
  race.timeLeft = -ON_TIME_WINDOW + 0.02;
  ticks(race, 4);
  assert.equal(race.failed, null);
  assert.equal(race.score, saved.score - 120);
  ticks(race, 10, { gas: true });
  assert.ok(race.elapsed > saved.elapsed);
  assert.equal(race.score, saved.score - 120);
  race.retry();
  assert.equal(race.failed, null);
  assert.equal(race.distance, saved.distance);
  assert.equal(race.passengers, saved.passengers);
  assert.equal(race.score, saved.score);
  assert.equal(race.stopIndex, 1);
  assert.equal(race.speed, 0);
  assert.equal(race.timeLeft, saved.timeLeft);
  race.reset();
  assert.equal(race.distance, 0);
  assert.equal(race.stopIndex, 0);
  assert.equal(race.passengers, 3);
});

test('a red light counts toward the schedule and a crossing incurs one signal penalty', () => {
  const crossing = CROSSINGS[0];
  for (const [phaseTime, reason] of [
    [25.2, 'red'],
    [29, 'pedestrian'],
  ]) {
    const race = makeRace();
    race.elapsed = phaseTime - crossing.offset;
    place(race, race.player, -8.5, crossing.stopLine - 3.8 - 0.1);
    const time = race.timeLeft;
    ticks(race, 2, { brake: true });
    assert.ok(race.waitingForSignal);
    assert.ok(race.timeLeft < time);
    assert.equal(race.violations, 0);
    race.player.velocity.z = -10;
    ticks(race, 35, { gas: true });
    assert.ok(race.nose > crossing.distance);
    assert.equal(race.violations, 1);
    assert.equal(race.lastViolation.reason, reason);
    assert.equal(race.lastViolation.penalty, 60);
  }
});

test('arrival timing is recorded before transfers and renews for the next stop', () => {
  const stop = STOPS[0];
  for (const [timeLeft, timing, points] of [
    [ON_TIME_WINDOW + 1, 'early', -90],
    [0, 'on-time', 150],
    [-ON_TIME_WINDOW - 1, 'late', -120],
  ]) {
    const race = makeRace();
    Object.assign(race.checkpoint, {
      x: stop.x,
      distance: stop.distance,
      timeLeft,
    });
    race.retry();
    ticks(race, 1, { brake: true });
    assert.equal(race.score, points);
    const arrivalTime = race.timeLeft;
    ticks(race, 60);
    assert.equal(race.timeLeft, arrivalTime);
    for (let i = 0; i < 240 && race.boarding; i++) ticks(race, 1);
    assert.equal(race.lastService.timing, timing);
    assert.equal(race.transported, stop.alight);
    assert.equal(race.served, 1);
    assert.equal(race.timeLeft, 20);
    assert.ok(race.score > points);
    assert.ok(race.bestCombo > 1);
  }
});

test('safe passes chain across vehicles, props, and people and expire while idle', () => {
  const race = makeRace();
  const car = race.traffic[0];
  for (const other of race.traffic) {
    if (other !== car) race.world.removeBody(other.body);
  }
  race.traffic = race.trafficOrder = [car];
  const lamp = ROAD_PROPS.find((prop) => prop.kind === 'lamp');
  car.lane = car.x = -8.5;
  car.distance = lamp.distance + 6;
  car.cruise = 5;
  place(race, car.body, car.x, car.distance, car.cruise);
  place(race, race.player, lamp.x + 2.1, lamp.distance - 10, 20);
  ticks(race, 80, { gas: true });
  assert.equal(race.nearMisses, 2);
  assert.equal(race.score, 40 + 80);
  place(race, race.player, 10.85, CROSSINGS[0].distance - 10, 20);
  ticks(race, 80, { gas: true });
  assert.ok(race.nearMisses > 2);
  assert.equal(race.lastScore.label, 'Cerca del peatón');
  assert.ok(race.combo > 2);
  const best = race.bestCombo;
  ticks(race, 400, { brake: true });
  assert.equal(race.combo, 0);
  assert.equal(race.bestCombo, best);
});

test('detours allow top speed and reverse without repeated departure penalties', () => {
  const race = makeRace();
  place(race, race.player, 34, 0);
  ticks(race, 360, { gas: true });
  assert.ok(race.speed > 170);
  assert.ok(race.distance > 150 && race.offRoute);
  assert.equal(race.score, -50);
  ticks(race, 30, { brake: true });
  assert.ok(race.player.velocity.z < 0, 'The brake slows forward motion first.');
  ticks(race, 230, { brake: true });
  const distance = race.distance;
  ticks(race, 30, { brake: true });
  assert.ok(race.distance < distance);
  assert.equal(race.score, -50);
});

test('reverse movement stops at the south end and the bus can drive out again', () => {
  const race = makeRace();
  ticks(race, 500, { brake: true });
  assert.ok(race.distance > -30 && race.distance < -24);
  assert.ok(race.speed < 1);
  ticks(race, 120, { gas: true });
  assert.ok(race.distance > -6);
});

test('traffic selects new lanes and cruising speeds as the run progresses', () => {
  const race = makeRace();
  const cars = race.traffic.filter(
    (car) => car.kind === 'car' && car.cross < 0,
  );
  const starting = cars.map((car) => ({ lane: car.lane, cruise: car.cruise }));
  assert.ok(cars.some((car) => car.x < -20 && car.body.velocity.z > 0));
  assert.ok(cars.some((car) => car.x > 20 && car.body.velocity.z < 0));
  ticks(race, 420);
  assert.ok(
    cars.some(
      (car, i) =>
        car.lane !== starting[i].lane && Math.abs(car.x - starting[i].lane) > 1,
    ),
  );
  assert.ok(
    cars.some((car, i) => Math.abs(car.cruise - starting[i].cruise) > 5),
  );
});
