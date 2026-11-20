import { Body, Box, SAPBroadphase, Vec3, World } from 'cannon-es';
import { CROSSINGS, getSignal } from './transit.js';

export const TRACK_LENGTH = 3000;
export const STOPS = [
  { distance: 450, name: 'San Juan', x: 9, board: 5, alight: 1, bonus: 54 },
  {
    distance: 1130,
    name: 'Avenida de Mayo',
    x: 9,
    board: 6,
    alight: 3,
    bonus: 70,
  },
  { distance: 1930, name: 'Lavalle', x: 9, board: 5, alight: 4, bonus: 64 },
  { distance: 2670, name: 'Santa Fe', x: 9, board: 4, alight: 6, bonus: 29 },
];
const TICK = 1 / 60;
const TOP_SPEED = 36;
const WHEELBASE = 4.75;
const REAR_AXLE = 2.04;
const LANES = [-8.5, -4.25, 0, 4.25, 8.5];
const COLORS = [
  0x242b34, 0x82bcb3, 0xd46b47, 0xf0dfb6, 0x90a6bd, 0xd88a55, 0x758d95,
  0xd5c8a9,
];
const BUS_COLORS = [0xc54f3b, 0x4b719d, 0x52836b, 0x936c9a];
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

const EMPTY_MASS = 4800;
const PERSON_MASS = 75;
const EMERGENCY = {
  police: [0.9, 0.85, 2.15, 1650],
  ambulance: [1.05, 1.375, 2.75, 3400],
  fire: [1.175, 1.5, 3.35, 8200],
};

function headingOf(body) {
  return 2 * Math.atan2(body.quaternion.y, body.quaternion.w);
}

function loadPassengers(body, passengers) {
  body.mass = EMPTY_MASS + passengers * PERSON_MASS;
  body.updateMassProperties();
}

function prepareStop(bus) {
  bus.boarding = false;
  bus.dwell = bus.boarded = bus.alighted = 0;
  bus.alightTarget = Math.min(
    bus.passengers,
    STOPS[bus.stopIndex]?.alight || 0,
  );
}

function transferPassengers(bus, body, stop) {
  const duration = 0.4 + 0.55 * (bus.alightTarget + stop.board);
  bus.dwell = Math.min(1, bus.dwell + TICK / duration);
  const alighted = Math.min(
    bus.alightTarget,
    Math.floor((bus.dwell / 0.4) * bus.alightTarget + 1e-8),
  );
  const boarded = Math.max(
    0,
    Math.floor(((bus.dwell - 0.4) / 0.6) * stop.board + 1e-8),
  );
  if (alighted === bus.alighted && boarded === bus.boarded) return;
  bus.passengers += boarded - bus.boarded - (alighted - bus.alighted);
  bus.alighted = alighted;
  bus.boarded = boarded;
  loadPassengers(body, bus.passengers);
}

function firstAhead(lane, distance) {
  let low = 0,
    high = lane.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (lane[middle].distance <= distance) low = middle + 1;
    else high = middle;
  }
  return low;
}

class Driver {
  constructor(world) {
    this.world = world;
    this.player = new Body({
      mass: EMPTY_MASS,
      linearDamping: 0,
      angularDamping: 0.98,
      shape: new Box(new Vec3(1.28, 1.44, 3.8)),
    });
    this.player.linearFactor.set(1, 0, 1);
    this.player.angularFactor.set(0, 1, 0);
    this.world.addBody(this.player);
    this.hitTimes = new Map();
    this.player.addEventListener('collide', ({ body, contact }) => {
      const impact = Math.abs(contact.getImpactVelocityAlongNormal());
      if (
        impact < 2.7 ||
        this.elapsed - (this.hitTimes.get(body.id) ?? -10) < 1.3
      )
        return;
      this.hitTimes.set(body.id, this.elapsed);
      const amount = Math.ceil(clamp((impact - 2) * 1.35, 1, 24));
      const penalty = Math.max(1, Math.round(amount / 5));
      this.damage = Math.min(100, this.damage + amount);
      this.crashes++;
      this.recentHit = 1;
      this.penalize(penalty);
      this.lastDamage = {
        elapsed: this.elapsed,
        damage: this.damage,
        amount,
        penalty,
        impact: impact * 3.6,
      };
    });
  }

