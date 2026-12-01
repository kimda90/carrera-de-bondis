import { Body, Box, SAPBroadphase, Vec3, World } from 'cannon-es';
import { AVENUES, CROSS_STREETS, ROAD_LIMITS, ROAD_PROPS, isOnRoute } from './map.js';
import { CROSSINGS, getSignal, getWalkers, queuePosition } from './transit.js';

export const TRACK_LENGTH = 3000;
export const STOPS = [
  { distance: 450, name: 'San Juan', x: 9, board: 5, alight: 1 },
  {
    distance: 1130,
    name: 'Avenida de Mayo',
    x: 9,
    board: 6,
    alight: 3,
  },
  { distance: 1930, name: 'Lavalle', x: 9, board: 5, alight: 4 },
  { distance: 2670, name: 'Santa Fe', x: 9, board: 4, alight: 6 },
];
export const TICK = 1 / 60;
export const ON_TIME_WINDOW = 3;
const SECONDS_PER_STOP = 20;
const TOP_SPEED = 52;
const COMBO_SECONDS = 6;

const WHEELBASE = 4.75;
const REAR_AXLE = 2.04;
const ROAD_LANES = [
  [-8.5, -4.25, 0, 4.25, 8.5],
  ...AVENUES.slice(1).map(({ x }) => [x - 2.3, x + 2.3]),
];
const LANES = ROAD_LANES.flat();
const SIGNAL_STREETS = CROSSINGS.map(crossing => crossing.distance + 5);
const CROSS_STREET_CENTERS = [
  ...SIGNAL_STREETS,
  ...CROSS_STREETS.map(street => street.distance).filter(distance =>
    distance > 16 && distance < TRACK_LENGTH - 16 &&
    STOPS.every(stop => Math.abs(stop.distance - distance) > 16) &&
    !SIGNAL_STREETS.includes(distance)),
];
const THROUGH_TRAFFIC_ROADS = [0, 1, 0, 2, 0, 3, 0, 0];
const COLORS = [
  0x242b34, 0x82bcb3, 0xd46b47, 0xf0dfb6, 0x90a6bd, 0xd88a55, 0x758d95,
  0xd5c8a9,
];
const BUS_COLORS = [0xc54f3b, 0x4b719d, 0x52836b, 0x936c9a];
// Traffic snapshots keep through cars, signalized cross cars, and buses in their original slots.
const THROUGH_CAR_COUNT = 71;
const FIRST_BUS = THROUGH_CAR_COUNT + 2 * CROSSINGS.length;
const FIRST_UNSIGNALIZED_CAR = FIRST_BUS + BUS_COLORS.length;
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
    if (lane[middle].distance * lane[middle].direction <= distance)
      low = middle + 1;
    else high = middle;
  }
  return low;
}

