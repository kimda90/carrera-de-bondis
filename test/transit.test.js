import assert from 'node:assert/strict';
import test from 'node:test';
import { Race } from '../src/race.js';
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