  resetDriver(x = 0, distance = 0) {
    this.checkpoint = {
      distance,
      x,
      timeLeft: 68,
      served: 0,
      stopIndex: 0,
      passengers: 3,
      elapsed: 0,
      damage: 0,
      crashes: 0,
      violations: 0,
      lastService: null,
      lastDamage: null,
      lastViolation: null,
      penaltySeconds: 0,
      cleanBonusSeconds: 0,
      penalizedCrossings: [],
      serviceHistory: [],
    };
    this.restoreDriver();
  }

  restoreDriver() {
    const saved = this.checkpoint;
    this.elapsed = saved.elapsed;
    this.timeLeft = saved.timeLeft;
    for (const field of [
      'served',
      'stopIndex',
      'passengers',
      'damage',
      'crashes',
      'violations',
      'lastService',
      'lastDamage',
      'lastViolation',
      'penaltySeconds',
      'cleanBonusSeconds',
    ])
      this[field] = saved[field];
    this.penalizedCrossings = new Set(saved.penalizedCrossings);
    this.serviceHistory = saved.serviceHistory.slice();
    this.cleanStart = this.crashes + this.violations;
    this.disconnected = false;
    this.finished = false;
    this.failed = null;
    this.missedStop = this.waitingForSignal = false;
    this.remainder = this.recentHit = 0;
    prepareStop(this);
    this.heading = this.lean = this.steerAngle = this.yawRate = 0;
    this.setMass();
    this.player.position.set(saved.x, 1.44, -saved.distance);
    this.player.velocity.setZero();
    this.player.angularVelocity.setZero();
    this.player.quaternion.set(0, 0, 0, 1);
    this.player.aabbNeedsUpdate = true;
    this.hitTimes.clear();
  }

  setMass() {
    loadPassengers(this.player, this.passengers);
  }

  penalize(seconds) {
    this.penaltySeconds += seconds;
    this.timeLeft = Math.max(0, this.timeLeft - seconds);
  }

  get distance() {
    return Math.max(0, -this.player.position.z);
  }
  get x() {
    return this.player.position.x;
  }
  get speed() {
    return Math.hypot(this.player.velocity.x, this.player.velocity.z) * 3.6;
  }
  get massKg() {
    return this.player.mass;
  }
  get waiting() {
    const stop = STOPS[this.stopIndex];
    return stop
      ? stop.board - this.boarded + this.alightTarget - this.alighted
      : 0;
  }
  get nose() {
    return (
      this.distance +
      3.8 * Math.abs(Math.cos(this.heading)) +
      1.28 * Math.abs(Math.sin(this.heading))
    );
  }

