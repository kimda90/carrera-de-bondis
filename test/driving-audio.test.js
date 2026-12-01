import assert from 'node:assert/strict';
import test from 'node:test';
import { createDrivingAudio } from '../src/driving-audio.js';

function drive() {
  const race = {
    elapsed: 0,
    timeLeft: 20,
    stopIndex: 0,
    boarding: false,
    boarded: 0,
    alighted: 0,
    lastService: null,
    offRoute: false,
    crashes: 0,
    violations: 0,
    nearMisses: 0,
    combo: 0,
    x: 0,
    distance: 0,
    heading: 0,
    yawRate: 0,
    player: { velocity: { x: 0, z: 0 } },
    traffic: [],
  };
  const heard = [];
  const audio = {
    play: (cue, intensity) => heard.push({ cue, intensity, at: race.elapsed }),
    doors: () => audio.play('doors'),
    hit: () => audio.play('hit'),
    beep: () => audio.play('beep'),
  };
  const update = createDrivingAudio(race, audio);
  return { race, update, heard, cues: () => heard.map(({ cue }) => cue) };
}

test('service sounds include the final boarder once across repeated snapshots', () => {
  const { race, update, cues } = drive();
  Object.assign(race, { boarding: true, timeLeft: 0 });
  update({});
  race.alighted = 1;
  update({});
  race.boarded = 1;
  update({});
  Object.assign(race, {
    stopIndex: 1,
    timeLeft: 20,
    boarded: 0,
    alighted: 0,
    boarding: false,
  });
  race.lastService = {
    boarded: 2,
    alighted: 1,
    timing: 'on-time',
    complete: true,
  };
  update({});
  race.lastService = { ...race.lastService };
  update({});
  assert.deepEqual(cues(), [
    'doors',
    'onTime',
    'alight',
    'board',
    'board',
    'doorsClose',
    'complete',
  ]);
});

test('a serviced bus whistles once as it pulls away, and an omitted stop stays silent', () => {
  const { race, update, cues } = drive();
  Object.assign(race, {
    stopIndex: 1,
    lastService: { complete: true, boarded: 2, alighted: 1 },
  });
  update({ brake: true });
  update({ gas: true });
  assert.ok(!cues().includes('whistle'));
  race.player.velocity.z = -4;
  update({ gas: true });
  update({ gas: true });
  Object.assign(race, {
    stopIndex: 2,
    lastService: { complete: false, boarded: 0, alighted: 0 },
  });
  update({ gas: true });
  assert.equal(cues().filter((s) => s === 'whistle').length, 1);
});

test('tire squeal starts once per hard turn at speed', () => {
  const { race, update, cues } = drive();
  race.player.velocity.z = -3;
  race.yawRate = 2;
  update({ right: true });
  race.player.velocity.z = -30;
  race.yawRate = 0.1;
  update({ left: true });
  assert.ok(!cues().includes('skid'));
  race.yawRate = 0.5;
  update({ left: true });
  update({ left: true });
  race.yawRate = 0;
  update({});
  race.yawRate = -0.5;
  update({ right: true });
  assert.equal(cues().filter((s) => s === 'skid').length, 2);
});

test('late, early, skipped, and incomplete stops each sound at the penalty event', () => {
  const { race, update, cues } = drive();
  race.timeLeft = -3.1;
  update({});
  race.boarding = true;
  update({});
  race.stopIndex++;
  Object.assign(race, {
    boarding: false,
    timeLeft: 20,
    lastService: { timing: 'late', complete: false, boarded: 0, alighted: 0 },
  });
  update({});
  race.stopIndex++;
  race.lastService = {
    timing: 'missed',
    complete: false,
    boarded: 0,
    alighted: 0,
  };
  update({});
  race.boarding = true;
  race.timeLeft = 4;
  update({});
  update({});
  assert.deepEqual(cues(), [
    'penalty',
    'doors',
    'doorsClose',
    'penalty',
    'penalty',
    'doors',
    'penalty',
  ]);
});

test('reverse uses the signed velocity along the bus and repeats on simulation time', () => {
  const { race, update, heard } = drive();
  race.heading = Math.PI / 2;
  race.player.velocity.x = -12;
  const brake = { brake: true };
  update(brake);
  update(brake);
  race.player.velocity.x = 2;
  update({});
  assert.deepEqual(
    heard.map((s) => s.cue),
    ['brake'],
  );
  for (let frame = 0; frame <= 120; frame++) {
    race.elapsed = frame / 60;
    update(brake);
    update(brake);
  }
  const beeps = heard.filter((s) => s.cue === 'reverse');
  assert.equal(beeps.length, 3);
  assert.ok(beeps[1].at - beeps[0].at >= 0.7);
  assert.ok(beeps[2].at - beeps[1].at >= 0.7);
});

test('traffic proximity is distinct from a scored pass and hazards sound once', () => {
  const { race, update, heard, cues } = drive();
  const car = {
    x: 3,
    distance: 7,
    service: null,
    body: { velocity: { x: 0, z: 12 } },
  };
  race.traffic = [car, { ...car, x: -7, distance: 20, service: 'ambulance' }];
  update({});
  update({});
  assert.equal(cues().filter((s) => s === 'traffic').length, 1);
  assert.equal(cues().filter((s) => s === 'siren').length, 1);
  race.nearMisses = 1;
  race.combo = 4;
  update({});
  race.crashes = 1;
  race.violations = 1;
  update({});
  update({});
  assert.equal(cues().filter((s) => s === 'hit').length, 1);
  assert.equal(cues().filter((s) => s === 'penalty').length, 1);
  assert.deepEqual(
    heard.filter((s) => s.cue === 'pass').map((s) => s.intensity),
    [4],
  );
  race.elapsed = 3;
  update({});
  assert.equal(cues().filter((s) => s === 'siren').length, 2);
  assert.equal(cues().filter((s) => s === 'traffic').length, 1);
});
