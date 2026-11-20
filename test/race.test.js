import assert from 'node:assert/strict';
import test from 'node:test';
import { Race, STOPS, TRACK_LENGTH } from '../src/race.js';

function ticks(race, count, keys = {}) {
  for (let i = 0; i < count; i++) race.step(1 / 60, keys);
}

// A keyboard driver uses the same four digital inputs as the player.
function keyboard(race) {
  const station = STOPS[race.stopIndex];
  const remaining = station ? station.distance - race.distance : Infinity;
  const speed = race.speed / 3.6;
  const targetSpeed = Math.min(
    34,
    Math.sqrt(Math.max(0, (remaining - 1) * 23)),
  );
  const stopped = Math.abs(remaining) < 5;
  const targetHeading = -Math.max(
    -0.42,
    Math.min(0.42, (9 - race.x) / Math.max(5, speed * 0.8)),
  );
  const correction = targetHeading - race.heading - race.yawRate * 0.31;
  return {
    gas: !stopped && speed < targetSpeed,
    brake: stopped || speed > targetSpeed + 0.1,
    left: correction > 0.018,
    right: correction < -0.018,
  };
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

test('four stops and dense traffic are playable with keyboard inputs', () => {
  const race = new Race();
  assert.equal(race.traffic.filter((v) => v.kind === 'car').length, 34);
  const buses = race.traffic.filter((v) => v.kind === 'bus');
  assert.equal(buses.length, 4);
  const boarded = new Map();
  const departed = new Set();
  let lastStop = 0;
  for (let i = 0; i < 60 * 205 && !race.finished && !race.failed; i++) {
    const parked = race.boarding;
    const position = race.distance;
    race.step(1 / 60, parked ? { gas: true, left: true } : keyboard(race));
    if (parked) {
      assert.equal(race.distance, position);
      assert.equal(race.speed, 0);
    }
    for (const bus of buses) {
      if (bus.boarding) {
        boarded.set(bus.id, bus.stopIndex);
        assert.ok(Math.abs(bus.distance - STOPS[bus.stopIndex].distance) < 1);
        assert.ok(bus.dwell >= 0 && bus.dwell < 1);
      } else if (
        boarded.has(bus.id) &&
        bus.stopIndex > boarded.get(bus.id) &&
        -bus.body.velocity.z > 1 &&
        bus.x < 8
      ) {
        departed.add(bus.id);
      }
    }
    if (race.served > lastStop) {
      assert.ok(
        Math.abs(race.distance - STOPS[lastStop].distance) <= 13 &&
          race.x >= 7.5,
      );
      lastStop++;
      assert.equal(
        race.passengers,
        3 +
          STOPS.slice(0, lastStop).reduce((n, s) => n + s.board - s.alight, 0),
      );
    }
  }
  assert.equal(
    departed.size,
    buses.length,
    'Every other bus stops, boards, and rejoins traffic.',
  );
  assert.equal(race.failed, null);
  assert.ok(race.finished && race.timeLeft > 0);
  assert.equal(race.served, STOPS.length);
  assert.equal(race.distance, TRACK_LENGTH);
  const time = race.elapsed;
  ticks(race, 15, { gas: true });
  assert.equal(race.elapsed, time);
});

test('failure freezes the race and retry restores the previous stop', () => {
  const race = new Race();
  ticks(race, 60 * 40);
  assert.equal(race.failed, 'time');
  race.retry();
  let impactLoss = 0;
  for (let i = 0; i < 60 * 40 && !race.failed; i++) {
    const before = race.speed;
    race.step(1 / 60, { gas: true });
    if (race.recentHit === 1)
      impactLoss = Math.max(impactLoss, before - race.speed);
  }
  assert.ok(impactLoss > 5);
  assert.equal(race.failed, 'missed');
  assert.ok(race.missedStop);
  race.retry();
  while (!race.served && !race.failed) race.step(1 / 60, keyboard(race));
  assert.equal(race.served, 1);
  const savedDistance = race.distance;
  const passengers = race.passengers;
  ticks(race, 60 * 70);
  assert.equal(race.failed, 'time');
  race.retry();
  assert.equal(race.failed, null);
  assert.equal(race.served, 1);
  assert.equal(race.distance, savedDistance);
  assert.equal(race.passengers, passengers);
  assert.equal(race.speed, 0);
  assert.ok(race.timeLeft >= 42);
  race.reset();
  assert.equal(race.stopIndex, 0);
  assert.equal(race.distance, 0);
  assert.equal(race.passengers, 3);
});