  drive(input) {
    const velocity = this.player.velocity;
    const sin = Math.sin(this.heading),
      cos = Math.cos(this.heading);
    const forward = -velocity.x * sin - velocity.z * cos;
    const load = this.massKg / EMPTY_MASS;
    const steer = Number(Boolean(input.left)) - Number(Boolean(input.right));
    const steeringLimit = Math.min(
      0.53,
      Math.atan((WHEELBASE * 10.6) / load / Math.max(1, forward * forward)),
    );
    this.steerAngle +=
      ((steer * steeringLimit - this.steerAngle) * TICK) /
      ((steer ? 0.18 : 0.12) + TICK);
    let targetYaw = (forward * Math.tan(this.steerAngle)) / WHEELBASE;
    if (this.heading * targetYaw > 0)
      targetYaw *= Math.max(0, 1 - (this.heading / 0.97) ** 4);
    this.yawRate += ((targetYaw - this.yawRate) * TICK) / (0.13 * load + TICK);
    if (Math.abs(forward) < 0.07) this.yawRate = 0;
    this.heading += this.yawRate * TICK;
    const resistance = ((input.brake ? 18 : 1.8) * TICK) / load;
    const speed =
      input.gas && !input.brake && forward <= TOP_SPEED
        ? Math.min(TOP_SPEED, forward + ((8.2 - 0.12 * forward) * TICK) / load)
        : forward - clamp(forward, -resistance, resistance);
    // The rear axle follows the curve. Its rotation gives the bus center a lateral speed.
    const targetSide = -REAR_AXLE * this.yawRate;
    const nextSin = Math.sin(this.heading),
      nextCos = Math.cos(this.heading);
    const sideSpeed = velocity.x * nextCos - velocity.z * nextSin;
    const side =
      sideSpeed +
      ((targetSide - sideSpeed) * TICK) / (0.11 * load * load + TICK);
    velocity.set(
      -nextSin * speed + nextCos * side,
      0,
      -nextCos * speed - nextSin * side,
    );
    const cornerLoad = clamp(-this.yawRate * speed * 0.012, -0.16, 0.16);
    this.lean += ((cornerLoad - this.lean) * TICK) / (0.18 + TICK);
    this.player.quaternion.setFromEuler(0, this.heading, 0);
    this.player.aabbNeedsUpdate = true;
  }

  trafficRules(oldNose, drivers) {
    this.waitingForSignal = false;
    const nose = this.nose;
    for (let index = 0; index < CROSSINGS.length; index++) {
      const crossing = CROSSINGS[index],
        signal = this.signals[index];
      const gap = crossing.stopLine - nose;
      if (
        !this.boarding &&
        this.speed < 1.6 &&
        gap >= -0.05 &&
        gap < 105 &&
        signal.phase !== 'green'
      ) {
        this.waitingForSignal =
          gap < 24 ||
          this.traffic.some(
            (car) =>
              car.distance > this.distance &&
              car.distance - this.distance < 17 &&
              Math.abs(car.x - this.x) < 2.5 &&
              Math.abs(car.body.velocity.z) < 1,
          ) ||
          drivers.some(
            (other) =>
              other !== this &&
              other.distance > this.distance &&
              other.distance - this.distance < 17 &&
              Math.abs(other.x - this.x) < 2.5 &&
              other.speed < 3.6,
          );
      }
      if (this.penalizedCrossings.has(index) || nose <= oldNose) continue;
      const entersLine =
        oldNose < crossing.stopLine && nose >= crossing.stopLine;
      const entersWalk =
        oldNose < crossing.distance - 1 && nose >= crossing.distance - 1;
      const reason =
        signal.pedestrians && (entersLine || entersWalk)
          ? 'pedestrian'
          : entersLine && signal.phase === 'red'
            ? 'red'
            : null;
      if (!reason) continue;
      this.penalizedCrossings.add(index);
      this.violations++;
      this.penalize(4);
      this.lastViolation = {
        elapsed: this.elapsed,
        distance: crossing.distance,
        reason,
        penalty: 4,
      };
    }
  }

