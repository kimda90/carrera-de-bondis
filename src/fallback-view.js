import { STOPS, TRACK_LENGTH } from './race.js';
import { BUS_NAME_HEIGHT, busNameOpacity, createBusNameImage } from './bus-name.js';
import { CROSSINGS, getSignal, getWalkers } from './transit.js';
import { AVENUES, CROSS_STREETS, OBELISCO, PLAZA, PLAZA_ROADS, ROAD_LIMITS, ROAD_PROPS } from './map.js';
import {
  busLivery,
  queuePosition,
  rearLivery,
  sideLivery,
} from './vehicles.js';

const facades = [
  '#e0ac7e',
  '#a0bcad',
  '#d78e78',
  '#e0c69b',
  '#a3b5b7',
  '#d6abab',
];
const shops = [
  'CAFÉ DEL SUR',
  'KIOSCO',
  'LIBRERÍA',
  'ALMACÉN',
  'BAR CENTRAL',
  'PANADERÍA',
];
const facadeWidth = 19.3;

function clearOfCrossStreet(distance, halfWidth) {
  return !CROSS_STREETS.some((street) =>
    Math.abs(street.distance - distance) < 7.5 + halfWidth);
}

function paintBuilding(index) {
  const floors = 2 + ((index * 7) % 4);
  const image = document.createElement('canvas');
  image.width = 384;
  image.height = 90 + floors * 56;
  const c = image.getContext('2d');
  const rect = (x, y, w, h, color) => {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  };
  rect(0, 0, image.width, image.height, facades[index]);
  for (let row = 0; row < floors; row++) {
    const y = 12 + row * 56;
    for (let x = 12; x < 365; x += 47) {
      rect(x, y, 31, 36, '#f5dcaa');
      rect(x + 3, y + 3, 25, 30, '#536e77');
      rect(x + 5, y + 5, 10, 12, '#829a9a');
      rect(x + 16, y + 5, 9, 12, '#75898a');
      rect(x - 2, y + 36, 35, 4, '#f1d3a0');
      if (index % 3 === 0) rect(x - 3, y + 28, 37, 8, '#887c71');
    }
    rect(0, y + 44, 384, 2, '#efd2aa');
  }
  const base = image.height - 76;
  rect(0, base - 5, 384, 5, '#f2d7ad');
  for (let x = 6; x < 380; x += 48) {
    rect(x, base + 18, 40, 58, '#3d5b62');
    rect(x + 3, base + 20, 16, 24, '#6b8a88');
  }
  rect(0, base, 384, 24, ['#88483d', '#43766d', '#b78145'][index % 3]);
  c.font = 'bold 17px Georgia, serif';
  c.textAlign = 'center';
  c.fillStyle = '#ffebbc';
  c.fillText(shops[index], 192, base + 18);
  rect(0, 0, 384, 8, '#f1dcb8');
  rect(0, 8, 384, 4, '#b79f87');
  return { image, height: 4.2 + 2.85 * floors };
}