function insertionGap(car, other) {
  if (other.cross < 0) {
    return Math.abs(other.x - car.lane) < 2.7 ? car.halfLength + other.halfLength + 3.4 : 0;
  }
  const road = AVENUES[car.road];
  const entry = (other.x - road.x) * other.direction + road.width / 2 + other.halfLength;
  const remaining = (car.lane - other.x) * other.direction + car.halfWidth + other.halfLength + 1;
  if (entry < -1 || remaining <= 0) return 0;
  // A car already crossing cannot yield to traffic inserted in its path.
  const clearTime = remaining / Math.max(3, other.body.velocity.x * other.direction) + 0.8;
  return car.halfLength + other.halfWidth + car.cruise * clearTime;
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
    this.encounters = new Map();
    this.player.addEventListener('collide', ({ body, contact }) => {
      const impact = Math.abs(contact.getImpactVelocityAlongNormal());
      if (
        impact < 2.7 ||
        this.elapsed - (this.hitTimes.get(body.id) ?? -10) < 1.3
      )
        return;
      this.hitTimes.set(body.id, this.elapsed);
      this.encounters.set(body.prop ?? body.id, 'contact');
      const amount = Math.ceil(clamp((impact - 2) * 1.35, 1, 24));
      const penalty = 15 + amount * 5;
      this.damage = Math.min(100, this.damage + amount);
      this.crashes++;
      this.recentHit = 1;
      this.addScore('Choque', -penalty);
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
      timeLeft: SECONDS_PER_STOP,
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
      score: 0,
      combo: 0,
      bestCombo: 0,
      lastScore: null,
      nearMisses: 0,
      transported: 0,
      penalizedCrossings: [],
      serviceHistory: [],
    };
    this.restoreDriver();
  }

  restoreDriver() {
    const saved = this.checkpoint;
    const { x, distance, penalizedCrossings, serviceHistory, ...state } = saved;
    Object.assign(this, state);
    this.penalizedCrossings = new Set(penalizedCrossings);
    this.serviceHistory = serviceHistory.slice();
    this.arrival = null;
    this.lateCharged = false;
    this.holdAtStop = false;
    this.offRoute = !isOnRoute(x);
    this.encounters.clear();
    this.disconnected = false;
    this.finished = false;
    this.failed = null;
    this.missedStop = this.waitingForSignal = false;
    this.remainder = this.recentHit = 0;
    prepareStop(this);
    this.heading = this.lean = this.steerAngle = this.yawRate = 0;
    this.setMass();
    this.player.position.set(x, 1.44, -distance);
    this.player.velocity.setZero();
    this.player.angularVelocity.setZero();
    this.player.quaternion.set(0, 0, 0, 1);
    this.player.aabbNeedsUpdate = true;
    this.hitTimes.clear();
  }

  setMass() {
    loadPassengers(this.player, this.passengers);
  }

  addScore(label, points, chain = true) {
    if (points < 0) this.combo = 0;
    else if (chain) {
      this.combo = Math.min(this.combo + 1, 8);
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      points *= this.combo;
    }
    this.score += points;
    this.lastScore = { elapsed: this.elapsed, label, points };
  }

  get distance() {
    return -this.player.position.z || 0;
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
  get inStopBay() {
    const stop = STOPS[this.stopIndex];
    return !!stop && Math.abs(this.distance - stop.distance) <= 13 &&
      Math.abs(this.x - stop.x) <= 2.7;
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
      0.62,
      Math.atan((WHEELBASE * 18) / load / Math.max(1, forward * forward)),
    );
    this.steerAngle +=
      ((steer * steeringLimit - this.steerAngle) * TICK) /
      ((steer ? 0.18 : 0.12) + TICK);
    const targetYaw = (forward * Math.tan(this.steerAngle)) / WHEELBASE;
    this.yawRate += ((targetYaw - this.yawRate) * TICK) / (0.13 * load + TICK);
    if (Math.abs(forward) < 0.07) this.yawRate = 0;
    this.heading += this.yawRate * TICK;
    const resistance = ((input.brake ? 26 : 1.8) * TICK) / load;
    let speed = forward - clamp(forward, -resistance, resistance);
    if (input.gas && !input.brake && forward <= TOP_SPEED)
      speed = Math.min(
        TOP_SPEED,
        forward + ((14.5 - 0.11 * forward) * TICK) / load,
      );
    // A brake held through passenger service stays parked after the doors close.
    this.holdAtStop = Boolean(input.brake && (this.boarding || this.holdAtStop));
    if (input.brake && forward <= 0 && !this.holdAtStop && !this.inStopBay)
      speed = Math.max(-6, forward - (5 * TICK) / load);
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
    if (!isOnRoute(this.x)) return;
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
      this.addScore(
        reason === 'red' ? 'Cruce en rojo' : 'Prioridad peatonal',
        -60,
      );
      this.lastViolation = {
        elapsed: this.elapsed,
        distance: crossing.distance,
        reason,
        penalty: 60,
      };
    }
  }

  checkPasses(drivers) {
    const sin = Math.sin(this.heading),
      cos = Math.cos(this.heading);
    const speed = this.speed;
    const check = (
      id,
      x,
      distance,
      width,
      length,
      heading,
      label,
      person = false,
    ) => {
      const dx = x - this.x,
        ds = distance - this.distance;
      if (Math.abs(ds) > 18 || Math.abs(dx) > 18) {
        this.encounters.delete(id);
        return;
      }
      const along = ds * cos - dx * sin;
      const side = Math.abs(dx * cos + ds * sin);
      const a = Math.abs(Math.cos(heading - this.heading));
      const b = Math.abs(Math.sin(heading - this.heading));
      const reach = 3.8 + a * length + b * width;
      const clearance = side - (1.28 + a * width + b * length);
      const state = this.encounters.get(id);
      if (Math.abs(along) <= reach) {
        if (clearance <= 0) {
          if (person && speed > 5 && state !== 'contact') {
            this.crashes++;
            this.addScore('Accidente peatonal', -150);
          }
          this.encounters.set(id, 'contact');
        } else if (along >= 0 && speed > 30 && clearance < 1.7 && !state) {
          this.encounters.set(id, 'near');
        }
      } else {
        if (
          state === 'near' &&
          speed > 30 &&
          along < -reach &&
          along > -reach - 3
        ) {
          this.nearMisses++;
          this.addScore(label, 40);
        }
        this.encounters.delete(id);
      }
    };
    for (const car of this.traffic)
      check(
        car.body.id,
        car.x,
        car.distance,
        car.halfWidth,
        car.halfLength,
        car.heading,
        'Fino al volante',
      );
    for (const other of drivers)
      if (other !== this)
        check(
          other.player.id,
          other.x,
          other.distance,
          1.28,
          3.8,
          other.heading,
          'Fino entre bondis',
        );
    for (const prop of ROAD_PROPS)
      check(prop, prop.x, prop.distance, prop.radius, prop.radius, 0, 'Al ras');
    for (const crossing of CROSSINGS) {
      if (Math.abs(this.distance - crossing.distance) > 20) continue;
      getWalkers(crossing, this.elapsed).forEach((walker, i) =>
        check(
          'cruce' + crossing.distance + '/' + i,
          walker.x,
          walker.distance,
          0.25,
          0.25,
          0,
          'Cerca del peatón',
          true,
        ),
      );
    }
    for (const [index, stop] of STOPS.entries()) {
      if (
        Math.abs(this.distance - stop.distance) > 20 ||
        (this.boarding && this.stopIndex === index)
      )
        continue;
      for (
        let i = this.serviceHistory[index]?.boarded || 0;
        i < stop.board;
        i++
      ) {
        const person = queuePosition(stop, i);
        check(
          'parada' + index + '/' + i,
          person.x,
          -person.z,
          0.25,
          0.25,
          0,
          'Cerca del peatón',
          true,
        );
      }
    }
  }

  finishService() {
    const stop = STOPS[this.stopIndex],
      waiting = this.waiting;
    const complete = waiting === 0;
    const penalty = waiting * 30;
    if (complete) {
      this.served++;
      this.addScore('Parada completa', 80);
    } else {
      this.addScore(
        this.arrival ? 'Servicio incompleto' : 'Parada omitida',
        -penalty,
      );
    }
    this.lastService = {
      name: stop.name,
      distance: stop.distance,
      elapsed: this.elapsed,
      boarded: this.boarded,
      alighted: this.alighted,
      waiting,
      leftAtCurb: stop.board - this.boarded,
      complete,
      timing: this.arrival || 'missed',
      penalty,
    };
    this.serviceHistory[this.stopIndex] = this.lastService;
    this.stopIndex++;
    this.arrival = null;
    this.lateCharged = false;
    this.timeLeft = this.stopIndex < STOPS.length ? SECONDS_PER_STOP : 0;
    prepareStop(this);
    for (const key of Object.keys(this.checkpoint))
      this.checkpoint[key] = this[key];
    this.checkpoint.penalizedCrossings = [...this.penalizedCrossings];
    this.checkpoint.serviceHistory = this.serviceHistory.slice();
  }

  updateStops(input) {
    const stop = STOPS[this.stopIndex];
    if (!stop) return;
    if (!this.boarding) this.timeLeft -= TICK;
    if (this.timeLeft < -ON_TIME_WINDOW && !this.lateCharged) {
      this.lateCharged = true;
      this.addScore('Llegada tarde', -120);
    }
    const delta = this.distance - stop.distance;
    const atCurb = this.inStopBay;
    const departing = input.gas && !input.brake;
    if (delta > 13 || (this.boarding && (departing || !atCurb))) {
      this.missedStop = delta > 13;
      this.finishService();
      return;
    }
    if (!this.boarding) {
      if (!atCurb || this.speed > 0.6 || departing) return;
      this.boarding = true;
      if (this.lateCharged) this.arrival = 'late';
      else if (this.timeLeft > ON_TIME_WINDOW) {
        this.arrival = 'early';
        this.addScore('Llegada anticipada', -90);
      } else {
        this.arrival = 'on-time';
        this.addScore('A horario', 150);
      }
    }
    if (this.speed > 0.6) return;
    const boarded = this.boarded,
      alighted = this.alighted;
    transferPassengers(this, this.player, stop);
    if (this.boarded > boarded) this.addScore('Ascenso', 15);
    if (this.alighted > alighted) {
      this.transported++;
      this.addScore('Pasajero en destino', 30);
    }
    if (this.dwell === 1) this.finishService();
  }

  finishTick(input, drivers) {
    this.heading = headingOf(this.player);
    this.elapsed += TICK;
    if (this.combo && this.elapsed - this.lastScore.elapsed > COMBO_SECONDS)
      this.combo = 0;
    const offRoute = !isOnRoute(this.x);
    if (offRoute && !this.offRoute) this.addScore('Fuera de recorrido', -50);
    this.offRoute = offRoute;
    this.trafficRules(this.oldNose, drivers);
    this.checkPasses(drivers);
    this.updateStops(input);
    if (
      !this.failed &&
      this.stopIndex === STOPS.length &&
      this.distance >= TRACK_LENGTH
    ) {
      this.player.position.z = -TRACK_LENGTH;
      this.transported += this.passengers;
      if (this.passengers)
        this.addScore('Pasajeros en Retiro', this.passengers * 30, false);
      this.passengers = 0;
      this.setMass();
      this.addScore('Fin del recorrido', 500, false);
      this.finished = true;
    }
  }
}