  finishService() {
    const stop = STOPS[this.stopIndex],
      waiting = this.waiting;
    const complete = waiting === 0,
      bonus = complete ? stop.bonus : 0;
    const cleanBonus =
      complete && this.crashes + this.violations === this.cleanStart ? 4 : 0;
    const penalty = 2 * waiting;
    this.penalize(penalty);
    this.cleanBonusSeconds += cleanBonus;
    this.timeLeft += bonus + cleanBonus;
    if (complete) this.served++;
    this.lastService = {
      name: stop.name,
      distance: stop.distance,
      elapsed: this.elapsed,
      boarded: this.boarded,
      alighted: this.alighted,
      waiting,
      leftAtCurb: stop.board - this.boarded,
      complete,
      bonus,
      cleanBonus,
      penalty,
    };
    this.serviceHistory[this.stopIndex] = this.lastService;
    this.stopIndex++;
    this.cleanStart = this.crashes + this.violations;
    prepareStop(this);
    if (this.timeLeft > 0)
      this.checkpoint = {
        distance: this.distance,
        x: this.x,
        served: this.served,
        stopIndex: this.stopIndex,
        timeLeft: this.timeLeft,
        passengers: this.passengers,
        elapsed: this.elapsed,
        damage: this.damage,
        crashes: this.crashes,
        violations: this.violations,
        lastService: this.lastService,
        lastDamage: this.lastDamage,
        lastViolation: this.lastViolation,
        penaltySeconds: this.penaltySeconds,
        cleanBonusSeconds: this.cleanBonusSeconds,
        penalizedCrossings: [...this.penalizedCrossings],
        serviceHistory: this.serviceHistory.slice(),
      };
  }

  updateStops(input) {
    const stop = STOPS[this.stopIndex];
    if (!stop) return;
    const delta = this.distance - stop.distance;
    const atCurb = Math.abs(delta) <= 13 && this.x >= 7.5;
    if (
      delta > 13 ||
      (this.boarding && ((input.gas && !input.brake) || !atCurb))
    ) {
      this.missedStop = delta > 13;
      this.finishService();
      return;
    }
    if (!this.boarding) {
      if (!atCurb || this.speed > 0.6 || input.gas) return;
      this.boarding = true;
    }
    if (this.speed > 0.6) return;
    transferPassengers(this, this.player, stop);
    if (this.dwell === 1) this.finishService();
  }

  finishTick(input, drivers) {
    this.heading = headingOf(this.player);
    this.elapsed += TICK;
    this.trafficRules(this.oldNose, drivers);
    if (!this.waitingForSignal)
      this.timeLeft = Math.max(0, this.timeLeft - TICK);
    this.updateStops(input);
    if (this.timeLeft === 0) this.failed = 'time';
    if (
      !this.failed &&
      this.stopIndex === STOPS.length &&
      this.distance >= TRACK_LENGTH
    ) {
      this.player.position.z = -TRACK_LENGTH;
      this.finished = true;
    }
  }
}

export class Race extends Driver {
  constructor() {
    super(new World());
    this.world.broadphase = new SAPBroadphase(this.world);
    this.world.broadphase.axisIndex = 2;
    this.world.defaultContactMaterial.friction = 0.14;
    this.world.defaultContactMaterial.restitution = 0.08;
    for (const side of [-1, 1]) {
      this.world.addBody(
        new Body({
          mass: 0,
          collisionFilterGroup: 2,
          shape: new Box(new Vec3(0.5, 2.5, TRACK_LENGTH / 2 + 700)),
          position: new Vec3(12.8 * side, 1, -TRACK_LENGTH / 2),
        }),
      );
    }
    this.lanes = LANES.map(() => []);
    this.traffic = Array.from({ length: 89 }, (_, id) => {
      const isBus = id >= 85,
        style = isBus ? id - 85 : id % 3;
      const laneIndex = (id * 3 + 3) % 5;
      const lane = isBus ? 4.65 : LANES[laneIndex];
      const service =
        !isBus && id % 14 === 2
          ? ['police', 'ambulance', 'fire'][Math.floor(id / 14) % 3]
          : null;
      const [halfWidth, halfHeight, halfLength, mass] = isBus
        ? [1.28, 1.44, 3.8, EMPTY_MASS]
        : EMERGENCY[service] || [0.94, 0.77, 2.05, 1280 + (id % 4) * 100];
      const body = new Body({
        mass,
        shape: new Box(new Vec3(halfWidth, halfHeight, halfLength)),
        linearDamping: 0,
        angularDamping: 0.88,
      });
      body.linearFactor.set(1, 0, 1);
      body.angularFactor.set(0, 1, 0);
      this.world.addBody(body);
      return {
        id,
        cross: id >= 71 && !isBus ? (id - 71) % CROSSINGS.length : -1,
        kind: isBus ? 'bus' : 'car',
        style,
        service,
        lane,
        body,
        halfWidth,
        halfHeight,
        halfLength,
        start: isBus
          ? [67, 184, 308, 353][style]
          : 25 +
            Math.floor(id / 15) * 140 +
            Math.floor((id % 15) / 5) * 11 +
            laneIndex * 2.3 +
            (id % 3) * 1.2,
        color: isBus
          ? BUS_COLORS[style]
          : style === 2
            ? 0x252e35
            : COLORS[id % COLORS.length],
        cruise: isBus
          ? 13 + style * 1.7
          : [18, 14, 16, 12, 24][laneIndex] + ((id * 7) % 10) * 0.83,
      };
    });
    this.trafficOrder = this.traffic.filter((car) => car.cross < 0);
    this.soloDrivers = [this];
    this.drivers = new Map();
    this.reset();
  }

