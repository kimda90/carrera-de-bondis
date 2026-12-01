import { STOPS, TICK } from './race.js';
import { CROSSINGS, getSignal } from './transit.js';

const numbers = [
  'elapsed',
  'timeLeft',
  'heading',
  'lean',
  'steerAngle',
  'yawRate',
  'dwell',
  'recentHit',
  'served',
  'stopIndex',
  'passengers',
  'boarded',
  'alighted',
  'alightTarget',
  'damage',
  'crashes',
  'violations',
  'score',
  'combo',
  'bestCombo',
  'transported',
  'nearMisses',
];
const flags = [
  'boarding',
  'holdAtStop',
  'waitingForSignal',
  'finished',
  'disconnected',
  'offRoute',
];
const events = ['lastDamage', 'lastService', 'lastViolation', 'lastScore'];
const busFields = [
  'stopIndex',
  'dwell',
  'boarded',
  'alighted',
  'alightTarget',
  'passengers',
];
const stride = 5; // Across the road, along the road, heading, and both velocity components.
const playoutDelay = 0.09;

export function makeFrame(race, countdown) {
  const players = [];
  for (const [id, driver] of race.drivers) {
    const state = {
      id,
      slot: players.length,
      x: driver.x,
      distance: driver.distance,
      speed: driver.speed,
      vx: driver.player.velocity.x,
      vz: driver.player.velocity.z,
      failed: driver.failed,
      pickups: driver.serviceHistory.map((record) => record.boarded),
    };
    for (const key of numbers) state[key] = driver[key];
    for (const key of flags) state[key] = Boolean(driver[key]);
    for (const key of events) state[key] = driver[key] && { ...driver[key] };
    players.push(state);
  }
  const traffic = new Float32Array(race.traffic.length * stride);
  const buses = [];
  race.traffic.forEach((car, index) => {
    const { x, z } = car.body.velocity;
    const i = index * stride;
    traffic[i] = car.x;
    traffic[i + 1] = car.distance;
    traffic[i + 2] = car.heading;
    traffic[i + 3] = x;
    traffic[i + 4] = z;
    if (car.kind === 'bus')
      buses.push([...busFields.map((key) => car[key]), car.boarding]);
  });
  return {
    elapsed: race.groupElapsed,
    countdown,
    players,
    traffic: traffic.buffer,
    buses,
  };
}

function validPlayer(p, slot) {
  return (
    p &&
    typeof p.id === 'string' &&
    p.id.length > 0 &&
    p.id.length <= 100 &&
    p.slot === slot &&
    [...numbers, 'x', 'distance', 'speed', 'vx', 'vz'].every((key) =>
      Number.isFinite(p[key]),
    ) &&
    flags.every((key) => typeof p[key] === 'boolean') &&
    Number.isInteger(p.stopIndex) &&
    p.stopIndex >= 0 &&
    p.stopIndex <= STOPS.length &&
    p.alightTarget >= 0 &&
    p.alightTarget <= 32 &&
    p.boarded >= 0 &&
    p.boarded <= 32 &&
    (p.failed === null || p.failed === 'left') &&
    (p.lastScore === null ||
      (typeof p.lastScore?.label === 'string' &&
        p.lastScore.label.length <= 80 &&
        Number.isSafeInteger(p.lastScore.points))) &&
    (p.lastService === null ||
      (typeof p.lastService?.complete === 'boolean' &&
        [p.lastService.boarded, p.lastService.alighted].every(
          (count) => Number.isInteger(count) && count >= 0 && count <= 32,
        ))) &&
    Array.isArray(p.pickups) &&
    p.pickups.length <= STOPS.length &&
    p.pickups.every((n) => Number.isInteger(n) && n >= 0 && n <= 32) &&
    events.every(
      (key) => p[key] === null || (p[key] && Number.isFinite(p[key].elapsed)),
    )
  );
}

