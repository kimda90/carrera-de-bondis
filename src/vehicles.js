import * as THREE from 'three';

const cream = '#fff0ce';
const red = '#d64732';
const green = '#126158';
const gold = '#e8bd6e';
const chrome = '#d0d7cc';
const rubber = '#252e32';
const playerLivery = {
  body: red,
  stripe: green,
  line: '60',
  destination: 'RETIRO',
};
const services = [
  ['29', 'LA BOCA', '#e9b147'],
  ['152', 'OLIVOS', '#b43c34'],
  ['59', 'BARRACAS', '#e1bd67'],
  ['67', 'SAAVEDRA', '#81b4a7'],
];
const doorFront = -2.49;
const doorBack = -1.35;
const doorCenter = (doorFront + doorBack) / 2;
const doorWidth = doorBack - doorFront;
const busParts = new WeakMap();

export function busLivery(color, style = -1) {
  if (!services[style]) return playerLivery;
  const [line, destination, stripe] = services[style];
  return {
    body: '#' + new THREE.Color(color).getHexString(),
    stripe,
    line,
    destination,
  };
}
const box = new THREE.BoxGeometry();
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 16);
const metalPaint = new THREE.MeshLambertMaterial({ vertexColors: true });
const colorValue = new THREE.Color();
const vertex = new THREE.Vector3();
const normal = new THREE.Vector3();
const normalMatrix = new THREE.Matrix3();
const transform = new THREE.Object3D();

// Batch the fixed parts so each vehicle uses one draw call for its metalwork.
function bodyBuilder() {
  const positions = [],
    normals = [],
    colors = [];
  function add(
    geometry,
    color,
    x = 0,
    y = 0,
    z = 0,
    sx = 1,
    sy = 1,
    sz = 1,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    transform.position.set(x, y, z);
    transform.rotation.set(rx, ry, rz);
    transform.scale.set(sx, sy, sz);
    transform.updateMatrix();
    colorValue.set(color);
    normalMatrix.getNormalMatrix(transform.matrix);
    const { position, normal: direction } = geometry.attributes;
    const count = geometry.index ? geometry.index.count : position.count;
    for (let i = 0; i < count; i++) {
      const n = geometry.index ? geometry.index.getX(i) : i;
      vertex.fromBufferAttribute(position, n).applyMatrix4(transform.matrix);
      normal.fromBufferAttribute(direction, n).applyNormalMatrix(normalMatrix);
      positions.push(vertex.x, vertex.y, vertex.z);
      normals.push(normal.x, normal.y, normal.z);
      colors.push(colorValue.r, colorValue.g, colorValue.b);
    }
  }
  function block(
    color,
    x,
    y,
    z,
    width,
    height,
    length,
    rx = 0,
    ry = 0,
    rz = 0,
  ) {
    add(box, color, x, y, z, width, height, length, rx, ry, rz);
  }
  function wheelDisk(color, x, y, z, radius, depth) {
    add(cylinder, color, x, y, z, radius, depth, radius, 0, 0, Math.PI / 2);
  }
  function finish(group) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(normals, 3),
    );
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const mesh = new THREE.Mesh(geometry, metalPaint);
    mesh.castShadow = true;
    group.add(mesh);
  }
  return { add, block, wheelDisk, finish };
}

// Each row defines a chamfered horizontal outline of the body.
function shell(builder, rows, door = false) {
  function outline([y, w, front, back, c]) {
    return [
      [-w + c, y, front],
      [w - c, y, front],
      [w, y, front + c],
      [w, y, back - c],
      [w - c, y, back],
      [-w + c, y, back],
      [-w, y, back - c],
      [-w, y, front + c],
    ];
  }
  let low = outline(rows[0]);
  for (let level = 1; level < rows.length; level++) {
    const high = outline(rows[level]);
    const triangles = [];
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      if (door && i === 2 && high[i][1] <= 2.85) {
        const at = (point, z) => [point[0], point[1], z];
        const a = at(low[i], doorFront),
          b = at(high[i], doorFront);
        const c = at(low[i], doorBack),
          d = at(high[i], doorBack);
        triangles.push(...low[i], ...high[i], ...b, ...low[i], ...b, ...a);
        triangles.push(...c, ...d, ...high[j], ...c, ...high[j], ...low[j]);
        continue;
      }
      triangles.push(
        ...low[i],
        ...high[i],
        ...high[j],
        ...low[i],
        ...high[j],
        ...low[j],
      );
    }
    if (level === rows.length - 1) {
      for (let i = 1; i < 7; i++)
        triangles.push(...high[0], ...high[i + 1], ...high[i]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(triangles, 3),
    );
    geometry.computeVertexNormals();
    builder.add(geometry, rows[level][5]);
    low = high;
  }
}

function paint(width, height, draw, resolution = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = width * resolution;
  canvas.height = height * resolution;
  const context = canvas.getContext('2d');
  context.scale(resolution, resolution);
  draw(context);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function lettering(ctx, message, x, baseline, font, color, align = 'center') {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.font = font;
  ctx.fillText(message, x, baseline);
}

function glazing(ctx, x, y, w, h) {
  ctx.fillStyle = '#334d50';
  ctx.fillRect(x, y, w, h);
  const tint = ctx.createLinearGradient(0, y, 0, y + h);
  tint.addColorStop(0, '#5b929e');
  tint.addColorStop(0.3, '#8cb4b3');
  tint.addColorStop(0.34, '#648992');
  tint.addColorStop(0.74, '#3b626c');
  tint.addColorStop(1, '#294850');
  ctx.fillStyle = tint;
  ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 4, y + 4, w - 8, h - 8);
  ctx.clip();
  ctx.fillStyle = '#b2d1c43d';
  ctx.beginPath();
  ctx.moveTo(x + w * 0.1, y);
  ctx.lineTo(x + w * 0.4, y);
  ctx.lineTo(x + w * 0.1, y + h);
  ctx.lineTo(x - w * 0.3, y + h);
  ctx.fill();
  ctx.fillStyle = '#d9a878';
  ctx.fillRect(x + w * 0.41, y + h * 0.8, w * 0.37, h * 0.27);
  ctx.fillStyle = '#52737780';
  ctx.fillRect(x, y + h * 0.7, w, h * 0.3);
  ctx.restore();
}