  reset() {
    for (const driver of this.drivers.values()) {
      if (driver !== this) this.world.removeBody(driver.player);
    }
    this.drivers.clear();
    if (!this.player.world) this.world.addBody(this.player);
    this.resetDriver();
    this.resetTraffic();
  }

  retry() {
    this.restoreDriver();
    this.resetTraffic();
  }

  resetTraffic() {
    this.groupElapsed = this.elapsed;
    this.signals = CROSSINGS.map((c) => getSignal(c, this.elapsed));
    const placed = [];
    for (const car of this.traffic) {
      if (car.cross >= 0) {
        this.resetCrossCar(car);
        continue;
      }
      this.placeVehicle(car, this.distance + car.start, placed, 1);
      placed.push(car);
    }
    this.world.broadphase.dirty = true;
  }

  startGroup(ids) {
    if (
      !Array.isArray(ids) ||
      ids.length < 1 ||
      ids.length > 8 ||
      new Set(ids).size !== ids.length
    ) {
      throw new Error('Invalid starting grid.');
    }
    this.reset();
    ids.forEach((id, index) => {
      const driver = index === 0 ? this : new Driver(this.world);
      const row = Math.floor(index / 4);
      const rowSize = Math.min(4, ids.length - row * 4);
      const x = ((index % 4) - (rowSize - 1) / 2) * 4.25;
      driver.resetDriver(x, ids.length > 4 && row === 0 ? 10 : 0);
      driver.traffic = this.traffic;
      driver.signals = this.signals;
      driver.id = id;
      this.drivers.set(id, driver);
    });
  }

  removeDriver(id) {
    const driver = this.drivers.get(id);
    if (!driver || driver.disconnected) return;
    driver.disconnected = true;
    if (!driver.finished && !driver.failed) driver.failed = 'left';
    this.world.removeBody(driver.player);
  }