export function applyFrame(race, frame, ownId) {
  if (
    !frame ||
    !Number.isFinite(frame.elapsed) ||
    !Number.isFinite(frame.countdown) ||
    !Array.isArray(frame.players) ||
    frame.players.length > 8 ||
    !frame.players.every(validPlayer) ||
    !(frame.traffic instanceof ArrayBuffer) ||
    frame.traffic.byteLength !== race.traffic.length * stride * 4 ||
    !Array.isArray(frame.buses) ||
    frame.buses.length !==
      race.traffic.filter((car) => car.kind === 'bus').length
  )
    return false;
  const me = frame.players.find((p) => p.id === ownId);
  const traffic = new Float32Array(frame.traffic);
  if (
    !me ||
    new Set(frame.players.map((p) => p.id)).size !== frame.players.length ||
    !traffic.every(Number.isFinite) ||
    !frame.buses.every(
      (row) =>
        Array.isArray(row) &&
        row.length === busFields.length + 1 &&
        busFields.every(
          (_, i) => Number.isFinite(row[i]) && row[i] >= 0 && row[i] <= 100,
        ) &&
        Number.isInteger(row[0]) &&
        row[0] <= STOPS.length &&
        typeof row[busFields.length] === 'boolean',
    )
  )
    return false;

  race.groupElapsed = frame.elapsed;
  race.player.position.set(me.x, race.player.position.y, -me.distance);
  race.player.quaternion.setFromEuler(0, me.heading, 0);
  race.player.velocity.set(me.vx, 0, me.vz);
  if (race.passengers !== me.passengers) {
    race.passengers = me.passengers;
    race.setMass();
  }
  for (const key of numbers) race[key] = me[key];
  for (const key of flags) race[key] = me[key];
  race.failed = me.failed;
  for (const key of events) {
    if (race[key]?.elapsed !== me[key]?.elapsed) race[key] = me[key];
  }
  race.serviceHistory = me.pickups.map((boarded) => ({ boarded }));
  race.signals = CROSSINGS.map((crossing) =>
    getSignal(crossing, frame.elapsed),
  );
  race.peers ??= new Map();
  race.peers.clear();
  for (const p of frame.players)
    if (p.id !== ownId && !p.failed && !p.finished && !p.disconnected)
      race.peers.set(p.id, { ...p });

  let bus = 0;
  race.traffic.forEach((car, index) => {
    const i = index * stride;
    car.x = traffic[i];
    car.distance = traffic[i + 1];
    car.heading = traffic[i + 2];
    car.body.position.set(car.x, car.body.position.y, -car.distance);
    car.body.quaternion.setFromEuler(0, car.heading, 0);
    car.body.velocity.set(traffic[i + 3], 0, traffic[i + 4]);
    if (car.kind !== 'bus') return;
    const row = frame.buses[bus++];
    busFields.forEach((key, field) => {
      car[key] = row[field];
    });
    car.boarding = row[busFields.length];
  });
  return true;
}

