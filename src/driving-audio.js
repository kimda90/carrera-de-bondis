import { ON_TIME_WINDOW } from './race.js';

function progress(race) {
  return {
    stopIndex: race.stopIndex,
    timeLeft: race.timeLeft,
    boarding: race.boarding,
    boarded: race.boarded,
    alighted: race.alighted,
    crashes: race.crashes,
    violations: race.violations,
    nearMisses: race.nearMisses,
    offRoute: race.offRoute,
  };
}

export function createDrivingAudio(race, audio) {
  let previous = progress(race);
  let brakeHeld = false;
  let departurePending = false;
  let skidding = false;
  let nextReverse = 0;
  let nextSiren = 0;
  const passing = new Set();

  function trafficSounds() {
    let siren = 0,
      passBy = 0;
    const { velocity } = race.player;
    for (const car of race.traffic) {
      const dx = car.x - race.x,
        dz = race.distance - car.distance;
      const squared = dx * dx + dz * dz;
      if (car.service) {
        if (squared < 45 * 45)
          siren = Math.max(siren, 1 - Math.sqrt(squared) / 45);
        continue;
      }
      if (squared > 16 * 16) passing.delete(car);
      if (squared >= 12 * 12 || passing.has(car)) continue;
      const distance = Math.sqrt(squared);
      const vx = car.body.velocity.x - velocity.x;
      const vz = car.body.velocity.z - velocity.z;
      const closingSpeed = -(dx * vx + dz * vz) / Math.max(1, distance);
      if (closingSpeed < 6) continue;
      passing.add(car);
      passBy = Math.max(
        passBy,
        Math.min(1, closingSpeed / 32) * (1 - distance / 20),
      );
    }
    if (passBy) audio.play('traffic', passBy);
    if (siren && race.elapsed >= nextSiren) {
      audio.play('siren', siren);
      nextSiren = race.elapsed + 2.4;
    }
  }

  return function update(input) {
    const current = progress(race);
    const service =
      current.stopIndex !== previous.stopIndex ? race.lastService : null;
    const justLate =
      !service &&
      current.timeLeft < -ON_TIME_WINDOW &&
      previous.timeLeft >= -ON_TIME_WINDOW;
    let penalty =
      justLate ||
      current.violations > previous.violations ||
      (current.offRoute && !previous.offRoute);
    if (current.boarding && (!previous.boarding || service)) {
      audio.doors();
      if (Math.abs(current.timeLeft) <= ON_TIME_WINDOW) audio.play('onTime');
      else if (current.timeLeft > ON_TIME_WINDOW) penalty = true;
    }
    // The last transfer and the stop change can arrive in the same snapshot.
    const transfers = service ?? current;
    if (!service || previous.boarding) {
      if (transfers.alighted > previous.alighted) audio.play('alight');
      if (transfers.boarded > previous.boarded) audio.play('board');
    }
    if (service) {
      departurePending = service.boarded + service.alighted > 0;
      if (previous.boarding) audio.play('doorsClose');
      if (service.complete) audio.play('complete');
      else penalty = true;
    }
    if (penalty) audio.play('penalty');
    if (current.crashes > previous.crashes) audio.hit();
    if (current.nearMisses > previous.nearMisses)
      audio.play('pass', Math.max(1, race.combo));
    if (
      !service &&
      !current.boarding &&
      current.timeLeft > 0 &&
      current.timeLeft <= ON_TIME_WINDOW &&
      Math.ceil(current.timeLeft) < Math.ceil(previous.timeLeft)
    )
      audio.beep();

    const { x, z } = race.player.velocity;
    const forward = -x * Math.sin(race.heading) - z * Math.cos(race.heading);
    if (departurePending && input.gas && !input.brake && forward > 0.6) {
      audio.play('whistle');
      departurePending = false;
    }
    const cornering = Math.abs(race.yawRate * forward);
    const sharpTurn = forward > 14 && cornering > (skidding ? 8 : 12);
    if (sharpTurn && !skidding) audio.play('skid', Math.min(1, cornering / 18));
    skidding = sharpTurn;
    if (input.brake && !brakeHeld && forward > 3)
      audio.play('brake', Math.min(1, forward / 28));
    if (
      input.brake &&
      !race.holdAtStop &&
      !race.inStopBay &&
      forward < -0.5 &&
      race.elapsed >= nextReverse
    ) {
      audio.play('reverse');
      nextReverse = race.elapsed + 0.85;
    }
    brakeHeld = Boolean(input.brake);
    trafficSounds();
    previous = current;
  };
}