  placeVehicle(
    car,
    candidate,
    occupied,
    direction,
    drivers = this.soloDrivers,
  ) {
    // Insert outside crossings and leave a gap around the entire vehicle.
    for (let attempt = 0; attempt < 60; attempt++) {
      // Buses enter the traffic stream with room to merge into the next stop.
      if (car.kind === 'bus') {
        const stop = STOPS.find(
          (s) => candidate > s.distance - 73 && candidate < s.distance + 49,
        );
        if (stop) {
          candidate = stop.distance + (direction > 0 ? 49 : -73);
          continue;
        }
      }
      const crossing = CROSSINGS.find(
        (c) =>
          candidate + car.halfLength > c.stopLine - 1 &&
          candidate - car.halfLength < c.distance + 2.4,
      );
      if (crossing) {
        candidate =
          direction > 0
            ? crossing.distance + 2.6 + car.halfLength
            : crossing.stopLine - 1.2 - car.halfLength;
        continue;
      }
      const player = drivers.find(
        (driver) =>
          Math.abs(driver.x - car.lane) < 2.7 &&
          Math.abs(driver.distance - candidate) < car.halfLength + 7.2,
      );
      if (player) {
        candidate = player.distance + direction * (car.halfLength + 7.5);
        continue;
      }
      const obstacle = occupied.find(
        (other) =>
          other !== car &&
          Math.abs(other.x - car.lane) < 2.7 &&
          Math.abs(other.distance - candidate) <
            car.halfLength + other.halfLength + 3.4,
      );
      if (!obstacle) break;
      candidate =
        obstacle.distance +
        direction * (car.halfLength + obstacle.halfLength + 3.7);
    }
    car.distance = candidate;
    car.x = car.lane;
    car.heading = car.dwell = 0;
    car.boarding = false;
    car.stopIndex = STOPS.findIndex((s) => s.distance >= candidate);
    if (car.stopIndex < 0) car.stopIndex = STOPS.length;
    if (car.kind === 'bus') {
      car.passengers = 12 + car.style;
      for (let i = 0; i < car.stopIndex; i++)
        car.passengers += STOPS[i].board - STOPS[i].alight;
      prepareStop(car);
      loadPassengers(car.body, car.passengers);
    }
    car.crossingIndex = CROSSINGS.findIndex(
      (c) => c.stopLine > candidate + car.halfLength,
    );
    if (car.crossingIndex < 0) car.crossingIndex = CROSSINGS.length;
    const crossing = CROSSINGS[car.crossingIndex];
    const gap = crossing
      ? crossing.stopLine - candidate - car.halfLength
      : Infinity;
    let initial =
      this.signals[car.crossingIndex]?.phase === 'green'
        ? car.cruise
        : Math.min(car.cruise, Math.sqrt(10 * Math.max(0, gap - 1.2)));
    // Match the queue speed before inserting a vehicle behind it.
    for (const other of occupied) {
      if (
        other === car ||
        other.distance <= candidate ||
        Math.abs(other.x - car.lane) > 2.7
      )
        continue;
      const room =
        other.distance - candidate - other.halfLength - car.halfLength;
      initial = Math.min(
        initial,
        Math.max(0, -other.body.velocity.z + (room - 2.5) * 0.55),
      );
    }
    for (const driver of drivers) {
      if (driver.distance <= candidate || Math.abs(driver.x - car.lane) >= 2.7)
        continue;
      initial = Math.min(
        initial,
        Math.max(
          0,
          -driver.player.velocity.z +
            (driver.distance - candidate - 3.8 - car.halfLength - 2.5) * 0.55,
        ),
      );
    }
    car.body.position.set(car.x, car.halfHeight, -candidate);
    car.body.velocity.set(0, 0, -initial);
    car.body.angularVelocity.setZero();
    car.body.quaternion.set(0, 0, 0, 1);
    car.body.aabbNeedsUpdate = true;
  }

  resetCrossCar(car) {
    const direction = car.id < 78 ? 1 : -1;
    car.x = -direction * 88;
    car.distance = CROSSINGS[car.cross].distance + (direction > 0 ? 6 : 10);
    car.heading = (-direction * Math.PI) / 2;
    car.body.collisionFilterMask = 1;
    car.body.position.set(car.x, car.halfHeight, -car.distance);
    car.body.quaternion.setFromEuler(0, car.heading, 0);
    car.body.velocity.setZero();
    car.body.angularVelocity.setZero();
    car.body.aabbNeedsUpdate = true;
  }