export function sideLivery(
  right,
  { body: red, stripe: green, line } = playerLivery,
) {
  return paint(
    1536,
    512,
    (ctx) => {
      ctx.save();
      if (right) {
        ctx.translate(1536, 0);
        ctx.scale(-1, 1);
      }
      ctx.fillStyle = cream;
      ctx.fillRect(0, 0, 1536, 512);
      ctx.fillStyle = red;
      ctx.fillRect(0, 235, 1536, 277);
      ctx.fillStyle = green;
      ctx.fillRect(0, 220, 1536, 14);
      ctx.fillStyle = gold;
      ctx.fillRect(0, 237, 1536, 5);
      ctx.beginPath();
      ctx.moveTo(0, 415);
      ctx.bezierCurveTo(370, 410, 710, 470, 997, 383);
      ctx.bezierCurveTo(1245, 309, 1435, 266, 1536, 279);
      ctx.lineTo(1536, 338);
      ctx.bezierCurveTo(1330, 333, 1160, 455, 907, 472);
      ctx.bezierCurveTo(580, 499, 320, 445, 0, 459);
      ctx.fillStyle = green;
      ctx.fill();
      ctx.strokeStyle = gold;
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.fillStyle = '#efa879';
      ctx.fillRect(0, 499, 1536, 5);
      // The sliding windows have separate frames and a fixed upper pane.
      for (let i = 0; i < 7; i++) {
        const x = 8 + i * 218;
        glazing(ctx, x, 18, 198, 189);
        ctx.fillStyle = '#c7c3a7';
        ctx.fillRect(x + 4, 73, 190, 5);
        ctx.fillRect(x + 98, 78, 4, 124);
      }
      if (right) {
        ctx.fillStyle = '#394b47';
        ctx.fillRect(86, 12, 278, 496);
        for (let i = 0; i < 2; i++) {
          glazing(ctx, 93 + i * 135, 24, 125, 225);
          ctx.fillStyle = green;
          ctx.fillRect(94 + i * 135, 259, 123, 224);
          ctx.fillStyle = gold;
          ctx.fillRect(98 + i * 135, 268, 115, 3);
        }
      }
      ctx.restore();
      const signX = right ? 595 : 942;
      lettering(
        ctx,
        'L Í N E A   ' + [...line].join(' '),
        signX,
        315,
        'bold 36px Georgia',
        cream,
      );
      lettering(
        ctx,
        'B U E N O S   A I R E S',
        signX,
        340,
        'bold 16px sans-serif',
        gold,
      );
    },
    line === playerLivery.line ? 1 : 0.5,
  );
}

export function rearLivery({
  body: red,
  stripe: green,
  line,
  destination,
} = playerLivery) {
  return paint(
    640,
    576,
    (ctx) => {
      ctx.fillStyle = cream;
      ctx.fillRect(0, 0, 640, 576);
      ctx.fillStyle = '#3d4d44';
      ctx.fillRect(38, 7, 564, 103);
      ctx.fillStyle = gold;
      ctx.fillRect(43, 12, 554, 93);
      ctx.fillStyle = '#203f3c';
      ctx.fillRect(47, 16, 546, 85);
      lettering(
        ctx,
        line,
        130,
        89,
        line.length === 3 ? '900 72px Georgia' : '900 86px Georgia',
        cream,
      );
      ctx.fillStyle = '#bb985c';
      ctx.fillRect(208, 28, 2, 60);
      lettering(ctx, destination, 398, 64, 'bold 36px sans-serif', cream);
      lettering(
        ctx,
        'B U E N O S   A I R E S',
        399,
        85,
        'bold 14px sans-serif',
        '#d8c699',
      );
      glazing(ctx, 17, 125, 296, 156);
      glazing(ctx, 327, 125, 296, 156);
      ctx.fillStyle = chrome;
      ctx.fillRect(20, 175, 290, 4);
      ctx.fillRect(330, 175, 290, 4);
      ctx.fillStyle = green;
      ctx.fillRect(0, 290, 640, 13);
      ctx.fillStyle = gold;
      ctx.fillRect(0, 303, 640, 5);
      ctx.fillStyle = red;
      ctx.fillRect(0, 308, 640, 268);
      ctx.beginPath();
      ctx.moveTo(0, 347);
      ctx.bezierCurveTo(110, 343, 228, 400, 320, 400);
      ctx.bezierCurveTo(420, 400, 520, 343, 640, 347);
      ctx.lineTo(640, 390);
      ctx.bezierCurveTo(519, 394, 451, 438, 320, 441);
      ctx.bezierCurveTo(208, 441, 99, 395, 0, 390);
      ctx.closePath();
      ctx.fillStyle = green;
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = gold;
      ctx.stroke();
      lettering(
        ctx,
        'Buenos Aires',
        320,
        476,
        'italic bold 36px Georgia',
        cream,
      );
      // Paired scrolls echo the pinstriping on traditional colectivos.
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(320, 464);
        ctx.scale(side, 1);
        ctx.strokeStyle = gold;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(100, 1);
        ctx.bezierCurveTo(130, -15, 162, 14, 176, -3);
        ctx.bezierCurveTo(179, -13, 161, -12, 164, -3);
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = '#252f31';
      ctx.fillRect(247, 502, 146, 43);
      ctx.strokeStyle = '#d7cfb7';
      ctx.lineWidth = 2;
      ctx.strokeRect(250, 505, 140, 37);
      lettering(ctx, 'C 638 721', 320, 533, 'bold 25px monospace', '#efe2ba');
    },
    line === playerLivery.line ? 1 : 0.5,
  );
}

