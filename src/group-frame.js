import { STOPS } from './race.js';
import { CROSSINGS, getSignal } from './transit.js';

const numbers = [
  'elapsed',
  'timeLeft',
  'heading',
  'lean',
  'steerAngle',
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
  'penaltySeconds',
  'cleanBonusSeconds',
];
const flags = ['boarding', 'waitingForSignal', 'finished', 'disconnected'];
const events = ['lastDamage', 'lastService', 'lastViolation'];
const busFields = [
  'stopIndex',
  'dwell',
  'boarded',
  'alighted',
  'alightTarget',
  'passengers',
];
const stride = 5; // Across the road, along the road, heading, and both velocity components.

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
      result: driver.finished
        ? Math.max(
            0,
            driver.elapsed + driver.penaltySeconds - driver.cleanBonusSeconds,
          )
        : null,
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
    traffic.set([car.x, car.distance, car.heading, x, z], index * stride);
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
    [null, 'time', 'left'].includes(p.failed) &&
    (p.finished ? Number.isFinite(p.result) : p.result === null) &&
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
      race.peers.set(p.id, p);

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

export function rankPlayers(players) {
  const category = (p) => (p.finished ? 0 : p.failed || p.disconnected ? 2 : 1);
  return [...players].sort(
    (a, b) =>
      category(a) - category(b) ||
      (a.finished ? a.result - b.result : b.distance - a.distance) ||
      a.slot - b.slot,
  );
}
