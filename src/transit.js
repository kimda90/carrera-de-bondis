const GREEN = 22;
const YELLOW = 3;
const CYCLE = GREEN + YELLOW + 19;

// Distances increase north. The stop line sits before the pedestrian crossing.
export const CROSSINGS = [235, 715, 1435, 1795, 2155, 2515, 2875].map(
  (distance, index) => ({
    distance,
    stopLine: distance - 4,
    offset: (18 + index * 13) % CYCLE,
  }),
);

export function getSignal(crossing, elapsed) {
  const t = (elapsed + crossing.offset) % CYCLE;
  const phase = t < GREEN ? 'green' : t < GREEN + YELLOW ? 'yellow' : 'red';
  const redTime = t - GREEN - YELLOW;
  return {
    phase,
    pedestrians: redTime >= 1 && redTime < 18,
    secondsLeft:
      (phase === 'green'
        ? GREEN
        : phase === 'yellow'
          ? GREEN + YELLOW
          : CYCLE) - t,
  };
}

export function getWalkers(crossing, elapsed) {
  const clock = elapsed + crossing.offset;
  const redTime = (clock % CYCLE) - GREEN - YELLOW;
  const returnTrip = Math.floor(clock / CYCLE) % 2 !== 0;
  return [-0.96, -0.32, 0.32, 0.96].map((lane, index) => {
    const direction = index < 2 !== returnTrip ? 1 : -1;
    const progress = Math.max(
      0,
      Math.min(1, (redTime - 1 - index * 0.48) / 15),
    );
    const moving = progress > 0 && progress < 1;
    return {
      x: direction * (progress * 2 - 1) * 13.35,
      distance: crossing.distance + lane,
      direction,
      moving,
      walk: moving ? progress * Math.PI * 30 : 0,
      style: (Math.floor(crossing.distance / 120) + index) % 6,
    };
  });
}