function frontLivery({ line, destination }) {
  return paint(
    640,
    320,
    (ctx) => {
      ctx.fillStyle = cream;
      ctx.fillRect(0, 0, 640, 320);
      ctx.fillStyle = '#25433c';
      ctx.fillRect(18, 10, 604, 86);
      lettering(
        ctx,
        line,
        102,
        79,
        line.length === 3 ? '900 64px Georgia' : '900 75px Georgia',
        cream,
      );
      lettering(ctx, destination, 389, 70, 'bold 46px sans-serif', cream);
      glazing(ctx, 12, 110, 299, 197);
      glazing(ctx, 325, 110, 303, 197);
      ctx.strokeStyle = '#243c3a';
      ctx.lineWidth = 5;
      for (const x of [40, 350]) {
        ctx.beginPath();
        ctx.moveTo(x, 290);
        ctx.lineTo(x + 149, 222);
        ctx.stroke();
      }
    },
    line === playerLivery.line ? 1 : 0.5,
  );
}

function decal(group, map, w, h, x, y, z, rotation, start = 0, end = 1) {
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(w * (end - start), h),
    new THREE.MeshLambertMaterial({ map }),
  );
  plane.position.set(x, y, z);
  plane.rotation.y = rotation;
  const uv = plane.geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++)
    uv.setX(i, start + uv.getX(i) * (end - start));
  plane.translateX(w * ((end + start) / 2 - 0.5));
  group.add(plane);
}

const shadowPlane = new THREE.PlaneGeometry(1, 1);
let shade;
function contactShadow(group, width, length) {
  shade ??= new THREE.MeshBasicMaterial({
    map: paint(64, 64, (ctx) => {
      const fade = ctx.createRadialGradient(32, 32, 10, 32, 32, 32);
      fade.addColorStop(0, 'rgba(23,37,44,0.45)');
      fade.addColorStop(0.7, 'rgba(23,37,44,0.27)');
      fade.addColorStop(1, 'rgba(23,37,44,0)');
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, 64, 64);
    }),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const shadow = new THREE.Mesh(shadowPlane, shade);
  shadow.scale.set(width, length, 1);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.017;
  group.add(shadow);
}

function busWheel(chassis, body, side, z, bodyColor) {
  const pivot = new THREE.Group();
  pivot.position.set(side * 1.235, 0.53, z);
  const wheel = bodyBuilder();
  function disk(color, offset, y, z, radius, depth) {
    wheel.wheelDisk(color, side * offset, y, z, radius, depth);
  }
  disk(rubber, 0, 0, 0, 0.53, 0.22);
  disk('#121f24', 0.113, 0, 0, 0.409, 0.017);
  disk(chrome, 0.125, 0, 0, 0.296, 0.027);
  disk('#617776', 0.142, 0, 0, 0.23, 0.019);
  disk('#bec7b9', 0.157, 0, 0, 0.137, 0.029);
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3;
    disk(
      '#e4d9b7',
      0.159,
      Math.cos(angle) * 0.184,
      Math.sin(angle) * 0.184,
      0.024,
      0.014,
    );
  }
  wheel.finish(pivot);
  chassis.add(pivot);
  for (let i = 0; i < 8; i++) {
    const angle = ((i + 0.5) * Math.PI) / 8;
    body.block(
      bodyColor,
      side * 1.308,
      0.53 + 0.594 * Math.sin(angle),
      z + 0.594 * Math.cos(angle),
      0.13,
      0.095,
      0.257,
      Math.PI / 2 - angle,
    );
    body.block(
      gold,
      side * 1.377,
      0.53 + 0.634 * Math.sin(angle),
      z + 0.634 * Math.cos(angle),
      0.012,
      0.019,
      0.25,
      Math.PI / 2 - angle,
    );
  }
  return pivot;
}

function slidingDoor(body, b, stripe) {
  b.block('#32423f', 0.49, 1.59, doorCenter, 0.08, 2.15, doorWidth);
  for (let i = 0; i < 3; i++) {
    b.block(
      '#b39b71',
      1.21 - i * 0.23,
      0.37 + i * 0.19,
      doorCenter,
      0.27,
      0.075,
      doorWidth,
    );
    b.block(
      '#f8c05d',
      1.345 - i * 0.23,
      0.37 + i * 0.19,
      doorCenter,
      0.014,
      0.065,
      doorWidth,
    );
  }
  for (const z of [doorFront, doorBack]) {
    b.block('#d7b36a', 1.14, 1.74, z, 0.045, 1.98, 0.045);
  }
  return [-1, 1].map((sign) => {
    const leaf = new THREE.Group();
    leaf.position.set(1.323, 0, doorCenter + (sign * doorWidth) / 4);
    const panel = bodyBuilder();
    panel.block('#253d3e', 0, 1.65, 0, 0.062, 2.17, doorWidth / 2);
    panel.block(stripe, 0.036, 1.1, 0, 0.016, 0.96, doorWidth / 2 - 0.056);
    panel.block('#75a0a3', 0.038, 2.08, 0, 0.021, 1.01, doorWidth / 2 - 0.07);
    panel.block('#c8bb99', 0.048, 1.61, 0, 0.026, 0.031, doorWidth / 2 - 0.05);
    panel.block(gold, 0.051, 1.22, -sign * 0.16, 0.023, 0.22, 0.027);
    panel.finish(leaf);
    body.add(leaf);
    return leaf;
  });
}

