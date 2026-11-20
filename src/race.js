import { Body, Box, Vec3, World } from 'cannon-es';

export const TRACK_LENGTH = 3000;
export const STOPS = [
  { distance: 450, name: 'San Juan', x: 9, board: 5, alight: 1, bonus: 29 },
  {
    distance: 1130,
    name: 'Avenida de Mayo',
    x: 9,
    board: 6,
    alight: 3,
    bonus: 32,
  },
  { distance: 1930, name: 'Lavalle', x: 9, board: 5, alight: 4, bonus: 34 },
  { distance: 2670, name: 'Santa Fe', x: 9, board: 4, alight: 6, bonus: 20 },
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

function placeVehicle(car, distance) {
  car.distance = distance;
  car.x = car.lane;
  car.heading = 0;
  car.boarding = false;
  car.dwell = 0;
  const next = STOPS.findIndex((stop) => stop.distance >= distance);
  car.stopIndex = next < 0 ? STOPS.length : next;
  car.body.position.set(car.x, car.kind === 'bus' ? 1.44 : 0.77, -distance);
  car.body.velocity.set(0, 0, -car.cruise);
  car.body.quaternion.set(0, 0, 0, 1);
  car.body.aabbNeedsUpdate = true;
}

export class Race {
  constructor() {
    this.world = new World();
    this.world.defaultContactMaterial.friction = 0.03;
    this.player = new Body({
      mass: 4800,
      fixedRotation: true,
      linearDamping: 0,
      shape: new Box(new Vec3(1.28, 1.44, 3.8)),
    });
    this.player.linearFactor.set(1, 0, 1);
    this.world.addBody(this.player);
    this.player.addEventListener('collide', ({ contact }) => {
      if (Math.abs(contact.getImpactVelocityAlongNormal()) > 2)
        this.recentHit = 1;
    });
    for (const side of [-1, 1]) {
      this.world.addBody(
        new Body({
          mass: 0,
          shape: new Box(new Vec3(0.5, 2.5, TRACK_LENGTH / 2 + 40)),
          position: new Vec3(12.8 * side, 1, -TRACK_LENGTH / 2),
        }),
      );
    }
    const carShape = new Box(new Vec3(0.94, 0.77, 2.05));
    const busShape = new Box(new Vec3(1.28, 1.44, 3.8));
    this.traffic = Array.from({ length: 38 }, (_, id) => {
      const isBus = id >= 34;
      const style = isBus ? id - 34 : id % 3;
      const laneIndex = [3, 1, 3, 2, 0, 2, 4, 0, 1, 3][id % 10];
      const lane = isBus ? 4.7 : LANES[laneIndex];
      const start = isBus
        ? [63, 184, 298, 449][style]
        : 19 + id * 15 + (id % 3) * 1.8;
      const color = isBus
        ? BUS_COLORS[style]
        : style === 2
          ? 0x252e35
          : COLORS[id % COLORS.length];
      const body = new Body({
        type: Body.KINEMATIC,
        shape: isBus ? busShape : carShape,
      });
      this.world.addBody(body);
      return {
        id,
        kind: isBus ? 'bus' : 'car',
        style,
        color,
        start,
        lane,
        body,
        halfLength: isBus ? 3.8 : 2.05,
        cruise: isBus
          ? 11 + style * 1.9
          : (laneIndex === 4 ? 21 : 8) + ((id * 7) % 16) * 0.85,
      };
    });
    this.reset();
  }

  reset() {
    this.checkpoint = {
      distance: 0,
      x: 0,
      timeLeft: 37,
      served: 0,
      passengers: 3,
      elapsed: 0,
    };
    this.retry();
  }

  retry() {
    const saved = this.checkpoint;
    this.elapsed = saved.elapsed;
    this.timeLeft = saved.served
      ? Math.max(42, saved.timeLeft)
      : saved.timeLeft;
    this.stopIndex = this.served = saved.served;
    this.passengers = saved.passengers;
    this.finished = false;
    this.failed = null;
    this.boarding = this.missedStop = false;
    this.dwell = this.remainder = this.recentHit = 0;
    this.heading = this.lean = this.steerAngle = this.yawRate = 0;
    this.player.type = Body.DYNAMIC;
    this.player.position.set(saved.x, 1.44, -saved.distance);
    this.player.velocity.setZero();
    this.player.quaternion.set(0, 0, 0, 1);
    this.player.aabbNeedsUpdate = true;
    for (const car of this.traffic)
      placeVehicle(car, saved.distance + car.start);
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

  drive(input) {
    const velocity = this.player.velocity;
    const sin = Math.sin(this.heading),
      cos = Math.cos(this.heading);
    const forward = Math.max(0, -velocity.x * sin - velocity.z * cos);
    const steer = Number(Boolean(input.left)) - Number(Boolean(input.right));
    const steeringLimit = Math.min(
      0.53,
      Math.atan((WHEELBASE * 10.6) / Math.max(1, forward * forward)),
    );
    this.steerAngle +=
      ((steer * steeringLimit - this.steerAngle) * TICK) /
      ((steer ? 0.18 : 0.12) + TICK);
    let targetYaw = (forward * Math.tan(this.steerAngle)) / WHEELBASE;
    if (this.heading * targetYaw > 0)
      targetYaw *= Math.max(0, 1 - (this.heading / 0.97) ** 4);
    this.yawRate += ((targetYaw - this.yawRate) * TICK) / (0.13 + TICK);
    if (forward < 0.07) this.yawRate = 0;
    this.heading += this.yawRate * TICK;
    const acceleration = input.brake
      ? -18
      : input.gas
        ? 8.2 - 0.12 * forward
        : -1.8;
    const speed = clamp(forward + acceleration * TICK, 0, TOP_SPEED);
    // The rear axle follows the curve. Its rotation gives the bus center a lateral speed.
    const targetSide = -REAR_AXLE * this.yawRate;
    const nextSin = Math.sin(this.heading),
      nextCos = Math.cos(this.heading);
    const sideSpeed = velocity.x * nextCos - velocity.z * nextSin;
    const side =
      speed < 0.03
        ? 0
        : sideSpeed + ((targetSide - sideSpeed) * TICK) / (0.11 + TICK);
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

  moveTraffic() {
    for (const car of this.traffic) {
      let lateral = 0,
        wanted = car.cruise;
      if (car.kind === 'bus') {
        const next = STOPS[car.stopIndex],
          previous = STOPS[car.stopIndex - 1];
        const remaining = next ? next.distance - car.distance : Infinity;
        const arrival = clamp((75 - remaining) / 53, 0, 1);
        const departure = previous
          ? clamp(1 - (car.distance - previous.distance) / 50, 0, 1)
          : 0;
        const targetX =
          car.lane + (9.1 - car.lane) * Math.max(arrival, departure);
        lateral = clamp((targetX - car.x) * 1.4, -2.6, 2.6);
        if (remaining < 65)
          wanted = Math.min(
            wanted,
            Math.sqrt(8 * Math.max(0, remaining)),
            Math.max(0, remaining) / TICK,
          );
        if (remaining < 0.14 && car.x > 8.2) {
          car.boarding = true;
          wanted = 0;
          car.dwell += TICK / (3.1 + car.style * 0.4);
          if (car.dwell >= 1) {
            car.boarding = false;
            car.dwell = 0;
            car.stopIndex++;
          }
        }
      }

      // Leave enough space for the vehicle ahead, including a bus at a stop.
      let nearest = Infinity,
        leaderSpeed = 0;
      for (const other of this.traffic) {
        if (other === car || Math.abs(car.x - other.x) > 2.4) continue;
        const gap = other.distance - car.distance;
        if (gap > 0 && gap - other.halfLength < nearest) {
          nearest = gap - other.halfLength;
          leaderSpeed = -other.body.velocity.z;
        }
      }
      const playerGap = this.distance - car.distance;
      if (
        Math.abs(car.x - this.x) < 2.55 &&
        playerGap > 0 &&
        playerGap - 3.8 < nearest
      ) {
        nearest = playerGap - 3.8;
        leaderSpeed = Math.max(0, -this.player.velocity.z);
      }
      wanted = Math.min(
        wanted,
        Math.max(0, leaderSpeed + (nearest - car.halfLength - 1.3) * 0.9),
      );
      const current = Math.max(0, -car.body.velocity.z);
      const speed = Math.min(wanted, current + 3.6 * TICK);
      car.body.velocity.set(lateral, 0, -speed);
      car.heading = clamp(-Math.atan2(lateral, Math.max(4, speed)), -0.3, 0.3);
      if (car.kind === 'bus')
        car.body.quaternion.setFromEuler(0, car.heading, 0);
    }
  }

  updateStops() {
    const next = STOPS[this.stopIndex];
    if (!next) return;
    const delta = this.distance - next.distance;
    if (delta > 13) {
      this.missedStop = true;
      this.failed = 'missed';
      return;
    }
    if (!this.boarding) {
      if (Math.abs(delta) > 13 || this.x < 7.5 || this.speed > 0.6) return;
      this.boarding = true;
      this.player.velocity.setZero();
      this.yawRate = 0;
      this.player.type = Body.KINEMATIC;
    }
    this.dwell += TICK / 2.6;
    if (this.dwell < 1) return;
    this.passengers += next.board - next.alight;
    this.timeLeft += next.bonus;
    this.stopIndex++;
    this.served++;
    this.dwell = 0;
    this.boarding = false;
    this.player.type = Body.DYNAMIC;
    this.checkpoint = {
      distance: this.distance,
      x: this.x,
      served: this.served,
      timeLeft: this.timeLeft,
      passengers: this.passengers,
      elapsed: this.elapsed,
    };
  }

  step(dt, input = {}) {
    if (!Number.isFinite(dt) || dt <= 0 || this.finished || this.failed) return;
    this.remainder += Math.min(dt, 0.25);
    while (this.remainder >= TICK && !this.finished && !this.failed) {
      this.remainder -= TICK;
      if (this.boarding) {
        this.steerAngle *= 0.9;
        this.lean *= 0.9;
      } else this.drive(input);
      this.moveTraffic();
      this.recentHit = Math.max(0, this.recentHit - TICK * 2);
      this.world.step(TICK);
      this.elapsed += TICK;
      this.timeLeft = Math.max(0, this.timeLeft - TICK);
      for (const car of this.traffic) {
        car.x = car.body.position.x;
        car.distance = -car.body.position.z;
        const gap = car.distance - this.distance;
        if (gap < -58 || gap > 600) {
          let offset = gap < 0 ? 440 + ((car.id * 17) % 70) : -38;
          const direction = gap < 0 ? 1 : -1;
          for (const other of this.traffic) {
            if (
              other !== car &&
              Math.abs(other.x - car.lane) < 2.5 &&
              Math.abs(other.distance - this.distance - offset) < 10
            )
              offset += 12 * direction;
          }
          placeVehicle(car, this.distance + offset);
        }
      }
      this.updateStops();
      if (!this.failed && this.timeLeft === 0) this.failed = 'time';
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
}
