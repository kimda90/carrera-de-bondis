import { CROSS_STREETS } from './map.js';

const GREEN = 22;
const YELLOW = 3;
const CYCLE = GREEN + YELLOW + 19;

// Distances increase north. The stop line sits before the pedestrian crossing.
export const CROSSINGS = CROSS_STREETS.filter(({ name }) => [
  'Cochabamba', 'Av. Independencia', 'Bartolomé Mitre', 'Av. Corrientes',
  'Viamonte', 'Marcelo T. de Alvear', 'Juncal',
].includes(name)).map(
  ({ distance }, index) => ({
    distance: distance - 5,
    stopLine: distance - 9,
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

export function queuePosition(stop, index) {
  return {
    x: 12.65 + (index % 2) * 0.36,
    z: -stop.distance - 1.17 + index * 0.56,
  };
}