export function createBus(color, style = -1) {
  const livery = busLivery(color, style);
  const { body: red, stripe: green } = livery;
  const chassis = new THREE.Group();
  const group = new THREE.Group();
  chassis.add(group);
  chassis.name = 'Colectivo · Línea ' + livery.line;
  const wheels = [];
  const b = bodyBuilder();
  shell(
    b,
    [
      [0.7, 1.19, -2.95, 3.61, 0.21],
      [0.8, 1.28, -3.07, 3.7, 0.23, red],
      [1.65, 1.28, -3.07, 3.7, 0.23, red],
      [1.69, 1.28, -3.07, 3.7, 0.23, gold],
      [1.76, 1.28, -3.07, 3.7, 0.23, green],
      [2.85, 1.28, -3.07, 3.7, 0.23, cream],
      [2.9, 1.284, -3.07, 3.71, 0.23, green],
      [2.98, 1.25, -3.04, 3.68, 0.24, cream],
      [3.11, 1.13, -2.98, 3.62, 0.26, cream],
      [3.17, 0.9, -2.9, 3.53, 0.26, '#f5e2bb'],
    ],
    true,
  );
  const busPaint = {
    left: sideLivery(false, livery),
    right: sideLivery(true, livery),
    rear: rearLivery(livery),
    front: frontLivery(livery),
  };
  decal(group, busPaint.left, 6.31, 2.05, -1.282, 1.825, 0.315, -Math.PI / 2);
  const sideEnd = 0.315 + 6.31 / 2;
  decal(
    group,
    busPaint.right,
    6.31,
    2.05,
    1.282,
    1.825,
    0.315,
    Math.PI / 2,
    0,
    (sideEnd - doorBack) / 6.31,
  );
  decal(
    group,
    busPaint.right,
    6.31,
    2.05,
    1.282,
    1.825,
    0.315,
    Math.PI / 2,
    (sideEnd - doorFront) / 6.31,
    1,
  );
  decal(group, busPaint.rear, 2.1, 2.05, 0, 1.825, 3.703, 0);
  decal(group, busPaint.front, 2.1, 1.23, 0, 2.235, -3.073, Math.PI);
  shell(b, [
    [0.76, 0.88, -3.99, -2.94, 0.2],
    [1.12, 1.01, -4.04, -2.94, 0.2, red],
    [1.44, 0.85, -4.0, -2.94, 0.18, red],
    [1.6, 0.72, -3.91, -2.94, 0.15, red],
  ]);
  b.block(chrome, 0, 0.72, 3.72, 2.55, 0.14, 0.18);
  b.block('#596d68', 0, 0.66, 3.74, 2.42, 0.045, 0.17);
  b.block(chrome, 0, 0.72, -4.02, 2.41, 0.13, 0.21);
  b.block('#3c5151', 0, 1.13, -4.035, 1.1, 0.43, 0.041);
  for (let i = 0; i < 6; i++)
    b.block(chrome, 0, 0.96 + 0.066 * i, -4.064, 1.03, 0.024, 0.02);
  b.block('#3f4c48', 0, 0.65, 0, 1.95, 0.27, 6.0);
  for (const side of [-1, 1]) {
    b.block('#788681', side * 0.96, 0.74, 3.82, 0.1, 0.31, 0.12);
    b.block('#44514b', side * 1.126, 1.16, 3.68, 0.15, 0.49, 0.075);
    b.block('#f46a4b', side * 1.126, 1.29, 3.728, 0.11, 0.14, 0.045);
    b.block('#c52c34', side * 1.126, 1.13, 3.728, 0.11, 0.13, 0.045);
    b.block('#ffbc69', side * 1.126, 1.0, 3.728, 0.11, 0.065, 0.045);
    b.block('#d9a956', side * 0.84, 2.99, 3.651, 0.14, 0.078, 0.062);
    const sections =
      side < 0
        ? [[-2.82, 3.44]]
        : [
            [-2.82, doorFront],
            [doorBack, 3.44],
          ];
    for (const [front, back] of sections) {
      const middle = (front + back) / 2;
      b.block(
        '#c7a665',
        side * 1.283,
        1.64,
        middle,
        0.021,
        0.035,
        back - front,
      );
      b.block(chrome, side * 1.278, 0.845, middle, 0.028, 0.037, back - front);
    }
    b.block('#d9caa6', side * 0.65, 3.178, 0.28, 0.025, 0.015, 5.8);
    b.block(red, side * 0.91, 0.98, -3.54, 0.57, 0.49, 0.97);
    b.block('#fff0bc', side * 0.88, 1.24, -3.976, 0.3, 0.21, 0.12);
    b.block('#d9a44d', side * 1.069, 1.13, -3.962, 0.102, 0.12, 0.08);
    b.block(chrome, side * 1.39, 2.39, -2.95, 0.28, 0.035, 0.04);
    b.block('#465a58', side * 1.51, 2.35, -2.95, 0.099, 0.26, 0.13);
    b.block('#a1bac0', side * 1.51, 2.35, -2.88, 0.082, 0.22, 0.015);
    wheels.push(
      busWheel(chassis, b, side, 2.04, red),
      busWheel(chassis, b, side, -2.71, red),
    );
  }
  for (const z of [-1.39, 1.26]) {
    b.block('#b4a78d', 0, 3.207, z, 0.69, 0.076, 0.77);
    b.block('#e5d7b8', 0, 3.246, z, 0.64, 0.044, 0.7);
    for (let i = 0; i < 4; i++)
      b.block('#a99c85', 0, 3.27, z - 0.2 + i * 0.125, 0.46, 0.009, 0.038);
  }
  const doors = slidingDoor(group, b, green);
  b.finish(group);
  contactShadow(chassis, 3.95, 9.15);
  busParts.set(chassis, { body: group, wheels, doors, people: [], travel: 0 });
  return chassis;
}

const carTemplates = new Map();