export function createFallbackView(container, race, getPlayerName = () => '') {
  const canvas = document.createElement('canvas');
  canvas.setAttribute(
    'aria-label',
    'Vista del colectivo en la Avenida 9 de Julio',
  );
  canvas.style.cssText = 'display:block;width:100%;height:100%';
  const ctx = canvas.getContext('2d', { alpha: false });
  container.replaceChildren(canvas);
  const buildings = facades.map((_, i) => paintBuilding(i));
  const skins = new Map();
  const nameplates = new Map();
  function playerNameImage(id, name) {
    if (!name) {
      nameplates.delete(id);
      return;
    }
    let plate = nameplates.get(id);
    if (plate?.name !== name) {
      plate = { name, image: createBusNameImage(name) };
      nameplates.set(id, plate);
    }
    return plate.image;
  }
  const cacheLivery = (key, livery) =>
    skins.set(key, {
      body: livery.body,
      rear: rearLivery(livery).image,
      sides: [sideLivery(false, livery).image, sideLivery(true, livery).image],
    });
  cacheLivery(race, busLivery());
  for (const v of race.traffic) {
    if (v.kind === 'bus') cacheLivery(v, busLivery(v.color, v.style));
  }
  let width, height, focal, horizon, center, eyeX, eyeS, sky, asphalt;
  let yaw = race.heading || 0, sin = 0, cos = 1, visibleStart, visibleEnd;

  function resize() {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    const scale = Math.min(window.devicePixelRatio || 1, 1.75);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    focal = Math.min(height * 0.91, width * 1.6);
    horizon = height * 0.44;
    sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, '#2680d3');
    sky.addColorStop(0.46, '#60b1eb');
    sky.addColorStop(0.78, '#91cff2');
    sky.addColorStop(1, '#d1edfc');
    asphalt = ctx.createLinearGradient(0, horizon, 0, height);
    asphalt.addColorStop(0, '#9aaab3');
    asphalt.addColorStop(0.06, '#787e86');
    asphalt.addColorStop(0.19, '#5e646d');
    asphalt.addColorStop(1, '#505861');
  }
  function depth(x, s) {
    return (s - eyeS) * cos - (x - eyeX) * sin;
  }
  function project(x, y, s) {
    const k = focal / Math.max(0.45, depth(x, s));
    return [center + ((x - eyeX) * cos + (s - eyeS) * sin) * k, horizon + (5.1 - y) * k];
  }
  function polygon(points, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(...points[i]);
    ctx.closePath();
    ctx.fill();
  }
  function face(points, color) {
    const clipped = [];
    let previous = points[points.length - 1];
    let d0 = depth(previous[0], previous[2]);
    for (const vertex of points) {
      const d1 = depth(vertex[0], vertex[2]);
      if ((d1 >= 0.5) !== (d0 >= 0.5)) {
        const t = (0.5 - d0) / (d1 - d0);
        clipped.push(previous.map((v, i) => v + (vertex[i] - v) * t));
      }
      if (d1 >= 0.5) clipped.push(vertex);
      previous = vertex;
      d0 = d1;
    }
    if (clipped.length > 2) polygon(clipped.map((v) => project(...v)), color);
  }

  // Canvas draws affine images. Use narrow screen columns for surfaces that recede.
  function texture(image, point) {
    const a = point(0, 0),
      b = point(1, 0),
      c = point(1, 1),
      d = point(0, 1);
    const span = b[0] - a[0];
    if (Math.abs(span) < 0.2) return;
    const edge0 = (-8 - a[0]) / span,
      edge1 = (width + 8 - a[0]) / span;
    const start = Math.max(0, Math.min(edge0, edge1));
    const end = Math.min(1, Math.max(edge0, edge1));
    if (end <= start) return;
    const middle = Math.max(
      0.0001,
      Math.min(0.9999, (point(0.5, 0)[0] - a[0]) / span),
    );
    const depthRatio = middle / (1 - middle);
    const sourceX = (t) =>
      (image.width * t) / (depthRatio + (1 - depthRatio) * t);
    const skew = Math.abs(c[1] - d[1] - b[1] + a[1]);
    const count =
      skew < 0.45 ? 1 : Math.ceil((Math.abs(span) * (end - start)) / 2.5);
    for (let i = 0; i < count; i++) {
      const t = start + ((end - start) * i) / count;
      const next = start + ((end - start) * (i + 1)) / count;
      const x = a[0] + span * t,
        y = a[1] + (b[1] - a[1]) * t;
      const dx = span * (next - t),
        dy = (b[1] - a[1]) * (next - t);
      const sx = sourceX(t);
      ctx.save();
      ctx.transform(
        dx,
        dy,
        d[0] + (c[0] - d[0]) * t - x,
        d[1] + (c[1] - d[1]) * t - y,
        x,
        y,
      );
      ctx.drawImage(
        image,
        sx,
        0,
        sourceX(next) - sx,
        image.height,
        0,
        0,
        1 + 0.24 / Math.abs(dx),
        1,
      );
      ctx.restore();
    }
  }
  function strip(x1, x2, s1, s2, color) {
    if (s2 > s1)
      face(
        [
          [x1, 0, s1],
          [x1, 0, s2],
          [x2, 0, s2],
          [x2, 0, s1],
        ],
        color,
      );
  }
  function road() {
    const end = visibleEnd;
    ctx.fillStyle = '#d3c7b8';
    ctx.fillRect(0, horizon, width, height - horizon);
    strip(-48.5, -40.5, visibleStart, end, '#81a344');
    strip(-23.5, -11.5, visibleStart, end, '#81a344');
    for (const { x, width: w } of AVENUES)
      strip(x - w / 2, x + w / 2, visibleStart, end, asphalt);
    for (let s = Math.floor(visibleStart / 12) * 12; s < end; s += 12) {
      for (const x of [-56, -35, -29, -6.3, -2.1, 2.1, 6.3, 26])
        strip(x, x + 0.13, s, s + 4.6, '#eeeade');
    }
    for (const street of CROSS_STREETS) {
      const s = street.distance;
      if (s < visibleStart - 8 || s > end + 8) continue;
      strip(-160, 160, s - 7.5, s + 7.5, asphalt);
      for (const { x, width: w } of AVENUES)
        for (let dx = -w / 2 + 0.6; dx < w / 2; dx += 1.12)
          strip(x + dx, x + dx + 0.54, s - 6.5, s - 3.7, '#eeeade');
    }
    if (visibleStart < 1870 && end > 1710) {
      for (const points of PLAZA_ROADS)
        face(points.map(([x, s]) => [x, 0.1, s]), asphalt);
      face(PLAZA.map(([x, s]) => [x, 0.15, s]), '#dfcfb9');
      strip(-23, -16, 1745, 1774, '#70a44a');
      strip(-25, -17, 1804, 1831, '#70a44a');
    }
    for (const crossing of CROSSINGS) {
      if (crossing.distance < visibleStart - 3 || crossing.stopLine > end) continue;
      strip(
        -11.8,
        11.8,
        crossing.stopLine - 0.35,
        crossing.stopLine,
        '#fff2d5',
      );
      for (let x = -11.6; x < 11.7; x += 1.15)
        strip(
          x,
          x + 0.55,
          crossing.distance - 1.5,
          crossing.distance + 1.5,
          '#faecd1',
        );
    }
    for (const stop of STOPS) {
      if (stop.distance < visibleStart - 14 || stop.distance > end) continue;
      const s = stop.distance;
      strip(7.45, 11.87, s - 13, s + 13, '#80725b');
      strip(7.45, 7.65, s - 13, s + 13, '#ffc957');
      for (const start of [s - 13, s + 12.75])
        strip(7.45, 11.87, start, start + 0.25, '#ffc957');
      for (let dz = -10; dz < 12; dz += 2)
        strip(10.9, 11.85, s + dz, s + dz + 0.35, '#e8c879');
    }
    if (TRACK_LENGTH > visibleStart && TRACK_LENGTH < end) {
      for (let i = 0; i < 24; i++) {
        for (let j = 0; j < 2; j++)
          strip(
            i - 12,
            i - 11,
            TRACK_LENGTH + j,
            TRACK_LENGTH + j + 1,
            (i + j) % 2 ? '#eee6d1' : '#343c43',
          );
      }
    }
  }
  function building(s, side, index) {
    const x = side > 0 ? ROAD_LIMITS.max + 1 : ROAD_LIMITS.min - 1;
    const farX = x + 10 * side;
    const { image, height: h } = buildings[index];
    if (depth(x, s) > 0.45) {
      texture(image, (u, v) =>
        project(Math.min(x, farX) + 10 * u, h * (1 - v), s),
      );
      face(
        [
          [x, 0, s],
          [farX, 0, s],
          [farX, h, s],
          [x, h, s],
        ],
        '#6647552e',
      );
    }
    texture(image, (u, v) =>
      project(x, h * (1 - v), s + (side > 0 ? 1 - u : u) * facadeWidth),
    );
  }
  function tree(x, s, seed) {
    const [px, py] = project(x, 0, s);
    const k = focal / depth(x, s);
    if (px + k * 3 < 0 || px - k * 3 > width) return;
    const silhouette = (pts) => pts.map(([a, b]) => [px + a * k, py - b * k]);
    polygon(
      silhouette([
        [-0.26, 0],
        [0.26, 0],
        [0.1, 4.6],
        [-0.12, 4.6],
      ]),
      '#6e6250',
    );
    const crown = [
      [-2.75, 3.7],
      [-3.1, 5.5],
      [-1.55, 7.45],
      [0.7, 7.85],
      [2.7, 7],
      [3.25, 4.7],
      [1.5, 3.55],
      [-0.7, 3.18],
    ];
    const purple = seed % 9 === 3;
    polygon(silhouette(crown), purple ? '#78667e' : '#616c4e');
    polygon(
      silhouette([crown[1], crown[2], crown[3], [1.1, 5.55], [-1, 4.6]]),
      purple ? '#ae88a4' : '#929370',
    );
    polygon(
      silhouette([crown[3], crown[4], crown[5], [1.1, 5.55]]),
      purple ? '#91758c' : '#7c815e',
    );
  }
  function lamp(x, s) {
    const dir = x < 0 ? 1 : -1;
    const pts = [
      [x, 0],
      [x, 8.7],
      [x + dir * 2.1, 9.25],
      [x + dir * 3.3, 9.25],
    ];
    ctx.strokeStyle = '#56605e';
    ctx.lineWidth = Math.max(0.6, (focal * 0.12) / depth(x, s));
    ctx.beginPath();
    pts.forEach(([px, py], i) =>
      ctx[i ? 'lineTo' : 'moveTo'](...project(px, py, s)),
    );
    ctx.stroke();
    face(
      [
        [x + dir * 2.5, 9.28, s],
        [x + dir * 3.7, 9.28, s],
        [x + dir * 3.5, 9.03, s],
        [x + dir * 2.6, 9.03, s],
      ],
      '#4b5452',
    );
  }
  function landmark(s) {
    const x = OBELISCO.x,
      h = 61.5;
    face(
      [
        [x - 3, 0, s - 3],
        [x + 3, 0, s - 3],
        [x + 1.49, h, s - 1.5],
        [x - 1.49, h, s - 1.5],
      ],
      '#f1dfb6',
    );
    face(
      [
        [x + 3, 0, s - 3],
        [x + 3, 0, s + 3],
        [x + 1.49, h, s + 1.5],
        [x + 1.49, h, s - 1.5],
      ],
      '#baa98d',
    );
    face(
      [
        [x - 1.49, h, s - 1.5],
        [x + 1.49, h, s - 1.5],
        [x, 67.5, s],
      ],
      '#f6e9ca',
    );
    face(
      [
        [x + 1.49, h, s - 1.5],
        [x + 1.49, h, s + 1.5],
        [x, 67.5, s],
      ],
      '#c6b699',
    );
    face(
      [
        [x - 0.25, 58, s - 1.6],
        [x + 0.25, 58, s - 1.6],
        [x + 0.25, 60, s - 1.6],
        [x - 0.25, 60, s - 1.6],
      ],
      '#817b6e',
    );
  }
  function car(vehicle) {
    const cos = Math.cos(vehicle.heading);
    const sin = Math.sin(vehicle.heading);
    const p = (x, y, s) =>
      project(
        vehicle.x + x * cos - s * sin,
        y,
        vehicle.distance + s * cos + x * sin,
      );
    const side = (eyeX - vehicle.x) * cos + (eyeS - vehicle.distance) * sin > 0 ? 1 : -1;
    const end = (eyeS - vehicle.distance) * cos - (eyeX - vehicle.x) * sin > 0 ? 1 : -1;
    const headlights = end === 1;
    const body = '#' + vehicle.color.toString(16).padStart(6, '0');
    const plate = (pts, color) =>
      polygon(
        pts.map((v) => p(...v)),
        color,
      );
    if (vehicle.service) {
      const fire = vehicle.service === 'fire';
      const police = vehicle.service === 'police';
      const w = fire ? 1.175 : police ? 0.9 : 1.05;
      const h = fire ? 2.68 : police ? 1.48 : 2.53;
      const len = vehicle.halfLength;
      const paint = fire ? '#c74232' : police ? '#315b8a' : '#e8ede2';
      const trim = fire ? '#f6cb57' : police ? '#dbe8ea' : '#229b8d';
      const rectangle = (x1, x2, y1, y2, z, color) =>
        plate(
          [
            [x1, y1, z],
            [x2, y1, z],
            [x2, y2, z],
            [x1, y2, z],
          ],
          color,
        );
      plate(
        [
          [w * side, 0.27, -len],
          [w * side, 0.27, len],
          [w * side, h - 0.2, len],
          [w * side, h, -len],
        ],
        paint,
      );
      rectangle(-w, w, 0.25, headlights ? h - 0.2 : h, end * len, paint);
      rectangle(-w, w, h * 0.39, h * 0.5, end * (len + 0.01), trim);
      rectangle(
        -w * 0.76,
        w * 0.76,
        h * 0.58,
        h * 0.89,
        end * (len + 0.015),
        '#435c6b',
      );
      plate(
        [
          [-w, h, -len],
          [-w, h - 0.2, len],
          [w, h - 0.2, len],
          [w, h, -len],
        ],
        fire ? '#aa4434' : '#deeaeb',
      );
      if (fire) {
        for (const x of [-0.4, 0.4])
          plate(
            [
              [x - 0.06, h + 0.06, -len + 0.3],
              [x + 0.06, h + 0.06, -len + 0.3],
              [x + 0.06, h + 0.06, len - 0.6],
              [x - 0.06, h + 0.06, len - 0.6],
            ],
            '#e0dfcd',
          );
        for (let z = -len + 0.45; z < len - 0.6; z += 0.48)
          plate(
            [
              [-0.4, h + 0.07, z],
              [0.4, h + 0.07, z],
              [0.4, h + 0.07, z + 0.08],
              [-0.4, h + 0.07, z + 0.08],
            ],
            '#c1c8c5',
          );
      }
      const lit = Math.floor((race.groupElapsed ?? race.elapsed) * 2 + vehicle.id) % 2 === 0;
      const beacon = police ? '#64bcff' : fire ? '#ff604e' : '#58eac3';
      rectangle(
        -w * 0.72,
        -w * 0.12,
        h - 0.06,
        h + 0.16,
        0,
        lit ? beacon : '#47515c',
      );
      rectangle(
        w * 0.12,
        w * 0.72,
        h - 0.06,
        h + 0.16,
        0,
        lit ? '#47515c' : beacon,
      );
      for (const x of [-w * 0.88, w * 0.88])
        rectangle(x - 0.08, x + 0.08, 0.42, 0.64, end * (len + 0.02),
          headlights ? '#fff0bc' : '#ff765e');
      const [tx, ty] = p(0, h * 0.55, -len - 0.03);
      const scale = focal / Math.max(1, depth(vehicle.x, vehicle.distance - len));
      if (!headlights && scale > 6) {
        ctx.font = 'bold ' + Math.max(4, scale * 0.2) + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = police || fire ? '#ffffff' : '#196c63';
        ctx.fillText(
          fire ? 'BOMBEROS' : police ? 'POLICÍA' : 'AMBULANCIA',
          tx,
          ty,
          scale * w * 1.7,
        );
      }
      return;
    }
    plate(
      [
        [-1.04, 0.24, end * 2.08],
        [1.04, 0.24, end * 2.08],
        [1.04, 0.86, end * 2.08],
        [-1.04, 0.86, end * 2.08],
      ],
      body,
    );
    plate(
      [
        [side, 0.24, -2.08],
        [side, 0.24, 2.08],
        [side, 0.86, 2.08],
        [side, 0.86, -2.08],
      ],
      body,
    );
    plate(
      [
        [side, 0.86, 1.8],
        [side * 0.79, 1.5, 1],
        [side * 0.79, 1.5, -1],
        [side, 0.86, -1.65],
      ],
      '#668990',
    );
    plate(
      [
        [-1, 0.86, end * (headlights ? 1.8 : 1.65)],
        [1, 0.86, end * (headlights ? 1.8 : 1.65)],
        [0.79, 1.5, end],
        [-0.79, 1.5, end],
      ],
      '#4b6871',
    );
    plate(
      [
        [-0.79, 1.5, -1],
        [0.79, 1.5, -1],
        [0.79, 1.5, 1],
        [-0.79, 1.5, 1],
      ],
      vehicle.style === 2 ? '#efbf51' : body,
    );
    for (const sign of [-1, 1])
      plate(
        [
          [sign * 0.96, 0.54, end * 2.09],
          [sign * 0.57, 0.54, end * 2.09],
          [sign * 0.57, 0.7, end * 2.09],
          [sign * 0.96, 0.7, end * 2.09],
        ],
        headlights ? '#fff0bc' : '#ee725b',
      );
    plate(
      [
        [-0.93, 0.26, end * 2.09],
        [0.93, 0.26, end * 2.09],
        [0.93, 0.38, end * 2.09],
        [-0.93, 0.38, end * 2.09],
      ],
      '#424a4b',
    );
  }
  function bus(v, skin = v, nameImage) {
    const { sides, rear, body } = skins.get(skin);
    const a = v.heading,
      sin = Math.sin(a),
      cos = Math.cos(a);
    const p = (x, y, s) =>
      project(
        v.x + x * cos - s * sin - (v.lean || 0) * y,
        y,
        v.distance + s * cos + x * sin,
      );
    const paint = (pts, color) =>
      polygon(
        pts.map((v) => p(...v)),
        color,
      );
    const side = (eyeX - v.x) * cos + (eyeS - v.distance) * sin > 0 ? 1 : -1;
    paint(
      [
        [-1.6, 0.01, -4.2],
        [1.8, 0.01, -4.2],
        [2.35, 0.01, 3.65],
        [-1.3, 0.01, 4.3],
      ],
      '#393d475e',
    );
    for (const end of [-2.04, 2.71]) {
      const steer = end > 0 ? v.steerAngle || 0 : 0;
      for (const [radius, color] of [
        [0.55, '#2a3235'],
        [0.33, '#b0b8b0'],
        [0.18, '#626e68'],
      ]) {
        const points = [];
        for (let i = 0; i < 12; i++) {
          const angle = (i * Math.PI) / 6;
          const travel = radius * Math.cos(angle);
          points.push([
            side * 1.32 - travel * Math.sin(steer),
            0.55 + radius * Math.sin(angle),
            end + travel * Math.cos(steer),
          ]);
        }
        paint(points, color);
      }
    }
    paint(
      [
        [side * 1.28, 0.46, -3.69],
        [side * 1.28, 0.46, 3.69],
        [side * 1.28, 2.84, 3.69],
        [side * 1.28, 2.84, -3.69],
      ],
      body,
    );
    texture(sides[side === 1 ? 1 : 0], (u, v) =>
      p(side * 1.28, 2.8 - 2.11 * v, side * (u - 0.5) * 7.38),
    );
    if (v.boarding && side === 1) {
      paint(
        [
          [1.29, 0.48, 1.36],
          [1.29, 0.48, 2.49],
          [1.29, 2.63, 2.49],
          [1.29, 2.63, 1.36],
        ],
        '#393739',
      );
      paint(
        [
          [1.3, 0.48, 1.36],
          [1.3, 0.48, 2.49],
          [1.3, 0.56, 2.49],
          [1.3, 0.56, 1.36],
        ],
        '#efc681',
      );
    }
    paint(
      [
        [-1.11, 0.42, -4.02],
        [1.11, 0.42, -4.02],
        [1.28, 0.55, -3.73],
        [1.28, 2.79, -3.73],
        [1.1, 3.07, -3.9],
        [-1.1, 3.07, -3.9],
        [-1.28, 2.79, -3.73],
        [-1.28, 0.55, -3.73],
      ],
      body,
    );
    paint(
      [
        [-1.28, 2.8, -3.72],
        [-1.02, 3.12, -3.78],
        [-1.02, 3.12, 3.67],
        [-1.28, 2.8, 3.73],
      ],
      '#e0ceae',
    );
    paint(
      [
        [1.28, 2.8, -3.72],
        [1.02, 3.12, -3.78],
        [1.02, 3.12, 3.67],
        [1.28, 2.8, 3.73],
      ],
      '#e3d0aa',
    );
    const roof = [
      p(-1.02, 3.12, -3.78),
      p(1.02, 3.12, -3.78),
      p(1.02, 3.12, 3.67),
      p(-1.02, 3.12, 3.67),
    ];
    polygon(roof, '#f2e3c0');
    for (const s of [-1.8, 0.6, 2.6])
      paint(
        [
          [-0.84, 3.13, s],
          [0.84, 3.13, s],
          [0.84, 3.13, s + 0.09],
          [-0.84, 3.13, s + 0.09],
        ],
        '#c9b89b',
      );
    texture(rear, (u, v) => p((u - 0.5) * 2.19, 2.87 - 2.28 * v, -4.01));
    for (const sign of [-1, 1]) {
      for (const [y, color] of [
        [0.78, '#a6322d'],
        [0.99, '#f1ac55'],
      ]) {
        paint(
          [
            [sign * 1.13, y, -4.02],
            [sign * 0.99, y, -4.02],
            [sign * 0.99, y + 0.15, -4.02],
            [sign * 1.13, y + 0.15, -4.02],
          ],
          color,
        );
      }
    }
    paint(
      [
        [-1.23, 0.35, -4.06],
        [1.23, 0.35, -4.06],
        [1.23, 0.52, -4.06],
        [-1.23, 0.52, -4.06],
      ],
      '#bed0c7',
    );
    if (
      !nameImage ||
      depth(v.x, v.distance) <= 0.55 ||
      roof.every(([x]) => x < 0) ||
      roof.every(([x]) => x > width) ||
      roof.every(([, y]) => y > height)
    ) return;
    const [x, y] = p(0, BUS_NAME_HEIGHT, 0);
    const w = nameImage.width / 2;
    const h = nameImage.height / 2;
    ctx.save();
    ctx.globalAlpha = busNameOpacity(
      Math.hypot(v.x - eyeX, v.distance - eyeS, BUS_NAME_HEIGHT - 5.1),
    );
    ctx.drawImage(nameImage, x - w / 2, y - h, w, h);
    ctx.restore();
  }
  function person(x, s, index, stride = 0, lift = 0) {
    const p = (offset, y) => project(x + offset, y + lift, s);
    const torso = [
      '#bd6855',
      '#66848a',
      '#c79c4f',
      '#806b90',
      '#548271',
      '#a65d6d',
    ][index % 6];
    const feet = 0.11 + Math.sin(stride) * 0.12;
    for (const side of [-1, 1]) {
      polygon(
        [
          p(side * 0.13, 0.75),
          p(side * 0.03, 0.75),
          p(side * feet, 0.04),
          p(side * (feet + 0.13), 0.04),
        ],
        '#464352',
      );
    }
    polygon(
      [
        p(-0.2, 0.67),
        p(0.2, 0.67),
        p(0.25, 1.32),
        p(0.13, 1.43),
        p(-0.14, 1.43),
        p(-0.24, 1.31),
      ],
      torso,
    );
    polygon(
      [
        p(-0.14, 1.43),
        p(0.12, 1.43),
        p(0.16, 1.65),
        p(0.05, 1.77),
        p(-0.14, 1.72),
      ],
      ['#d19a72', '#a87556', '#e9bc92'][index % 3],
    );
    polygon(
      [
        p(-0.15, 1.65),
        p(0.14, 1.68),
        p(0.1, 1.79),
        p(-0.09, 1.8),
        p(-0.16, 1.74),
      ],
      '#4a3937',
    );
  }
  function transfer(v) {
    const stop = STOPS[v.stopIndex];
    if (!stop) return;
    const doorX = v.x + 1.38 * Math.cos(v.heading) - 1.92 * Math.sin(v.heading);
    const doorS =
      v.distance + 1.92 * Math.cos(v.heading) + 1.38 * Math.sin(v.heading);
    function traveler(index, curbX, curbS, away) {
      const walk = away * away * (3 - 2 * away);
      person(
        doorX + (curbX - doorX) * walk,
        doorS + (curbS - doorS) * walk,
        index,
        away > 0 && away < 1 ? 3 * Math.PI * away : 0,
        0.38 * (1 - walk),
      );
    }
    for (let i = 0; i < v.alightTarget; i++) {
      const t =
        i < v.alighted ? 1 : Math.min(1, (v.dwell * v.alightTarget) / 0.4 - i);
      if (t > 0) {
        traveler(i + 2, 13.4 + (i % 2) * 0.45, doorS + 1.3 + i * 0.65, t);
      }
    }
    for (let i = v.boarded; i < stop.board; i++) {
      const place = queuePosition(stop, i);
      const t = Math.min(
        1,
        Math.max(0, ((v.dwell - 0.4) * stop.board) / 0.6 - i),
      );
      // Each line has its own queue on the sidewalk.
      const curbX = place.x + (v === race ? 0 : 1.1);
      traveler(i, curbX, -place.z, 1 - t);
    }
  }
  function trafficLight(x, crossing, signal) {
    const distance = crossing.distance + 2.3;
    const [px, py] = project(x, 0, distance);
    const scale = focal / depth(x, distance);
    ctx.fillStyle = '#47524f';
    ctx.fillRect(
      px - 0.09 * scale,
      py - 4.8 * scale,
      0.18 * scale,
      4.8 * scale,
    );
    ctx.fillStyle = '#242a2a';
    ctx.fillRect(
      px - 0.38 * scale,
      py - 5.33 * scale,
      0.76 * scale,
      1.92 * scale,
    );
    ['red', 'yellow', 'green'].forEach((name, i) => {
      ctx.fillStyle =
        name === signal.phase
          ? ['#ff553c', '#ffd04a', '#67f78d'][i]
          : '#434644';
      ctx.beginPath();
      ctx.arc(
        px,
        py - (4.98 - i * 0.56) * scale,
        0.225 * scale,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    });
    ctx.fillStyle = '#28312e';
    ctx.fillRect(
      px - 0.29 * scale,
      py - 2.95 * scale,
      0.58 * scale,
      0.64 * scale,
    );
    ctx.fillStyle = signal.pedestrians ? '#79f3a4' : '#ff7359';
    ctx.font = 'bold ' + Math.max(2, 0.49 * scale) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      signal.pedestrians ? '↔' : '×',
      px,
      py - 2.62 * scale,
      0.53 * scale,
    );
  }
  function station(stop, index) {
    const s = stop.distance;
    face(
      [
        [12.9, 0, s - 4],
        [13.02, 0, s - 4],
        [13.02, 3.1, s - 4],
        [12.9, 3.1, s - 4],
      ],
      '#484b4b',
    );
    face(
      [
        [12.8, 2.96, s - 4],
        [15.6, 2.96, s - 4],
        [15.6, 2.96, s + 4],
        [12.8, 2.96, s + 4],
      ],
      '#ffbd51',
    );
    const [px, py] = project(14.1, 3.45, s - 4);
    const k = focal / depth(14.1, s - 4);
    if (k <= 0) return;
    ctx.fillStyle = '#393842';
    ctx.fillRect(px - 1.85 * k, py - 0.43 * k, 3.7 * k, 0.86 * k);
    ctx.fillStyle = '#ffcd57';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold ' + Math.max(2, 0.38 * k) + 'px sans-serif';
    ctx.fillText('PARADA ' + (index + 1), px, py - 0.12 * k, 3.6 * k);
    ctx.fillStyle = '#fff0d3';
    ctx.font = 'bold ' + Math.max(2, 0.26 * k) + 'px sans-serif';
    ctx.fillText(stop.name.toUpperCase(), px, py + 0.23 * k, 3.6 * k);
    if (race.stopIndex === index && race.boarding) return;
    const boarded = race.serviceHistory[index]?.boarded ?? 0;
    for (let i = boarded; i < stop.board; i++) {
      const place = queuePosition(stop, i);
      person(place.x, -place.z, i);
    }
  }
  function draw(dt = 0) {
    const turn = race.heading - yaw;
    yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * (dt > 0 ? 1 - Math.exp(-dt * 5) : 1);
    sin = Math.sin(yaw);
    cos = Math.cos(yaw);
    eyeX = race.x + 13.9 * sin + 2.05 * cos;
    eyeS = race.distance - 13.9 * cos + 2.05 * sin;
    visibleStart = Math.min(eyeS, eyeS + 580 * cos) - 110;
    visibleEnd = Math.max(eyeS, eyeS + 580 * cos) + 110;
    center =
      width * 0.5 +
      focal * 0.13 +
      Math.sin((race.groupElapsed ?? race.elapsed) * 65) * race.recentHit * 3;
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    const sunX = center - focal * 0.12,
      sunY = horizon - focal * 0.092;
    const glow = ctx.createRadialGradient(
      sunX,
      sunY,
      focal * 0.028,
      sunX,
      sunY,
      focal * 0.21,
    );
    glow.addColorStop(0, '#ffecbdbc');
    glow.addColorStop(1, '#ffdd9c00');
    ctx.fillStyle = glow;
    ctx.fillRect(
      sunX - focal * 0.21,
      sunY - focal * 0.21,
      focal * 0.42,
      focal * 0.42,
    );
    ctx.fillStyle = '#fff1ca';
    ctx.beginPath();
    ctx.arc(sunX, sunY, focal * 0.03, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 5; i++) {
      const x = width * (i * 0.24 + 0.03) - eyeX * 1.3,
        y = height * (0.11 + (i % 3) * 0.058);
      polygon(
        [
          [x, y],
          [x + 36, y - 4],
          [x + 52, y - 13],
          [x + 91, y - 13],
          [x + 112, y - 6],
          [x + 153, y - 4],
          [x + 165, y],
        ],
        '#fff9eb',
      );
    }
    road();
    const objects = [];
    const add = (s, fn, x) => {
      if (s < visibleStart || s > visibleEnd) return;
      const d = depth(x, s);
      if (d > 0.55 && d < 530) objects.push([d, fn]);
    };
    const first = Math.floor(visibleStart / 20);
    for (let i = first; i * 20 < visibleEnd; i++) {
      const s = i * 20;
      for (const side of [-1, 1]) {
        const start = s + (side > 0 ? 0 : 6);
        const x = side > 0 ? ROAD_LIMITS.max + 1 : ROAD_LIMITS.min - 1;
        const diagonalDistance = side > 0 ? 1745 : 1843;
        if (clearOfCrossStreet(start + facadeWidth / 2, facadeWidth / 2) &&
            Math.abs(start + 9.6 - diagonalDistance) > 16)
          add(start + 9.6, () => building(start, side, (((i * 5 + side * 2) % 6) + 6) % 6), x);
        if (clearOfCrossStreet(s + 9, 0.5) && Math.abs(s - OBELISCO.distance) > 55 &&
            !STOPS.some((stop) => Math.abs(stop.distance - s - 9) < 14)) {
          const treeX = side > 0 ? 15.5 : -17;
          add(s + 9, () => tree(treeX, s + 9, i + side), treeX);
        }
      }
    }
    for (const prop of ROAD_PROPS) {
      if (prop.kind === 'lamp') add(prop.distance, () => lamp(prop.x, prop.distance), prop.x);
    }
    add(OBELISCO.distance, () => landmark(OBELISCO.distance), OBELISCO.x);
    add(1749, () => {
      const [x, y] = project(-19.4, 0.4, 1749);
      const k = focal / depth(-19.4, 1749);
      ctx.font = '1000 ' + Math.max(1, k * 4.3) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = '#3e783c';
      ctx.fillText('BA', x, y);
    }, -19.4);
    STOPS.forEach((stop, i) => add(stop.distance - 4, () => station(stop, i), 14.1));
    for (const crossing of CROSSINGS) {
      if (crossing.distance < visibleStart - 3 || crossing.distance > visibleEnd)
        continue;
      const signal = getSignal(crossing, (race.groupElapsed ?? race.elapsed));
      for (const x of [-12.35, 12.35])
        add(crossing.distance + 2.3, () => trafficLight(x, crossing, signal), x);
      for (const walker of getWalkers(crossing, (race.groupElapsed ?? race.elapsed)))
        add(
          walker.distance,
          () => person(walker.x, walker.distance, walker.style, walker.walk),
          walker.x,
        );
    }
    for (const v of race.traffic) {
      if (v.kind === 'bus')
        add(v.distance - 4.1, () => {
          bus(v);
          if (v.boarding) transfer(v);
        }, v.x);
      else add(v.distance - v.halfLength, () => car(v), v.x);
    }
    for (const id of nameplates.keys()) {
      if (id !== undefined && !race.peers?.has(id)) nameplates.delete(id);
    }
    race.peers?.forEach((v, id) => {
      if (!skins.has('rival')) cacheLivery('rival', busLivery(0x25d9df, 1));
      const nameImage = playerNameImage(id, getPlayerName(id));
      add(v.distance - 4.1, () => bus(v, 'rival', nameImage), v.x);
    });
    const nameImage = playerNameImage(undefined, getPlayerName());
    add(race.distance - 4.1, () => {
      bus(race, race, nameImage);
      if (race.boarding) transfer(race);
    }, race.x);
    objects.sort((a, b) => b[0] - a[0]);
    for (const [, render] of objects) render();
  }
  resize();
  return { draw, resize };
}