function turnBetween(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function createFramePlayback(race, ownId) {
  const frames = [];
  const inputs = [];
  let clock = 0, age = 0, remainder = 0;
  let offsetX = 0, offsetZ = 0, offsetHeading = 0;

  function predict(input) {
    race.drive(input);
    const { position, velocity } = race.player;
    position.x += velocity.x * TICK;
    position.z += velocity.z * TICK;
  }

  function receive(frame, roundTrip = 0) {
    const previous = frames.at(-1);
    if (previous && frame?.elapsed < previous.elapsed) return false;
    const x = race.x, z = race.player.position.z, heading = race.heading;
    if (!applyFrame(race, frame, ownId)) return false;
    const resync = !previous || age > 0.5 || frame.elapsed - previous.elapsed > 0.5;
    if (resync) {
      frames.length = inputs.length = 0;
      clock = frame.elapsed - playoutDelay;
      remainder = 0;
    }
    // The host clock stands still during the countdown and after the last finish.
    if (frames.at(-1)?.elapsed === frame.elapsed) frames.pop();
    frames.push({ ...frame, traffic: new Float32Array(frame.traffic) });
    if (frames.length > 12) frames.shift();
    age = offsetX = offsetZ = offsetHeading = 0;
    if (resync || frame.countdown || race.finished || race.failed) return true;
    // Replay the local controls that are still in flight on the round trip.
    const ticks = Math.min(inputs.length, Math.round(roundTrip / TICK));
    for (let i = inputs.length - ticks; i < inputs.length; i++) predict(inputs[i]);
    if (Math.hypot(x - race.x, z - race.player.position.z) < 12) {
      offsetX = x - race.x;
      offsetZ = z - race.player.position.z;
      offsetHeading = turnBetween(race.heading, heading);
      race.player.position.x = x;
      race.player.position.z = z;
      race.heading = heading;
    }
    return true;
  }

  function advance(dt, input) {
    const latest = frames.at(-1);
    if (!latest || latest.countdown || dt <= 0) return;
    const predictionTime = Math.min(dt, Math.max(0, 0.25 - age));
    age += dt;
    if (predictionTime > 0 && !race.finished && !race.failed) {
      race.player.position.x -= offsetX;
      race.player.position.z -= offsetZ;
      race.heading -= offsetHeading;
      remainder += predictionTime;
      while (remainder >= TICK) {
        predict(input);
        inputs.push(input);
        if (inputs.length > 15) inputs.shift();
        remainder -= TICK;
      }
      const decay = Math.exp(-predictionTime * 14);
      offsetX *= decay;
      offsetZ *= decay;
      offsetHeading *= decay;
      race.player.position.x += offsetX;
      race.player.position.z += offsetZ;
      race.heading += offsetHeading;
    }
    // A short playout delay absorbs bursts. Correct clock drift without rewinding.
    if (clock < frames[0].elapsed - 0.12) clock = latest.elapsed - playoutDelay;
    const drift = latest.elapsed - playoutDelay - clock;
    const rate = Math.max(0.9, Math.min(1.1, 1 + drift * 2));
    clock = Math.min(clock + dt * rate, latest.elapsed + 0.12);
    while (frames.length > 1 && frames[1].elapsed <= clock) frames.shift();
    const [a, b = a] = frames;
    const fraction = a === b ? 0 : Math.max(0, (clock - a.elapsed) / (b.elapsed - a.elapsed));
    const ahead = Math.max(0, clock - b.elapsed);
    race.groupElapsed = Math.max(a.elapsed, clock);
    for (let index = 0; index < race.traffic.length; index++) {
      const car = race.traffic[index];
      const i = index * stride;
      const dx = b.traffic[i] - a.traffic[i];
      const ds = b.traffic[i + 1] - a.traffic[i + 1];
      // Recycled vehicles appear at a new location without crossing the whole street.
      const t = Math.abs(dx) > 40 || Math.abs(ds) > 40 ? 0 : fraction;
      car.x = a.traffic[i] + dx * t + b.traffic[i + 3] * ahead;
      car.distance = a.traffic[i + 1] + ds * t - b.traffic[i + 4] * ahead;
      car.heading = a.traffic[i + 2] + turnBetween(a.traffic[i + 2], b.traffic[i + 2]) * t;
    }
    for (const [id, peer] of race.peers) {
      const from = a.players.find((driver) => driver.id === id);
      const to = b.players.find((driver) => driver.id === id);
      if (!from || !to) continue;
      peer.x = from.x + (to.x - from.x) * fraction + to.vx * ahead;
      peer.distance = from.distance + (to.distance - from.distance) * fraction - to.vz * ahead;
      peer.heading = from.heading + turnBetween(from.heading, to.heading) * fraction;
    }
  }
  return { receive, advance };
}

export function rankPlayers(players) {
  const category = (p) => (p.finished ? 0 : p.failed || p.disconnected ? 2 : 1);
  return [...players].sort(
    (a, b) =>
      category(a) - category(b) ||
      (category(a) !== 2 ? b.score - a.score : 0) ||
      (a.finished ? a.elapsed - b.elapsed : b.distance - a.distance) ||
      a.slot - b.slot,
  );
}