export function createCar(color = '#317b85', style = 0, distant = false) {
  const key = color + '/' + style + '/' + distant;
  if (carTemplates.has(key)) return carTemplates.get(key).clone();
  const car = new THREE.Group();
  car.name = style === 2 ? 'Taxi de Buenos Aires' : 'Auto particular';
  const b = bodyBuilder();
  const hatch = style === 1;
  const back = hatch ? 1.76 : 2.2;
  shell(b, [
    [0.32, 0.78, -2.02, back, 0.18],
    [0.45, 0.89, -2.1, back, 0.16, color],
    [0.85, 0.9, -2.09, back, 0.14, color],
    [0.98, 0.85, -2.03, back - 0.06, 0.16, color],
  ]);
  const roof = style === 2 ? '#f3b920' : color;
  shell(b, [
    [0.96, 0.79, -1.16, back - 0.48, 0.12],
    [1.46, 0.66, -0.68, hatch ? 1.14 : 0.97, 0.1, '#486775'],
    [1.54, 0.64, -0.6, hatch ? 1.13 : 0.88, 0.11, roof],
  ]);
  for (const s of [-1, 1]) {
    b.block(roof, s * 0.727, 1.21, 0.16, 0.071, 0.51, 0.09, 0, 0, s * 0.245);
    b.block('#ffdf9a', s * 0.62, 0.72, -2.088, 0.36, 0.16, 0.047);
    b.block('#c14239', s * 0.64, 0.72, back - 0.003, 0.36, 0.18, 0.045);
    b.block('#d59e56', s * 0.78, 0.73, back - 0.004, 0.065, 0.135, 0.048);
    for (const z of [-1.29, back - 0.73]) {
      if (distant) {
        b.block(rubber, s * 0.828, 0.33, z, 0.19, 0.53, 0.58);
      } else {
        b.wheelDisk(rubber, s * 0.828, 0.335, z, 0.335, 0.19);
        b.wheelDisk('#9baba7', s * 0.93, 0.335, z, 0.173, 0.025);
      }
    }
  }
  b.block('#5b6768', 0, 0.44, back, 0.99, 0.075, 0.069);
  b.block('#dbd1aa', 0, 0.65, back + 0.006, 0.32, 0.115, 0.052);
  if (style === 2) b.block('#ffc841', 0, 1.61, 0.13, 0.37, 0.14, 0.22);
  b.finish(car);
  contactShadow(car, 2.87, 5.8);
  carTemplates.set(key, car);
  return car.clone();
}

const emergency = {
  police: {
    label: 'POLICÍA',
    stripe: '#2272a1',
    ink: '#163d67',
    body: '#eff3e9',
    halfLength: 2.2,
    halfWidth: 0.9,
    lightY: 1.65,
    lightZ: 0,
    lamps: [0x3b9bff, 0x75caff],
  },
  ambulance: {
    label: 'AMBULANCIA',
    stripe: '#138d82',
    ink: '#155c6a',
    body: '#f4f3df',
    halfLength: 2.75,
    halfWidth: 1.05,
    lightY: 2.66,
    lightZ: -0.8,
    lamps: [0x6cbcff, 0x407dff],
  },
  fire: {
    label: 'BOMBEROS',
    stripe: '#f2bf50',
    ink: '#fff0cb',
    body: '#b33e32',
    halfLength: 3.35,
    halfWidth: 1.175,
    lightY: 2.45,
    lightZ: -2.5,
    lamps: [0xff5340, 0xffb348],
  },
};