export class Race extends Driver {
  constructor(random = Math.random) {
    super(new World());
    this.random = random;
    this.world.broadphase = new SAPBroadphase(this.world);
    this.world.broadphase.axisIndex = 2;
    this.world.defaultContactMaterial.friction = 0.14;
    this.world.defaultContactMaterial.restitution = 0.08;
    for (const x of [ROAD_LIMITS.min, ROAD_LIMITS.max]) {
      this.world.addBody(
        new Body({
          mass: 0,
          collisionFilterGroup: 2,
          shape: new Box(new Vec3(0.5, 2.5, TRACK_LENGTH / 2 + 700)),
          position: new Vec3(x, 1, -TRACK_LENGTH / 2),
        }),
      );
    }
    for (const prop of ROAD_PROPS) {
      const body = new Body({
        mass: 0,
        collisionFilterGroup: 2,
        shape: new Box(new Vec3(prop.radius, 2, prop.radius)),
        position: new Vec3(prop.x, 2, -prop.distance),
      });
      body.prop = prop;
      this.world.addBody(body);
    }
    this.world.addBody(
      new Body({
        mass: 0,
        collisionFilterGroup: 4,
        shape: new Box(new Vec3(100, 2, 0.5)),
        position: new Vec3(0, 1, 30),
      }),
    );
    this.lanes = LANES.map(() => []);
    const count = FIRST_UNSIGNALIZED_CAR + CROSS_STREET_CENTERS.length - CROSSINGS.length;
    this.traffic = Array.from({ length: count }, (_, id) => {
      const isBus = id >= FIRST_BUS && id < FIRST_UNSIGNALIZED_CAR,
        style = isBus ? id - FIRST_BUS : id % 3;
      let cross = -1;
      if (id >= FIRST_UNSIGNALIZED_CAR) cross = CROSSINGS.length + id - FIRST_UNSIGNALIZED_CAR;
      else if (id >= THROUGH_CAR_COUNT && !isBus) cross = (id - THROUGH_CAR_COUNT) % CROSSINGS.length;
      const laneIndex = (id * 3 + 3) % 5;
      const road = id < THROUGH_CAR_COUNT ? THROUGH_TRAFFIC_ROADS[id % THROUGH_TRAFFIC_ROADS.length] : 0;
      const lanes = ROAD_LANES[road];
      const lane = isBus ? 4.65 : lanes[laneIndex % lanes.length];
      const service =
        id < FIRST_BUS && id % 14 === 2
          ? ['police', 'ambulance', 'fire'][Math.floor(id / 14) % 3]
          : null;
      const [halfWidth, halfHeight, halfLength, mass] = isBus
        ? [1.28, 1.44, 3.8, EMPTY_MASS]
        : EMERGENCY[service] || [0.94, 0.77, 2.05, 1280 + (id % 4) * 100];
      const body = new Body({
        mass,
        collisionFilterMask: 3,
        shape: new Box(new Vec3(halfWidth, halfHeight, halfLength)),
        linearDamping: 0,
        angularDamping: 0.88,
      });
      body.linearFactor.set(1, 0, 1);
      body.angularFactor.set(0, 1, 0);
      this.world.addBody(body);
      return {
        id,
        cross,
        kind: isBus ? 'bus' : 'car',
        style,
        service,
        lane,
        road,
        direction: AVENUES[road].x < 0 ? -1 : 1,
        body,
        halfWidth,
        halfHeight,
        halfLength,
        start: isBus
          ? [67, 184, 308, 353][style]
          : road ? 20 + (road - 1) * 12 + Math.floor(id / THROUGH_TRAFFIC_ROADS.length) * 78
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
        this.resetCrossCar(car, true);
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
      const obstacle = occupied.find(other =>
        other !== car && Math.abs(other.distance - candidate) < insertionGap(car, other));
      if (!obstacle) break;
      candidate = obstacle.distance + direction * (insertionGap(car, obstacle) + 0.3);
    }
    car.changeIn = 2 + this.random() * 5;
    car.distance = candidate;
    car.x = car.lane;
    car.heading = car.direction > 0 ? 0 : Math.PI;
    car.dwell = 0;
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
    if (car.road !== 0 || car.crossingIndex < 0)
      car.crossingIndex = CROSSINGS.length;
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
      const ahead = (other.distance - candidate) * car.direction;
      if (other === car || ahead <= 0 || Math.abs(other.x - car.lane) > 2.7)
        continue;
      const room = ahead - other.halfLength - car.halfLength;
      initial = Math.min(
        initial,
        Math.max(
          0,
          -other.body.velocity.z * car.direction + (room - 2.5) * 0.55,
        ),
      );
    }
    for (const driver of drivers) {
      const ahead = (driver.distance - candidate) * car.direction;
      if (ahead <= 0 || Math.abs(driver.x - car.lane) >= 2.7) continue;
      initial = Math.min(
        initial,
        Math.max(
          0,
          -driver.player.velocity.z * car.direction +
            (ahead - 3.8 - car.halfLength - 2.5) * 0.55,
        ),
      );
    }
    car.body.position.set(car.x, car.halfHeight, -candidate);
    car.body.velocity.set(0, 0, -initial * car.direction);
    car.body.angularVelocity.setZero();
    car.body.quaternion.setFromEuler(0, car.heading, 0);
    car.body.aabbNeedsUpdate = true;
  }

  resetCrossCar(car, initial = false) {
    const signal = car.cross < CROSSINGS.length;
    const eastbound = signal ? car.id - THROUGH_CAR_COUNT < CROSSINGS.length : car.cross % 2 === 1;
    const dir = eastbound ? 1 : -1;
    car.direction = dir;
    car.crossLane = CROSS_STREET_CENTERS[car.cross] + (signal ? (dir > 0 ? 1 : 5) : -dir * 3.75);
    car.cruise = signal ? 10 : 8 + ((car.id * 7) % 11) * 0.65;
    car.x = -dir * 145;
    if (initial) {
      if (signal) car.x = dir > 0 ? [-44, -18, -65.8][car.cross % 3] : [36, 18][car.cross % 2];
      else car.x = [-44, 16, -18, 36, -65.8][car.cross % 5];
    }
    car.distance = car.crossLane;
    car.heading = (-dir * Math.PI) / 2;
    car.body.collisionFilterMask = 1;
    car.body.position.set(car.x, car.halfHeight, -car.distance);
    car.body.quaternion.setFromEuler(0, car.heading, 0);
    let speed = initial ? 2.5 + (car.id % 4) * 0.6 : car.cruise;
    if (initial && signal) speed = Math.min(speed, (-17 - dir * car.x) * 1.2);
    car.body.velocity.set(dir * speed, 0, 0);
    car.body.angularVelocity.setZero();
    car.body.aabbNeedsUpdate = true;
  }

  crossStreetSpeed(car, drivers) {
    const dir = car.direction;
    const speed = Math.max(0, car.body.velocity.x * dir);
    let wanted = car.cruise;
    for (const road of AVENUES) {
      const gap = (road.x - car.x) * dir - road.width / 2 - car.halfLength - 1;
      if (gap < -0.3 || gap > car.cruise * car.cruise / 14 + 4) continue;
      // Wait at the edge until the car can clear every lane on this carriageway.
      const conflicts = (x, distance, body, halfWidth, halfLength) => {
        if (Math.abs(x - road.x) > road.width / 2 + halfWidth) return false;
        const ahead = (x - car.x) * dir + car.halfLength + halfWidth;
        const timeToClear = ahead / ((speed + car.cruise) / 2) + 0.8;
        const offset = car.crossLane - distance;
        const clearance = halfLength + car.halfWidth + 1.4;
        const travel = -body.velocity.z * timeToClear;
        return offset >= Math.min(0, travel) - clearance &&
          offset <= Math.max(0, travel) + clearance;
      };
      if (drivers.some(d => conflicts(d.x, d.distance, d.player, 1.28, 3.8)) ||
          this.trafficOrder.some(v => conflicts(v.x, v.distance, v.body, v.halfWidth, v.halfLength))) {
        const room = Math.max(0, gap);
        wanted = Math.min(wanted, Math.sqrt(12 * room), room * 1.4);
      }
    }
    return wanted;
  }

  moveTraffic(drivers) {
    for (const car of this.traffic) {
      if (car.cross < 0) continue;
      const dir = car.direction;
      const signal = this.signals[car.cross];
      let speed = this.crossStreetSpeed(car, drivers);
      if (signal) {
        const gap = -17 - car.x * dir;
        if (gap >= -0.4 && (signal.phase !== 'red' || signal.secondsLeft <= 6))
          speed = Math.min(speed, Math.max(0, gap) * 1.2);
      }
      const velocity = car.body.velocity;
      velocity.x += clamp(dir * speed - velocity.x, -7 * TICK, 7 * TICK);
      velocity.z += clamp(car.distance - car.crossLane - velocity.z, -4, 4) * TICK;
      const angle = (-dir * Math.PI) / 2 - car.heading;
      car.body.angularVelocity.y +=
        (Math.sin(angle) * 6 - 3 * car.body.angularVelocity.y) * TICK;
    }
    this.trafficOrder.sort(
      (a, b) => a.distance * a.direction - b.distance * b.direction,
    );
    for (const lane of this.lanes) lane.length = 0;
    for (const car of this.trafficOrder) {
      for (let i = 0; i < LANES.length; i++) {
        if (Math.abs(car.x - LANES[i]) <= 2.7) this.lanes[i].push(car);
      }
    }

    for (let n = this.trafficOrder.length - 1; n >= 0; n--) {
      const car = this.trafficOrder[n],
        body = car.body;
      const current = -body.velocity.z * car.direction;
      let wanted = car.cruise,
        targetX = car.lane;
      if (car.kind === 'car' && (car.changeIn -= TICK) <= 0) {
        car.changeIn = 2 + this.random() * 5;
        car.cruise = 18 + this.random() * 22;
        const lanes = ROAD_LANES[car.road];
        const index = lanes.indexOf(car.lane);
        const lane = lanes[index + (this.random() < 0.5 ? -1 : 1)];
        const blocksMerge = (x, distance, zSpeed) =>
          Math.abs(x - lane) < 2.7 &&
          Math.abs(distance - car.distance) < 10 + Math.abs(body.velocity.z - zSpeed);
        if (
          lane !== undefined &&
          !this.trafficOrder.some(other => other !== car && blocksMerge(other.x, other.distance, other.body.velocity.z)) &&
          !drivers.some(driver => blocksMerge(driver.x, driver.distance, driver.player.velocity.z))
        )
          car.lane = lane;
        targetX = car.lane;
        wanted = car.cruise;
      }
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
          index = firstAhead(lane, car.distance * car.direction);
        const front = lane[index];
        if (
          front &&
          Math.abs(front.x - car.x) < front.halfWidth + car.halfWidth + 0.38
        ) {
          const gap =
            (front.distance - car.distance) * car.direction -
            front.halfLength -
            car.halfLength;
          if (gap < leaderGap) {
            leaderGap = gap;
            leaderSpeed = Math.max(0, -front.body.velocity.z * car.direction);
          }
        }
      }
      for (const driver of drivers) {
        const ahead = (driver.distance - car.distance) * car.direction;
        const playerGap = ahead - 3.8 - car.halfLength;
        if (
          ahead > 0 &&
          Math.abs(driver.x - car.x) < car.halfWidth + 1.55 &&
          playerGap < leaderGap
        ) {
          leaderGap = playerGap;
          leaderSpeed = Math.max(0, -driver.player.velocity.z * car.direction);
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
      body.velocity.z -=
        car.direction *
        clamp(
          wanted - current,
          (-(heavy ? 7.1 : 8.4) * TICK) / load,
          ((heavy ? 3.2 : 4.1) * TICK) / load,
        );
      body.velocity.x +=
        clamp((desiredSide - body.velocity.x) * 3.2, -5, 5) * TICK;
      const straight = car.direction > 0 ? 0 : Math.PI;
      const turn = clamp(
        Math.atan2(desiredSide, Math.max(6, current)),
        -0.33,
        0.33,
      );
      const yawError = straight - car.direction * turn - car.heading;
      body.angularVelocity.y +=
        clamp(Math.sin(yawError) * 8 - body.angularVelocity.y * 3, -3.2, 3.2) *
        TICK;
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
          if (car.x * car.direction > 145) this.resetCrossCar(car);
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
