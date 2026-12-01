import assert from 'node:assert/strict';
import test from 'node:test';
import { Race, STOPS, TICK, TRACK_LENGTH } from '../src/race.js';
import { CROSS_STREETS, ROAD_LIMITS } from '../src/map.js';
import { CROSSINGS, getSignal, getWalkers } from '../src/transit.js';

test('walkers cross in both directions during red and wait at either curb', () => {
  for (const crossing of CROSSINGS) {
    let previous = getWalkers(crossing, 0);
    const phases = new Set();
    const directions = new Set();
    for (let tick = 1; tick <= 220; tick++) {
      const time = tick * 0.5;
      const signal = getSignal(crossing, time);
      phases.add(signal.phase);
      const walkers = getWalkers(crossing, time);
      walkers.forEach((walker, i) => {
        assert.ok(Math.abs(walker.x - previous[i].x) < 1);
        if (Math.abs(walker.x) < 12) {
          assert.equal(signal.phase, 'red');
          assert.ok(signal.pedestrians && walker.moving);
          directions.add(walker.direction);
        }
      });
      previous = walkers;
    }
    assert.equal(phases.size, 3);
    assert.equal(directions.size, 2);
  }
});

test('queued traffic waits for people to cross and proceeds on green', () => {
  const race = new Race(() => 0.5);
  const crossing = CROSSINGS[0];
  let lead;
  for (let tick = 0; tick < 60 * 40; tick++) {
    const signal = getSignal(crossing, race.elapsed);
    race.step(1 / 60);
    if (signal.pedestrians && !lead)
      lead = race.traffic.find((car) => {
        const gap = crossing.stopLine - car.distance - car.halfLength;
        return gap > 0 && gap < 2 && Math.abs(car.body.velocity.z) < 0.3;
      });
    if (!lead || lead.distance + lead.halfLength < crossing.stopLine) continue;
    assert.equal(signal.phase, 'green');
    return;
  }
  assert.fail('Expected a vehicle to wait at the line and then cross.');
});

test('cross traffic enters from both sides while the avenue has a red light', () => {
  const race = new Race(() => 0.5);
  const cars = race.traffic.filter((car) => car.cross === 0);
  const crossed = new Set();
  for (let tick = 0; tick < 60 * 50; tick++) {
    const before = cars.map((car) => car.x);
    const signal = getSignal(CROSSINGS[0], race.elapsed);
    race.step(1 / 60);
    cars.forEach((car, index) => {
      if (before[index] * car.x >= 0 || Math.abs(before[index] - car.x) > 1)
        return;
      assert.equal(signal.phase, 'red');
      crossed.add(Math.sign(car.x));
    });
  }
  assert.equal(crossed.size, 2);
});

test('ordinary cross streets have moving cars in both directions along the route', () => {
  const race = new Race(() => 0.5);
  const ordinary = race.traffic.filter(car => car.cross >= CROSSINGS.length);
  const streets = CROSS_STREETS.filter(({ distance }) =>
    distance > 16 && distance < TRACK_LENGTH - 16 &&
    STOPS.every(stop => Math.abs(stop.distance - distance) > 16) &&
    !CROSSINGS.some(crossing => crossing.distance + 5 === distance));
  assert.deepEqual(ordinary.map(car => car.distance + car.direction * 3.75), streets.map(street => street.distance));
  assert.deepEqual(new Set(ordinary.map(car => car.direction)), new Set([-1, 1]));
  assert.ok(new Set(ordinary.map(car => car.x)).size > 2);
  assert.ok(new Set(ordinary.map(car => Math.abs(car.body.velocity.x))).size > 1);
  for (const car of ordinary) {
    assert.ok(car.x > ROAD_LIMITS.min && car.x < ROAD_LIMITS.max);
    assert.ok(car.body.velocity.x * car.direction > 0);
  }
});

test('ordinary cross traffic waits outside an occupied carriageway and then clears it', () => {
  const race = new Race(() => 0.5);
  const car = race.traffic.find(vehicle => vehicle.cross >= CROSSINGS.length && vehicle.direction === 1);
  assert.ok(car, 'An eastbound car uses an unsignalized street.');
  for (const other of race.traffic) {
    if (other !== car) race.world.removeBody(other.body);
  }
  race.traffic = [car];
  race.trafficOrder = [];
  car.body.position.x = car.x = -24;
  car.body.velocity.x = 6;
  race.player.position.z = -car.distance;
  for (let i = 0; i < 240; i++) race.step(TICK);
  assert.ok(car.x > -22 && car.x + car.halfLength < -11.5);
  assert.ok(Math.abs(car.body.velocity.x) < 0.4);
  race.player.position.z -= 55;
  for (let i = 0; i < 420; i++) {
    const old = car.x;
    race.step(TICK);
    assert.ok(car.x >= old && car.x - old < 0.35);
  }
  assert.ok(car.x - car.halfLength > 11.5);
});

test('recycled avenue traffic leaves room for a car already crossing its lane', () => {
  const race = new Race(() => 0.5);
  const cross = race.traffic.find(car => car.cross >= CROSSINGS.length && car.direction === 1);
  const through = race.traffic.find(car => car.cross < 0 && car.lane === 0);
  cross.body.position.x = cross.x = -9;
  cross.body.velocity.x = 10;
  race.placeVehicle(through, cross.distance - 13, [cross], 1);
  assert.ok(through.distance - through.halfLength > cross.distance + cross.halfWidth);
});