function serviceVehicle(kind) {
  const spec = emergency[kind];
  const van = kind === 'ambulance';
  const police = kind === 'police';
  const w = spec.halfWidth,
    z = spec.halfLength;
  const model = police ? createCar('#21476b', 0) : new THREE.Group();
  const b = bodyBuilder();
  if (!police) {
    const r = van ? 0.4 : 0.48;
    for (const side of [-1, 1]) {
      for (const axle of [-z * 0.64, z * 0.62]) {
        b.wheelDisk(rubber, side * (w - 0.09), r, axle, r, 0.24);
        b.wheelDisk(chrome, side * (w + 0.04), r, axle, r * 0.56, 0.035);
      }
    }
    shell(b, [
      [0.5, w - 0.1, -z + 0.08, z - 0.09, 0.17],
      [0.7, w, -z, z, 0.14, spec.body],
      [1.14, w, -z, z, 0.14, spec.body],
    ]);
    const cabBack = van ? -0.96 : -1.22;
    shell(b, [
      [1.13, w - 0.015, -z + 0.08, cabBack, 0.12],
      [1.38, w - 0.025, -z + 0.15, cabBack, 0.11, spec.body],
      [2.15, w - 0.11, -z + 0.43, cabBack - 0.03, 0.13, '#4c7282'],
      [2.26, w - 0.13, -z + 0.47, cabBack - 0.04, 0.12, spec.body],
    ]);
    const top = van ? 2.55 : 2.37;
    shell(b, [
      [1.13, w, cabBack, z, 0.08],
      [top - 0.095, w, cabBack, z, 0.08, spec.body],
      [top, w - 0.07, cabBack + 0.06, z - 0.06, 0.085, spec.body],
    ]);
    for (const side of [-1, 1]) {
      b.block(
        spec.stripe,
        side * (w + 0.004),
        1.15,
        0.1,
        0.021,
        0.16,
        2 * z - 0.38,
      );
      b.block('#fff2b6', side * w * 0.73, 0.96, -z, 0.32, 0.18, 0.06);
      b.block('#f27756', side * w * 0.84, 0.94, z, 0.18, 0.24, 0.055);
      if (van) {
        b.block(
          '#617e83',
          side * w * 0.455,
          2.13,
          z + 0.012,
          w * 0.68,
          0.43,
          0.038,
        );
      } else {
        for (let bay = 0; bay < 3; bay++) {
          const center = -0.54 + bay * 1.29;
          b.block(
            '#a5b2ad',
            side * (w + 0.008),
            1.62,
            center,
            0.032,
            0.7,
            1.15,
          );
          for (let row = 0; row < 4; row++)
            b.block(
              '#718180',
              side * (w + 0.028),
              1.35 + 0.15 * row,
              center,
              0.012,
              0.02,
              1.11,
            );
        }
      }
    }
    if (van) {
      b.block('#728983', 0, 1.72, z + 0.023, 0.03, 1.64, 0.04);
      b.block('#f6c957', 0, 1.11, z + 0.019, w * 1.72, 0.17, 0.035);
    } else {
      for (const side of [-1, 1])
        b.block(chrome, side * 0.38, 2.57, 0.64, 0.078, 0.12, 5.0);
      for (let i = 0; i < 12; i++)
        b.block('#c4cfc7', 0, 2.57, -1.62 + i * 0.41, 0.78, 0.075, 0.055);
      for (const side of [-1, 1])
        b.block('#d9b25b', side * 0.88, 2.45, 0.66, 0.18, 0.12, 3.95);
    }
    b.block(chrome, 0, 0.59, z + 0.015, w * 1.94, 0.13, 0.12);
    contactShadow(model, w * 2.95, z * 2.65);
  }
  if (police) {
    for (const side of [-1, 1])
      b.block('#e8eee8', side * 0.905, 0.752, 0.06, 0.027, 0.38, 2.1);
  }
  if (kind === 'fire') {
    b.block('#869795', 0, 1.28, z + 0.012, 1.52, 0.52, 0.04);
    for (let i = 0; i < 4; i++)
      b.block('#b6c2bc', 0, 1.1 + i * 0.115, z + 0.04, 1.44, 0.03, 0.028);
    for (const side of [-1, 1]) {
      b.block(
        '#ffd070',
        side * 0.44,
        0.879,
        z + 0.033,
        0.86,
        0.1,
        0.025,
        0,
        0,
        side * 0.21,
      );
      b.block('#414f51', side * 0.89, 1.32, z + 0.025, 0.21, 0.66, 0.08);
      b.block('#ff7349', side * 0.89, 1.49, z + 0.08, 0.16, 0.19, 0.027);
      b.block(chrome, side * 0.38, 2.77, 0.65, 0.077, 0.07, 4.2);
    }
    for (let i = 0; i < 9; i++)
      b.block('#d2dfd3', 0, 2.77, -1.15 + i * 0.43, 0.77, 0.046, 0.047);
  }
  const barY = spec.lightY;
  b.block(
    '#364d58',
    0,
    barY - 0.052,
    spec.lightZ,
    police ? 1.07 : 1.5,
    0.085,
    0.28,
  );
  if (!police)
    for (const side of [-1, 1])
      b.block(
        '#3c4f52',
        side * w * 0.69,
        barY - 0.058,
        z - 0.13,
        0.43,
        0.085,
        0.32,
      );
  b.finish(model);
  const map = paint(384, 80, (ctx) => {
    ctx.fillStyle = spec.body;
    ctx.fillRect(0, 0, 384, 80);
    ctx.fillStyle = spec.stripe;
    ctx.fillRect(0, 67, 384, 13);
    let labelX = 192;
    if (van) {
      ctx.fillStyle = spec.stripe;
      ctx.save();
      ctx.translate(41, 32);
      for (let arm = 0; arm < 3; arm++) {
        ctx.rotate(Math.PI / 3);
        ctx.fillRect(-8, -25, 16, 50);
      }
      ctx.restore();
      labelX = 220;
    }
    lettering(
      ctx,
      spec.label,
      labelX,
      50,
      van ? 'bold 40px sans-serif' : 'bold 46px sans-serif',
      spec.ink,
    );
  });
  decal(
    model,
    map,
    police ? 1.4 : van ? 1.93 : 2.1,
    police ? 0.31 : 0.42,
    0,
    police ? 0.74 : van ? 1.62 : 1.79,
    z + 0.05,
    0,
  );
  for (const side of [-1, 1]) {
    decal(
      model,
      map,
      police ? 1.9 : 2.65,
      police ? 0.35 : 0.42,
      side * (w + 0.035),
      police ? 0.76 : van ? 1.95 : 2.11,
      police ? 0.06 : 1.27,
      (side * Math.PI) / 2,
    );
  }
  return model;
}

export function createCarFleet(scene, cars) {
  if (!cars.length) return () => {};
  const byModel = new Map();
  for (const car of cars) {
    const key = car.service || car.color + '/' + car.style;
    if (!byModel.has(key)) byModel.set(key, []);
    byModel.get(key).push(car);
  }
  function instances(geometry, material, capacity) {
    const layer = new THREE.InstancedMesh(geometry, material, capacity);
    layer.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    layer.count = 0;
    // Each visible car already passes a world-space frustum test.
    layer.frustumCulled = false;
    scene.add(layer);
    return layer;
  }
  function layers(template, count) {
    return template.children
      .filter((part) => part.material !== shade)
      .map((part) => {
        part.updateMatrix();
        return {
          layer: instances(part.geometry, part.material, count),
          local: part.matrix,
        };
      });
  }
  const batches = [];
  for (const states of byModel.values()) {
    const { color, style, service } = states[0];
    const spec = emergency[service];
    const template = spec ? serviceVehicle(service) : createCar(color, style);
    const near = layers(template, states.length);
    const far = spec
      ? near
      : layers(createCar(color, style, true), states.length);
    const shadow = template.children.find((part) => part.material === shade);
    shadow.updateMatrix();
    batches.push({ states, spec, near, far, shadow: shadow.matrix });
  }
  const shadows = instances(shadowPlane, shade, cars.length);
  const signalCount = cars.filter((car) => emergency[car.service]).length;
  const lights = signalCount
    ? instances(box, new THREE.MeshBasicMaterial(), signalCount * 4)
    : null;
  const matrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const sphere = new THREE.Sphere();
  const lens = new THREE.Object3D();
  const all = batches
    .flatMap((batch) => [
      ...batch.near,
      ...(batch.near === batch.far ? [] : batch.far),
    ])
    .map((part) => part.layer);
  all.push(shadows);
  if (lights) all.push(lights);

  return function update(distance, elapsed, camera) {
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(
      matrix.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      ),
    );
    for (const layer of all) layer.count = 0;
    for (const { states, spec, near, far, shadow } of batches) {
      for (const state of states) {
        const gap = state.distance - distance;
        if (gap <= -15 || gap >= 350) continue;
        sphere.center.set(state.x, 1.1, -state.distance);
        sphere.radius = spec ? spec.halfLength + 0.55 : 2.65;
        if (!frustum.intersectsSphere(sphere)) continue;
        transform.position.set(state.x, 0, -state.distance);
        transform.rotation.set(0, state.heading, 0);
        transform.scale.set(1, 1, 1);
        transform.updateMatrix();
        for (const { layer, local } of gap > 85 ? far : near) {
          layer.setMatrixAt(
            layer.count++,
            matrix.multiplyMatrices(transform.matrix, local),
          );
        }
        shadows.setMatrixAt(
          shadows.count++,
          matrix.multiplyMatrices(transform.matrix, shadow),
        );
        if (spec) {
          const phase = Math.sin(elapsed * 8 + state.id * 0.81);
          const rearPair = state.service !== 'police';
          for (let lensIndex = 0; lensIndex < (rearPair ? 4 : 2); lensIndex++) {
            const side = lensIndex % 2;
            const rear = lensIndex >= 2;
            lens.position.set(
              (side * 2 - 1) * spec.halfWidth * (rear ? 0.69 : 0.34),
              spec.lightY,
              rear ? spec.halfLength - 0.13 : spec.lightZ,
            );
            lens.scale.set(rear ? 0.37 : spec.halfWidth * 0.6, 0.16, 0.32);
            lens.updateMatrix();
            lights.setMatrixAt(
              lights.count,
              matrix.multiplyMatrices(transform.matrix, lens.matrix),
            );
            colorValue
              .setHex(spec.lamps[side])
              .multiplyScalar(0.68 + 0.47 * phase * (side ? 1 : -1));
            lights.setColorAt(lights.count++, colorValue);
          }
        }
      }
    }
    for (const layer of all) {
      layer.visible = layer.count > 0;
      if (layer.visible) layer.instanceMatrix.needsUpdate = true;
    }
    if (lights?.count) lights.instanceColor.needsUpdate = true;
  };
}