  moveTraffic(drivers) {
    for (const car of this.traffic) {
      if (car.cross < 0) continue;
      const dir = car.id < 78 ? 1 : -1;
      const progress = car.x * dir;
      const signal = this.signals[car.cross];
      const go = signal.phase === 'red' && signal.secondsLeft > 6;
      const gap = -17 - progress;
      const speed =
        go || gap < -0.4 ? 10 : Math.min(10, Math.max(0, gap) * 1.2);
      const velocity = car.body.velocity;
      velocity.x += clamp(dir * speed - velocity.x, -7 * TICK, 7 * TICK);
      const lane = CROSSINGS[car.cross].distance + (dir > 0 ? 6 : 10);
      velocity.z += clamp(car.distance - lane - velocity.z, -4, 4) * TICK;
      const angle = (-dir * Math.PI) / 2 - car.heading;
      car.body.angularVelocity.y +=
        (Math.sin(angle) * 6 - 3 * car.body.angularVelocity.y) * TICK;
    }
    this.trafficOrder.sort((a, b) => a.distance - b.distance);
    for (const lane of this.lanes) lane.length = 0;
    for (const car of this.trafficOrder) {
      for (let i = 0; i < LANES.length; i++) {
        if (Math.abs(car.x - LANES[i]) <= 2.7) this.lanes[i].push(car);
      }
    }

    for (let n = this.trafficOrder.length - 1; n >= 0; n--) {
      const car = this.trafficOrder[n],
        body = car.body;
      const current = -body.velocity.z;
      let wanted = car.cruise,
        targetX = car.lane;
      if (car.kind === 'bus') {
        const next = STOPS[car.stopIndex],
          previous = STOPS[car.stopIndex - 1];
        const remaining = next ? next.distance - car.distance : Infinity;
        const arrival = clamp((72 - remaining) / 52, 0, 1);
        const departure = previous
          ? clamp(1 - (car.distance - previous.distance) / 48, 0, 1)
          : 0;
        targetX += (9.2 - car.lane) * Math.max(arrival, departure);
        if (remaining < 65)
          wanted = Math.min(
            wanted,
            Math.sqrt(8 * Math.max(0, remaining - 0.05)),
            Math.max(0, remaining) * 1.45,
          );
        if (
          remaining < 0.36 &&
          remaining > -12 &&
          car.x > 8.1 &&
          current < 0.85
        ) {
          car.boarding = true;
          wanted = 0;
          transferPassengers(car, body, next);
          if (car.dwell === 1) {
            car.stopIndex++;
            prepareStop(car);
          }
        } else if (remaining < -12) {
          car.stopIndex++;
          prepareStop(car);
        }
      }

      let leaderGap = Infinity,
        leaderSpeed = 0;
      for (let i = 0; i < LANES.length; i++) {
        if (Math.abs(car.x - LANES[i]) > 2.7) continue;
        const lane = this.lanes[i],
          index = firstAhead(lane, car.distance);
        const front = lane[index];
        if (
          front &&
          Math.abs(front.x - car.x) < front.halfWidth + car.halfWidth + 0.38
        ) {
          const gap =
            front.distance - front.halfLength - car.distance - car.halfLength;
          if (gap < leaderGap) {
            leaderGap = gap;
            leaderSpeed = Math.max(0, -front.body.velocity.z);
          }
        }
      }
      for (const driver of drivers) {
        const playerGap = driver.distance - car.distance - 3.8 - car.halfLength;
        if (
          driver.distance > car.distance &&
          Math.abs(driver.x - car.x) < car.halfWidth + 1.55 &&
          playerGap < leaderGap
        ) {
          leaderGap = playerGap;
          leaderSpeed = Math.max(0, -driver.player.velocity.z);
        }
      }
      wanted = Math.min(
        wanted,
        Math.max(0, leaderSpeed + (leaderGap - 1.65) * 0.78),
      );
      // Keep braking distance and a reaction interval when the leader slows.
      const braking = 4.7,
        reaction = braking * 0.95;
      const safeSpeed =
        Math.sqrt(
          reaction * reaction +
            leaderSpeed * leaderSpeed +
            2 * braking * Math.max(0, leaderGap - 2.3),
        ) - reaction;
      wanted = Math.min(wanted, safeSpeed);
      const front = car.distance + car.halfLength;
      while (
        CROSSINGS[car.crossingIndex] &&
        front > CROSSINGS[car.crossingIndex].stopLine + 0.05
      )
        car.crossingIndex++;
      const crossing = CROSSINGS[car.crossingIndex];
      if (crossing) {
        const signal = this.signals[car.crossingIndex];
        const gap = crossing.stopLine - front;
        const canStopOnYellow =
          gap > (current * current) / 15 + 0.7 || current < 1;
        const blockedExit =
          leaderSpeed < 2 &&
          front + leaderGap < crossing.distance + 2.5 + 2 * car.halfLength;
        if (
          signal.phase === 'red' ||
          (signal.phase === 'yellow' && canStopOnYellow) ||
          blockedExit
        ) {
          const room = Math.max(0, gap - 0.8);
          wanted = Math.min(wanted, Math.sqrt(12 * room), room * 1.6);
        }
      }
      const desiredSide = clamp((targetX - car.x) * 1.6, -2.8, 2.8);
      const heavy = body.mass > 3000;
      const load = car.kind === 'bus' ? body.mass / EMPTY_MASS : 1;
      body.velocity.z -= clamp(
        wanted - current,
        (-(heavy ? 7.1 : 8.4) * TICK) / load,
        ((heavy ? 3.2 : 4.1) * TICK) / load,
      );
      body.velocity.x +=
        clamp((desiredSide - body.velocity.x) * 3.2, -5, 5) * TICK;
      const desiredYaw = clamp(
        -Math.atan2(desiredSide, Math.max(6, current)),
        -0.33,
        0.33,
      );
      body.angularVelocity.y +=
        clamp(
          (desiredYaw - car.heading) * 8 - body.angularVelocity.y * 3,
          -3.2,
          3.2,
        ) * TICK;
    }
  }

