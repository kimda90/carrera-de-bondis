// BA Data, Callejero: https://data.buenosaires.gob.ar/dataset/calles
// Distances follow the city street centerlines, compressed between the four game stops.
export const CROSS_STREETS = [
  [0, 'Av. Juan de Garay'], [285, 'Cochabamba'], [476, 'Av. San Juan'],
  [537, 'Humberto 1º'], [598, 'Carlos Calvo'], [662, 'Estados Unidos'],
  [707, 'Av. Independencia'], [769, 'Chile'], [830, 'México'], [884, 'Venezuela'],
  [943, 'Av. Belgrano'], [1005, 'Moreno'], [1062, 'Adolfo Alsina'],
  [1119, 'Hipólito Yrigoyen'], [1150, 'Av. de Mayo'], [1226, 'Rivadavia'],
  [1362, 'Bartolomé Mitre'], [1504, 'Tte. Gral. Perón'], [1644, 'Sarmiento'],
  [1798, 'Av. Corrientes'], [1950, 'Lavalle'], [2070, 'Tucumán'], [2189, 'Viamonte'],
  [2311, 'Av. Córdoba'], [2434, 'Paraguay'], [2553, 'Marcelo T. de Alvear'],
  [2691, 'Av. Santa Fe'], [2763, 'Arenales'], [2844, 'Juncal'], [2919, 'Arroyo'],
  [2994, 'Posadas'], [3060, 'Av. del Libertador'],
].map(([distance, name]) => ({ distance, name }));

export const ROAD_LIMITS = { min: -68, max: 39 };
export const AVENUES = [
  { x: 0, width: 23, name: 'Av. 9 de Julio' },
  { x: -32, width: 17, name: 'Av. 9 de Julio' },
  { x: 26, width: 13, name: 'Carlos Pellegrini' },
  { x: -56, width: 15, name: 'Cerrito' },
];
export const isOnRoute = (x) => Math.abs(x) <= AVENUES[0].width / 2;

export const OBELISCO = { x: -19, distance: 1790 };
// Diagonal Norte meets Cerrito northwest of the monument and Pellegrini southeast of it.
export const DIAGONAL = [[-92, 1861], [-56, 1832], [-19, 1790], [26, 1757], [66, 1727]];

// Outline of the plaza between the diverging carriageways at Corrientes.
export const PLAZA = [
  [-17, 1715], [-11.8, 1747], [-9.5, 1788], [-12.5, 1826], [-18, 1860],
  [-28, 1834], [-39, 1790], [-32, 1755], [-22, 1720],
];

export const PLAZA_ROADS = DIAGONAL.slice(1).map(([bx, b], i) => {
  const [ax, a] = DIAGONAL[i];
  return [[ax, a - 7], [bx, b - 7], [bx, b + 7], [ax, a + 7]];
});
PLAZA_ROADS.push([
  [-32, 1710], [-46, 1770], [-48, 1803], [-32, 1868],
  [-25, 1868], [-40, 1803], [-39, 1770], [-25, 1710],
]);

export const ROAD_PROPS = [{ ...OBELISCO, radius: 3.5, kind: 'obelisco' }];
for (let i = 0; i < CROSS_STREETS.length - 1; i++) {
  const from = CROSS_STREETS[i].distance;
  const span = CROSS_STREETS[i + 1].distance - from;
  const pairs = Math.max(1, Math.round(span / 58));
  for (let n = 0; n < pairs; n++) {
    const distance = from + ((n + 0.5) * span) / pairs;
    ROAD_PROPS.push(
      { x: -13.4, distance, radius: 0.23, kind: 'lamp' },
      { x: 17.8, distance: distance + 3, radius: 0.23, kind: 'lamp' },
    );
  }
}