const outfits = [
  ['#d9a278', '#275c88', '#313c4a', '#392e2d'],
  ['#846146', '#e4a133', '#41505a', '#352f2e'],
  ['#c98a64', '#b64c47', '#343e53', '#4b302b'],
  ['#d3a57e', '#63998b', '#57464c', '#895d42'],
  ['#95684a', '#9d6fa6', '#36495e', '#312e31'],
  ['#e1ae85', '#e7cdb0', '#364451', '#5e4232'],
];
const travelers = [];

export function createTraveler(index) {
  const style = index % outfits.length;
  if (!travelers[style]) {
    const [skin, shirt, pants, hair] = outfits[style];
    const person = new THREE.Group();
    const torso = bodyBuilder();
    shell(torso, [
      [0.77, 0.17, -0.11, 0.12, 0.035],
      [1.17, 0.215, -0.14, 0.14, 0.045, shirt],
      [1.31, 0.182, -0.103, 0.12, 0.04, shirt],
    ]);
    torso.block(skin, 0, 1.35, 0, 0.13, 0.11, 0.14);
    shell(torso, [
      [1.36, 0.079, -0.093, 0.076, 0.035],
      [1.41, 0.115, -0.129, 0.109, 0.045, skin],
      [1.58, 0.126, -0.117, 0.127, 0.053, skin],
      [1.655, 0.112, -0.112, 0.116, 0.05, hair],
      [1.687, 0.074, -0.087, 0.08, 0.038, hair],
    ]);
    for (const side of [-1, 1])
      torso.block('#4b3934', side * 0.052, 1.517, -0.13, 0.021, 0.014, 0.01);
    torso.block(skin, 0, 1.47, -0.132, 0.047, 0.045, 0.038);
    torso.block(hair, 0, 1.535, 0.098, 0.248, 0.15, 0.058);
    if (style % 3 === 0) {
      torso.block(shirt, 0, 1.68, -0.07, 0.29, 0.055, 0.33);
    } else if (style % 3 === 1) {
      torso.block(hair, 0, 1.47, 0.134, 0.13, 0.17, 0.11);
    }
    if (style % 2 === 0) {
      torso.block('#755642', 0, 1.02, 0.17, 0.3, 0.35, 0.14);
      for (const side of [-1, 1])
        torso.block('#705747', side * 0.129, 1.17, -0.122, 0.038, 0.245, 0.031);
    }
    torso.finish(person);
    for (const side of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(side * 0.119, 0.8, 0);
      const boot = bodyBuilder();
      boot.block(pants, 0, -0.365, 0, 0.155, 0.74, 0.18);
      boot.block('#443b36', 0, -0.742, -0.05, 0.17, 0.102, 0.27);
      boot.finish(leg);
      person.add(leg);
      const arm = new THREE.Group();
      arm.position.set(side * 0.247, 1.25, 0);
      const sleeve = bodyBuilder();
      sleeve.block(shirt, 0, -0.115, 0, 0.13, 0.26, 0.15);
      sleeve.block(skin, 0, -0.324, -0.005, 0.105, 0.205, 0.122);
      sleeve.finish(arm);
      person.add(arm);
    }
    travelers[style] = person;
  }
  const person = travelers[style].clone();
  person.scale.setScalar(0.94 + 0.038 * (index % 4));
  return person;
}

function walk(person, x, y, z, direction, rhythm, intensity) {
  person.position.set(x, y + Math.abs(Math.sin(rhythm)) * 0.035 * intensity, z);
  person.rotation.y = direction;
  const step = Math.sin(rhythm) * 0.52 * intensity;
  person.children[1].rotation.x = step;
  person.children[2].rotation.x = -step * 0.8;
  person.children[3].rotation.x = -step;
  person.children[4].rotation.x = step * 0.8;
}

export function queuePosition(stop, index) {
  return {
    x: 12.65 + (index % 2) * 0.36,
    z: -stop.distance - 1.17 + index * 0.56,
  };
}