  step(dt, input = {}) {
    if (this.drivers.size || this.finished || this.failed) return;
    this.advance(dt, this.soloDrivers, () => input);
  }

  stepGroup(dt, inputs = new Map()) {
    if (!this.drivers.size) return;
    const idle = {};
    this.advance(
      dt,
      [...this.drivers.values()],
      (driver) => inputs.get(driver.id) || idle,
    );
  }

  advance(dt, drivers, inputFor) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.remainder += Math.min(dt, 0.25);
    while (this.remainder >= TICK) {
      this.remainder -= TICK;
      const active = drivers.filter(
        (driver) => !driver.failed && !driver.finished,
      );
      if (!active.length) break;
      const clock = this.drivers.size ? this.groupElapsed : this.elapsed;
      for (let i = 0; i < CROSSINGS.length; i++)
        this.signals[i] = getSignal(CROSSINGS[i], clock);
      for (const driver of active) {
        driver.oldNose = driver.nose;
        driver.drive(inputFor(driver));
        driver.recentHit = Math.max(0, driver.recentHit - TICK * 2);
      }
      this.moveTraffic(active);
      this.world.step(TICK);
      this.groupElapsed = clock + TICK;
      let first = -Infinity,
        last = Infinity;
      for (const driver of active) {
        first = Math.max(first, driver.distance);
        last = Math.min(last, driver.distance);
      }
      for (const car of this.traffic) {
        car.x = car.body.position.x;
        car.distance = -car.body.position.z;
        car.heading = headingOf(car.body);
        if (car.cross >= 0) {
          if (car.x * (car.id < 78 ? 1 : -1) > 90) this.resetCrossCar(car);
          continue;
        }
        if (car.distance < last - 68)
          this.placeVehicle(
            car,
            Math.ceil((first + 570) / 160) * 160 + (car.id % 3) * 11,
            this.traffic,
            1,
            active,
          );
        else if (car.distance > first + 875)
          this.placeVehicle(car, last - 48, this.traffic, -1, active);
      }
      for (const driver of active) {
        driver.finishTick(inputFor(driver), active);
        if (this.drivers.size && (driver.finished || driver.failed)) {
          driver.player.velocity.setZero();
          this.world.removeBody(driver.player);
        }
      }
    }
  }
}