function exchange(parts, bus, state, stop, elapsed, close) {
  const active = Boolean(stop && state.boarding);
  if (active && !parts.service) {
    parts.crowd ??= new THREE.Group();
    if (!parts.crowd.parent) bus.parent.add(parts.crowd);
    parts.crowd.position.set(state.x, 0, -state.distance);
    const heading = state.heading || 0;
    parts.service = {
      stop,
      off: state.alightTarget ?? stop.alight,
      queue:
        state.kind === 'bus'
          ? null
          : Array.from({ length: stop.board }, (_, i) =>
              queuePosition(stop, i),
            ),
      x: state.x,
      cos: Math.cos(heading),
      sin: Math.sin(heading),
      begun: elapsed,
      ended: null,
    };
  }
  if (!parts.service) return;
  const service = parts.service;
  if (active) {
    service.dwell = state.dwell;
    service.boarded = state.boarded;
    service.alighted = state.alighted;
  } else if (service.ended === null) {
    if (service.stop === stop) {
      parts.crowd.visible = false;
      parts.service = null;
      return;
    }
    service.ended = elapsed;
    const record = state.lastService;
    const playerStop = record?.distance === service.stop.distance;
    service.playerStop = playerStop;
    service.boarded = playerStop ? record.boarded : service.stop.board;
    service.alighted = playerStop ? record.alighted : service.off;
  }
  const tail = active ? 0 : Math.min(3.6, elapsed - service.ended);
  if (
    elapsed < service.begun ||
    (!active && Math.abs(state.distance - service.stop.distance) > 70)
  ) {
    parts.crowd.visible = false;
    parts.service = null;
    return;
  }
  parts.crowd.visible = close;
  if (!parts.crowd.visible) return;
  const off = service.off;
  const on = service.stop.board;
  const dwell = service.dwell;
  const count = off + on;
  while (parts.people.length < count) {
    const person = createTraveler(parts.people.length);
    parts.crowd.add(person);
    parts.people.push(person);
  }
  parts.people.forEach((person, i) => {
    if (i >= count) {
      person.visible = false;
      return;
    }
    const outward = i >= on;
    const n = outward ? i - on : i;
    const crosses = outward
      ? (0.4 * (n + 1)) / off
      : 0.4 + (0.6 * (n + 1)) / on;
    const start = outward ? Math.max(0, crosses - 0.07) : crosses - 0.24;
    const end = outward ? crosses + 0.17 : crosses;
    const progress = THREE.MathUtils.smoothstep(dwell, start, end);
    const alighted = service.alighted ?? Math.floor((dwell * off) / 0.4);
    const boarded =
      service.boarded ?? Math.max(0, Math.floor(((dwell - 0.4) * on) / 0.6));
    person.visible = outward
      ? n < alighted || (active && dwell > start)
      : n >= boarded && (active || !service.playerStop);
    if (!person.visible) return;
    let journey = outward ? progress : 1 - progress;
    const doorX = 0.91 * service.cos + doorCenter * service.sin;
    const doorZ = -0.91 * service.sin + doorCenter * service.cos;
    const waiting = !outward && service.queue?.[n];
    const sidewalk = waiting
      ? waiting.x - service.x
      : Math.max(doorX + 1.8, 13.2 - service.x) + (n % 2) * 0.36;
    if (!active) {
      const curbEdge = THREE.MathUtils.clamp(
        (11.8 - service.x - doorX) / (sidewalk - doorX),
        0,
        1,
      );
      journey = THREE.MathUtils.lerp(
        Math.max(curbEdge, journey),
        1,
        Math.min(1, tail * 2),
      );
    }
    const walkAway = outward ? tail : 0;
    const x = THREE.MathUtils.lerp(doorX, sidewalk, journey) + walkAway * 0.32;
    const spacing = waiting
      ? waiting.z - parts.crowd.position.z - doorZ
      : outward
        ? -1.2 - n * 0.62
        : 0.75 + n * 0.56;
    const z = doorZ + spacing * journey * journey - walkAway * 1.25;
    const floor =
      0.65 * (1 - THREE.MathUtils.smoothstep(x, doorX + 0.17, doorX + 0.89));
    const curb = 0.26 * THREE.MathUtils.smoothstep(service.x + x, 11.42, 11.75);
    const facing =
      Math.atan2(-(sidewalk - doorX), -spacing * journey * 1.65) +
      (outward ? 0 : Math.PI);
    const moving = active
      ? progress > 0 && progress < 1
      : tail > 0 && (tail < 0.5 || (outward && tail < 3.6));
    walk(
      person,
      x,
      floor + curb,
      z,
      walkAway > 0 ? -0.24 : facing,
      elapsed * 11 + i * 1.9,
      moving ? 1 : 0.03,
    );
  });
}

export function poseBus(bus, state, stop, elapsed, close = true) {
  const parts = busParts.get(bus);
  if (bus.visible) {
    parts.body.rotation.z = state.lean || 0;
    if (parts.previousDistance !== undefined) {
      const step = Math.hypot(
        state.distance - parts.previousDistance,
        state.x - parts.previousX,
      );
      if (step < 15) parts.travel += step;
    }
    parts.previousDistance = state.distance;
    parts.previousX = state.x;
    const spin = -(parts.travel / 0.53) % (2 * Math.PI);
    const steer = Math.tan(state.steerAngle || 0);
    parts.wheels.forEach((wheel) => {
      // The front wheel inside the turn follows a smaller circle.
      wheel.rotation.y =
        wheel.position.z < 0
          ? Math.atan2(4.75 * steer, 4.75 + wheel.position.x * steer)
          : 0;
      wheel.children[0].rotation.x = spin;
    });
    const dwell = state.dwell || 0;
    const opening = state.boarding
      ? THREE.MathUtils.smoothstep(dwell, 0, 0.08)
      : 0;
    parts.doors.forEach((leaf, i) => {
      const sign = i === 0 ? -1 : 1;
      leaf.position.z = doorCenter + sign * doorWidth * (0.25 + 0.45 * opening);
    });
  }
  exchange(parts, bus, state, stop, elapsed, close);
}
