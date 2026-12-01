import * as THREE from 'three';
import { STOPS, TRACK_LENGTH } from './race.js';
import { CROSSINGS, getSignal, getWalkers } from './transit.js';
import { createTraveler, queuePosition } from './vehicles.js';
import { AVENUES, CROSS_STREETS, OBELISCO, PLAZA, PLAZA_ROADS, ROAD_LIMITS, ROAD_PROPS } from './map.js';

const DISTRICTS = new Map([
  ['Av. Juan de Garay', 'Constitución'],
  ['Av. Independencia', 'Monserrat'],
  ['Rivadavia', 'San Nicolás'],
  ['Av. Córdoba', 'Retiro'],
]);
const ROAD = '#5e6570';
const GLASS = ['#405c69', '#536f79', '#799195', '#435b64'];
const FACADES = [
  '#e5b077',
  '#c7715f',
  '#efc68f',
  '#96c4b2',
  '#e6a159',
  '#dbadac',
  '#b5c2bd',
  '#9db2c0',
];
const TRIM = ['#f7dfb9', '#e9d5ad', '#ffe7c2'];
const CANOPIES = ['#a94e41', '#387d75', '#d99049', '#4e6378'];
const SHOPS = [
  'CAFÉ DEL SUR',
  'KIOSCO',
  'LIBRERÍA',
  'ALMACÉN',
  'BAR CENTRAL',
  'PANADERÍA',
];
const FOLIAGE = [
  ['#5c8056', '#7c9e5c', '#92ad68'],
  ['#526f52', '#6e935b', '#89a563'],
  ['#617f66', '#7e9d69', '#9aaf74'],
  ['#776984', '#a585ad', '#b99abd'],
];

function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

const shapes = {
  box: new THREE.BoxGeometry(1, 1, 1),
  round: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  foliage: new THREE.IcosahedronGeometry(0.58, 1),
  dome: new THREE.SphereGeometry(0.5, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2),
  roof: new THREE.CylinderGeometry(0.32, 0.5, 1, 4)
    .rotateY(Math.PI / 4)
    .scale(Math.SQRT2, 1, Math.SQRT2),
  shaft: new THREE.CylinderGeometry(0.26, 0.5, 1, 4)
    .rotateY(Math.PI / 4)
    .scale(Math.SQRT2, 1, Math.SQRT2),
  tip: new THREE.ConeGeometry(0.5, 1, 4)
    .rotateY(Math.PI / 4)
    .scale(Math.SQRT2, 1, Math.SQRT2),
  shade: new THREE.CircleGeometry(0.5, 9).rotateX(-Math.PI / 2),
};
const surface = new THREE.MeshLambertMaterial({ flatShading: true });
const shade = new THREE.MeshBasicMaterial({
  color: '#26313b',
  transparent: true,
  opacity: 0.17,
  depthWrite: false,
});
const transform = new THREE.Object3D();
const color = new THREE.Color();

function makeAsphalt() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const rng = randomSource(2049);
  const grit = ctx.createImageData(256, 256);
  for (let i = 0; i < grit.data.length; i += 4) {
    const v = Math.round(218 + 34 * rng());
    grit.data.set([v, v, v, 255], i);
  }
  ctx.putImageData(grit, 0, 0);
  for (let n = 0; n < 5; n++) {
    let x = rng() * 256;
    let y = rng() * 256;
    ctx.strokeStyle = n % 2 ? '#b9b9ba' : '#cecece';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let i = 0; i < 7; i++) {
      x += (rng() - 0.4) * 8;
      y += rng() * 8;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(13, 13);
  map.anisotropy = 4;
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshLambertMaterial({ color: ROAD, map });
}

function racingSign(finish) {
  const canvas = document.createElement('canvas');
  canvas.width = finish ? 1024 : 128;
  canvas.height = finish ? 144 : 160;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#22252c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (finish) {
    for (let x = 0; x < 1024; x += 24) {
      for (let y = 0; y < 144; y += 24) {
        if ((x / 24 + y / 24) % 2 === 0) {
          ctx.fillStyle = '#ffedc5';
          ctx.fillRect(x, y, 24, 24);
        }
      }
    }
    ctx.fillStyle = '#e6ae25';
    ctx.fillRect(212, 0, 600, 144);
    ctx.fillStyle = '#282528';
    ctx.fillRect(220, 8, 584, 128);
    ctx.fillStyle = '#ffca29';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 900 97px Arial, sans-serif';
    ctx.fillText('LLEGADA', 510, 80);
  } else {
    ctx.fillStyle = '#ffbe27';
    ctx.fillRect(5, 5, 118, 150);
    ctx.fillStyle = '#323036';
    for (const y of [16, 74]) {
      ctx.beginPath();
      ctx.moveTo(13, y + 38);
      ctx.lineTo(64, y);
      ctx.lineTo(115, y + 38);
      ctx.lineTo(115, y + 76);
      ctx.lineTo(64, y + 37);
      ctx.lineTo(13, y + 76);
      ctx.closePath();
      ctx.fill();
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map });
}

function signMaterial(label, background, ink) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 92;
  const context = canvas.getContext('2d');
  context.fillStyle = background;
  context.fillRect(0, 0, 512, 92);
  context.strokeStyle = ink;
  context.lineWidth = 2;
  context.strokeRect(5, 5, 502, 82);
  context.fillStyle = ink;
  context.font = 'bold 48px Arial, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(label, 256, 49, 478);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map });
}

function stopPaint(bay, name = '') {
  const canvas = document.createElement('canvas');
  canvas.width = bay ? 240 : 512;
  canvas.height = bay ? 960 : 384;
  const ctx = canvas.getContext('2d');
  const { width, height } = canvas;
  const yellow = '#ffca32';
  const black = '#29262c';
  ctx.fillStyle = black;
  ctx.fillRect(0, 0, width, height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (bay) {
    ctx.strokeStyle = yellow;
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, width - 10, height - 10);
    for (const y of [12, height - 82]) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(12, y, width - 24, 70);
      ctx.clip();
      ctx.strokeStyle = yellow;
      ctx.lineWidth = 22;
      for (let x = -70; x < width + 70; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, y + 70);
        ctx.lineTo(x + 55, y);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.fillStyle = yellow;
    ctx.font = '900 150px Arial, sans-serif';
    ctx.fillText('60', width / 2, 446);
    ctx.font = '900 58px Arial, sans-serif';
    ctx.fillText('PARADA', width / 2, 585, width - 38);
  } else {
    ctx.fillStyle = yellow;
    ctx.fillRect(0, 0, width, 81);
    ctx.fillRect(0, height - 75, width, 75);
    ctx.fillStyle = black;
    ctx.font = '900 60px Arial, sans-serif';
    ctx.fillText('PARADA', width / 2, 43);
    ctx.font = 'bold 43px Arial, sans-serif';
    ctx.fillText(name.toUpperCase(), width / 2, height - 35, width - 24);
    ctx.fillStyle = '#fff0c8';
    ctx.font = 'italic 900 206px Arial, sans-serif';
    ctx.fillText('60', width / 2 - 7, 205);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map });
}

function sky(scene) {
  scene.background = new THREE.Color('#c4eaf6');
  scene.fog = new THREE.FogExp2('#c1e4f2', 0.0017);
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        horizon: { value: new THREE.Color('#d3edfc') },
        middle: { value: new THREE.Color('#65b9ef') },
        zenith: { value: new THREE.Color('#1769ce') },
      },
      vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        vec4 projected = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
        gl_Position = projected.xyww;
      }`,
      fragmentShader: `
      varying vec3 direction;
      uniform vec3 horizon;
      uniform vec3 middle;
      uniform vec3 zenith;
      void main() {
        float height = normalize(direction).y;
        vec3 skyColor = mix(horizon, middle, smoothstep(-0.025, 0.17, height));
        skyColor = mix(skyColor, zenith, smoothstep(0.10, 0.58, height));
        float sun = distance(normalize(direction), normalize(vec3(-0.43, 0.42, -1.0)));
        skyColor = mix(skyColor, vec3(1.0, 0.85, 0.58), (1.0 - smoothstep(0.03, 0.23, sun)) * 0.58);
        skyColor = mix(skyColor, vec3(1.0, 0.94, 0.77), 1.0 - smoothstep(0.029, 0.031, sun));
        gl_FragColor = vec4(skyColor, 1.0);
        #include <colorspace_fragment>
      }`,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -100;
  scene.add(dome);
  scene.add(new THREE.HemisphereLight('#e9f7ff', '#8392a1', 1.48));
  const sun = new THREE.DirectionalLight('#fff5d9', 2.15);
  sun.position.set(-62, 65, 47);
  scene.add(sun);

  const cloudGeo = new THREE.IcosahedronGeometry(1, 0);
  const cloudMat = new THREE.MeshBasicMaterial({
    color: '#fff8eb',
    fog: false,
  });
  const clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, 80);
  const rng = randomSource(7821);
  for (let n = 0; n < 20; n++) {
    const x = (rng() - 0.5) * 900;
    const y = 54 + rng() * 190;
    const z = -370 - rng() * 350;
    const span = 11 + rng() * 16;
    for (let puff = 0; puff < 4; puff++) {
      transform.position.set(x + puff * span, y + rng() * 6, z + rng() * 10);
      transform.scale.set(span * (1.3 + rng()), 3 + rng() * 7, span);
      transform.rotation.set(0, 0, 0);
      transform.updateMatrix();
      clouds.setMatrixAt(n * 4 + puff, transform.matrix);
    }
  }
  scene.add(clouds);
  return clouds;
}

function createObelisco() {
  const landmark = new THREE.Group();
  landmark.name = 'Obelisco';
  landmark.position.set(OBELISCO.x, 0, -OBELISCO.distance);
  landmark.scale.y = 1.18;
  function piece(kind, x, y, z, w, h, d, tint) {
    const mesh = new THREE.Mesh(
      shapes[kind],
      new THREE.MeshLambertMaterial({ color: tint, flatShading: true }),
    );
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    landmark.add(mesh);
  }
  piece('box', 0, 0.35, 0, 8.9, 0.52, 9.9, '#d1baa0');
  piece('box', 0, 0.75, 0, 7.9, 0.36, 8.9, '#ecdbbb');
  piece('box', 0, 1.1, 0, 6.8, 0.35, 7.4, '#ddc8a7');
  piece('shaft', 0, 26.65, 0, 5.85, 51, 5.85, '#f4eee1');
  piece('tip', 0, 54.7, 0, 3.05, 5.1, 3.05, '#fff9e6');
  piece('box', 0, 49.8, 1.64, 0.51, 1.62, 0.08, '#776f62');
  piece('box', 1.64, 49.8, 0, 0.08, 1.62, 0.51, '#8b806f');
  piece('box', 0, 4.9, 2.82, 1.21, 1.75, 0.09, '#b5a489');
  return landmark;
}

function pedestrianLens(walking) {
  const canvas = document.createElement('canvas');
  canvas.width = 80;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#202424';
  ctx.fillRect(0, 0, 80, 96);
  const ink = walking ? '#c2ffbf' : '#ff6a50';
  ctx.fillStyle = ctx.strokeStyle = ink;
  ctx.shadowColor = ink;
  ctx.shadowBlur = 4;
  ctx.lineWidth = 7;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(walking ? 43 : 40, 17, 7, 0, Math.PI * 2);
  ctx.fill();
  function stroke(points) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.stroke();
  }
  if (walking) {
    stroke([
      [42, 30],
      [34, 55],
      [23, 79],
    ]);
    stroke([
      [34, 55],
      [46, 64],
      [56, 79],
    ]);
    stroke([
      [41, 32],
      [28, 38],
      [21, 50],
    ]);
    stroke([
      [41, 32],
      [48, 44],
      [60, 47],
    ]);
  } else {
    stroke([
      [40, 30],
      [40, 57],
    ]);
    stroke([
      [28, 51],
      [30, 32],
      [50, 32],
      [52, 51],
    ]);
    stroke([
      [36, 55],
      [35, 81],
    ]);
    stroke([
      [44, 55],
      [45, 81],
    ]);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map });
}

function signalHalo() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const ring = ctx.createRadialGradient(32, 32, 3, 32, 32, 32);
  ring.addColorStop(0, '#fff');
  ring.addColorStop(0.38, 'rgba(255,255,255,.55)');
  ring.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = ring;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(canvas),
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

function crossingCrowd(crossing) {
  const clothes = [
    ['#f3b755', '#485666', '#ba8667'],
    ['#49abac', '#55465a', '#e1af89'],
    ['#c36a5e', '#384a61', '#986b56'],
    ['#a98bc4', '#4c4b58', '#c49372'],
    ['#76a568', '#514a54', '#855e4e'],
    ['#6293b3', '#6a5647', '#d7a785'],
  ];
  const crowd = new THREE.InstancedMesh(shapes.box, surface, 4 * 11);
  crowd.name = 'Peatones · ' + crossing.distance;
  crowd.position.z = -crossing.distance;
  crowd.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  crowd.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 17);
  let painted = false;
  function draw(elapsed) {
    let index = 0;
    for (const walker of getWalkers(crossing, elapsed)) {
      const [shirt, pants, skin] = clothes[walker.style];
      const curb =
        THREE.MathUtils.clamp((Math.abs(walker.x) - 11.45) * 2, 0, 1) * 0.25;
      const stride = Math.sin(walker.walk);
      const lift = walker.moving ? Math.abs(stride) * 0.035 : 0;
      const facing = walker.direction;
      const height = 0.94 + (walker.style % 3) * 0.052;
      function part(dx, y, dz, w, h, d, tint, angle = 0) {
        transform.position.set(
          walker.x + dx,
          curb + (y + lift) * height,
          crossing.distance - walker.distance + dz,
        );
        transform.rotation.set(0, 0, angle);
        transform.scale.set(w, h * height, d);
        transform.updateMatrix();
        crowd.setMatrixAt(index, transform.matrix);
        if (!painted) crowd.setColorAt(index, color.set(tint));
        index++;
      }
      part(0, 1.1, 0, 0.35, 0.6, 0.48, shirt);
      part(0, 1.55, 0, 0.3, 0.32, 0.31, skin);
      part(-facing * 0.025, 1.71, 0, 0.33, 0.12, 0.32, '#51463f');
      for (const side of [-1, 1]) {
        const swing = facing * side * stride * 0.58;
        const dx = Math.sin(swing);
        const down = Math.cos(swing);
        part(
          dx * 0.37,
          0.83 - down * 0.37,
          side * 0.105,
          0.19,
          0.75,
          0.18,
          pants,
          swing,
        );
        part(
          dx * 0.71 + facing * 0.055,
          0.84 - down * 0.72,
          side * 0.105,
          0.29,
          0.16,
          0.19,
          '#39363a',
          swing,
        );
        part(
          -dx * 0.24,
          1.35 - down * 0.24,
          side * 0.278,
          0.15,
          0.47,
          0.15,
          shirt,
          -swing,
        );
        part(
          -dx * 0.48,
          1.35 - down * 0.48,
          side * 0.278,
          0.14,
          0.16,
          0.14,
          skin,
          -swing,
        );
      }
    }
    crowd.instanceMatrix.needsUpdate = true;
    if (!painted) crowd.instanceColor.needsUpdate = true;
    painted = true;
  }
  return { crowd, draw };
}

export function createWorld(scene) {
  const clouds = sky(scene);
  const obelisco = createObelisco();
  scene.add(obelisco);
  const asphalt = makeAsphalt();
  const roadGeo = new THREE.PlaneGeometry(320, 1).rotateX(-Math.PI / 2);
  const signGeo = new THREE.PlaneGeometry(1, 1);
  const shopSigns = SHOPS.map((name, i) =>
    signMaterial(
      name,
      ['#873e36', '#e3ba77', '#305866'][i % 3],
      ['#ffe3a8', '#332f30', '#ffedce'][i % 3],
    ),
  );
  const avenueSign = signMaterial('Av. 9 de Julio', '#294f47', '#f1e9cc');
  const crossStreets = CROSS_STREETS.map(({ name }) =>
    signMaterial(name, '#294f47', '#fff0cc'),
  );
  const bayGeo = new THREE.PlaneGeometry(4, 26).rotateX(-Math.PI / 2);
  const bayPaint = stopPaint(true);
  const clearOfStops = (z) =>
    STOPS.every((stop) => Math.abs(stop.distance + z) > 16);
  const chevSign = racingSign(false);
  const finishSign = racingSign(true);
  const chunks = [];
  const intersections = [];
  const stationQueues = [];
  const pedestrianLenses = [pedestrianLens(false), pedestrianLens(true)];
  const vehicleLens = new THREE.CircleGeometry(0.25, 16);
  const lensMaterial = new THREE.MeshBasicMaterial();
  const haloMaterial = signalHalo();

  for (let block = -1; block < CROSS_STREETS.length; block++) {
    const street = CROSS_STREETS[block];
    const start = street?.distance ?? -130;
    const span = (CROSS_STREETS[block + 1]?.distance ?? start + 140) - start;
    const root = new THREE.Group();
    const batches = new Map();
    const rand = randomSource((block + 3) * 3217);
    const pick = (items) => items[Math.floor(rand() * items.length)];
    const near = 8 - start;
    const crossing = CROSSINGS.find(
      (item) => item.distance === start - 5,
    );
    scene.add(root);
    chunks.push({ root, near, span });

    function shape(kind, x, y, z, w, h, d, tint, rotation = 0, tilt = 0) {
      let batch = batches.get(kind);
      if (!batch) batches.set(kind, (batch = []));
      transform.position.set(x, y, z);
      transform.rotation.set(0, rotation, tilt);
      transform.scale.set(w, h, d);
      transform.updateMatrix();
      batch.push([transform.matrix.clone(), tint]);
    }
    const box = (x, y, z, w, h, d, tint, rotation = 0, tilt = 0) =>
      shape('box', x, y, z, w, h, d, tint, rotation, tilt);
    function sign(mat, x, y, z, w, h, angle = 0) {
      const mesh = new THREE.Mesh(signGeo, mat);
      mesh.position.set(x, y, z);
      mesh.scale.set(w, h, 1);
      mesh.rotation.y = angle;
      root.add(mesh);
      return mesh;
    }

    function tree(x, z, scale, palette) {
      const h = 4.2 * scale;
      shape(
        'shade',
        x + 7.1 * scale,
        0.038,
        z - 4.1 * scale,
        12 * scale,
        1,
        5.2 * scale,
        '#ffffff',
        0.53,
      );
      shape('round', x, h * 0.5, z, 0.49 * scale, h, 0.49 * scale, '#655649');
      shape(
        'round',
        x + 0.36 * scale,
        h * 0.78,
        z,
        0.28 * scale,
        h * 0.67,
        0.28 * scale,
        '#6f6350',
        0,
        -0.38,
      );
      shape(
        'foliage',
        x - scale,
        h + 0.4 * scale,
        z,
        4.4 * scale,
        3.3 * scale,
        4.3 * scale,
        palette[0],
        rand() * 3,
      );
      shape(
        'foliage',
        x + scale,
        h + scale,
        z - 0.4,
        4.8 * scale,
        3.8 * scale,
        4.6 * scale,
        palette[1],
        rand() * 3,
      );
      shape(
        'foliage',
        x - scale * 0.34,
        h + 2 * scale,
        z + 0.7,
        4.3 * scale,
        3.4 * scale,
        4.5 * scale,
        palette[2],
        rand() * 3,
      );
    }
    function light(x, z, side) {
      const metal = '#516063';
      box(x, 0.54, z, 0.46, 0.9, 0.46, metal);
      shape('round', x, 4.85, z, 0.17, 9.3, 0.17, metal);
      box(x - side * 1.15, 9.52, z, 2.45, 0.13, 0.15, metal, 0, -side * 0.11);
      box(x - side * 2.65, 9.62, z, 0.95, 0.18, 0.48, '#545a56');
      box(x - side * 2.65, 9.51, z, 0.8, 0.06, 0.4, '#ffecc6');
    }
    function streetSign(x, z) {
      const metal = '#4e5655';
      const side = Math.sign(x);
      shape('round', x, 1.91, z, 0.12, 3.82, 0.12, metal);
      sign(
        crossStreets[block] ?? avenueSign,
        x + side * 1.2,
        3.57,
        z + 0.1,
        2.74,
        0.52,
      );
    }
    function signals() {
      const z = -crossing.distance;
      const headsZ = z - 12.7;
      const stops = [-12.72, 11.94];
      const heads = [-6.62, 5.84];
      const lampY = [6.78, 6.16, 5.54];
      const lit = ['#ff4033', '#ffd43a', '#54ff95'];
      const dim = ['#582e32', '#51472b', '#274737'];
      const lenses = new THREE.InstancedMesh(vehicleLens, lensMaterial, 6);
      const glow = new THREE.InstancedMesh(signGeo, haloMaterial, 2);
      const pedestrianSigns = [];
      lenses.name = 'Semáforo · ' + crossing.distance;
      glow.frustumCulled = false;
      root.add(lenses, glow);
      for (let column = 0; column < 2; column++) {
        const x = stops[column];
        const headX = heads[column];
        shape('round', x, 3.67, headsZ, 0.22, 7.34, 0.22, '#546262');
        box(
          (x + headX) / 2,
          7.34,
          headsZ,
          Math.abs(x - headX) + 0.16,
          0.19,
          0.21,
          '#546262',
        );
        box(headX, 6.2, headsZ, 0.93, 2.22, 0.48, '#e9ad3e');
        box(headX, 6.2, headsZ + 0.25, 0.78, 2.04, 0.11, '#282c2c');
        for (let i = 0; i < lampY.length; i++) {
          box(
            headX,
            lampY[i] + 0.285,
            headsZ + 0.34,
            0.66,
            0.07,
            0.25,
            '#3e4241',
          );
          transform.position.set(headX, lampY[i], headsZ + 0.327);
          transform.rotation.set(0, 0, 0);
          transform.scale.set(1, 1, 1);
          transform.updateMatrix();
          lenses.setMatrixAt(column * 3 + i, transform.matrix);
        }
        const angle = -Math.sign(x) * 0.7;
        shape('round', x, 1.83, z - 1.8, 0.15, 3.67, 0.15, '#576461');
        box(x, 3.25, z - 1.8, 0.83, 1.04, 0.25, '#454a42', angle);
        pedestrianSigns.push(
          sign(
            pedestrianLenses[0],
            x + 0.14 * Math.sin(angle),
            3.25,
            z - 1.8 + 0.14 * Math.cos(angle),
            0.7,
            0.88,
            angle,
          ),
        );
        box(
          column ? 15 : -17.35,
          0.11,
          z + 1.3,
          column ? 7.2 : 9.7,
          0.29,
          6.3,
          '#d9c6aa',
        );
        box(column ? 11.76 : -12.71, 0.265, z, 0.57, 0.025, 2.85, '#e9ba5a');
      }
      box(-0.3, 0.018, -crossing.stopLine, 22.8, 0.018, 0.52, '#f5ead6');
      const { crowd, draw } = crossingCrowd(crossing);
      root.add(crowd);
      let lastPhase;
      let lastWalk;
      intersections.push((distance, elapsed) => {
        if (!root.visible) return;
        const { phase, pedestrians } = getSignal(crossing, elapsed);
        if (phase !== lastPhase) {
          const active = ['red', 'yellow', 'green'].indexOf(phase);
          for (let column = 0; column < 2; column++) {
            for (let i = 0; i < lampY.length; i++) {
              lenses.setColorAt(
                column * 3 + i,
                color.set(i === active ? lit[i] : dim[i]),
              );
            }
            transform.position.set(heads[column], lampY[active], headsZ + 0.35);
            transform.rotation.set(0, 0, 0);
            transform.scale.set(1.05, 1.05, 1);
            transform.updateMatrix();
            glow.setMatrixAt(column, transform.matrix);
            glow.setColorAt(column, color.set(lit[active]));
          }
          lenses.instanceColor.needsUpdate = true;
          glow.instanceColor.needsUpdate =
            glow.instanceMatrix.needsUpdate = true;
          lastPhase = phase;
        }
        if (pedestrians !== lastWalk) {
          pedestrianSigns.forEach((mesh) => {
            mesh.material = pedestrianLenses[Number(pedestrians)];
          });
          lastWalk = pedestrians;
        }
        const ahead = crossing.distance - distance;
        crowd.visible = Math.abs(ahead) < 210;
        if (crowd.visible) draw(elapsed);
      });
    }
    function flag(x, z) {
      shape('round', x, 5.6, z, 0.1, 11.2, 0.1, '#afb0a1');
      shape('foliage', x, 11.22, z, 0.21, 0.25, 0.21, '#d6b166');
      for (let i = 0; i < 3; i++) {
        const tint = i === 1 ? '#fff0d3' : '#79bdd6';
        box(x + 0.72, 10.77 - i * 0.52, z, 1.44, 0.52, 0.065, tint, -0.14);
        box(
          x + 2.1,
          10.71 - i * 0.52,
          z - 0.035,
          1.4,
          0.52,
          0.065,
          tint,
          0.18,
          -0.09,
        );
      }
      shape('foliage', x + 1.35, 10.25, z + 0.16, 0.39, 0.39, 0.05, '#e3ab44');
    }
    function building(side, front, z, width, floors, style, shopIndex) {
      const depth = 8.8 + rand() * 4;
      const bodyColor =
        FACADES[
          (shopIndex * 3 + style + (side === 1 ? 5 : 0) + block + 8) %
            FACADES.length
        ];
      const trim = pick(TRIM);
      const roof = ['#65717b', '#767877', '#74766e'][style % 3];
      const cx = front + (side * depth) / 2;
      const outward = -side;
      const face = (offset) => front + outward * offset;
      const floorHeight = 2.85;
      const height = 4.35 + floors * floorHeight;
      const bays = Math.max(3, Math.round(width / 3.6));
      const spacing = width / bays;
      box(cx, height / 2, z, depth, height, width, bodyColor);
      box(cx, height - 0.28, z, depth + 0.33, 0.25, width + 0.34, trim);
      box(cx, height + 0.1, z, depth + 0.65, 0.26, width + 0.56, trim);
      box(cx, height + 0.29, z, depth - 0.31, 0.18, width - 0.35, roof);
      box(cx, 3.9, z, depth + 0.27, 0.19, width + 0.29, trim);
      for (const end of [-1, 1]) {
        box(
          face(0.05),
          height * 0.5,
          z + end * (width * 0.5 - 0.24),
          0.19,
          height,
          0.47,
          trim,
        );
      }

      if (style === 0) {
        shape('roof', cx, height + 1.5, z, depth, 2.8, width, roof);
        for (let i = 0; i < bays; i += 2) {
          const wz = z + (i + 0.5 - bays / 2) * spacing;
          box(face(-0.6), height + 0.88, wz, 0.95, 1.65, 1.45, trim);
          box(face(-0.1), height + 0.87, wz, 0.05, 1.03, 0.82, '#566772');
        }
        if (width > 15) {
          const dz = z + width / 2 - 2.1;
          shape('round', face(-1.65), height + 0.75, dz, 3.8, 1.5, 3.8, trim);
          shape('dome', face(-1.65), height + 1.48, dz, 4.35, 6.4, 4.35, roof);
          shape(
            'tip',
            face(-1.65),
            height + 5.12,
            dz,
            0.24,
            1.14,
            0.24,
            '#495c60',
          );
        }
      } else if (style === 2) {
        box(cx, height + 0.72, z, depth - 2.2, 1.1, width - 1.35, bodyColor);
        box(cx, height + 1.3, z, depth - 1.96, 0.18, width - 1.08, trim);
        box(cx, height + 2.05, z, depth * 0.46, 1.4, width * 0.44, bodyColor);
      } else {
        box(cx + side, height + 1, z - width * 0.2, 2.6, 1.55, 3.8, '#9b9280');
        shape(
          'round',
          cx + side,
          height + 2.15,
          z - width * 0.2,
          1.62,
          1.3,
          1.62,
          '#80786a',
        );
      }

      for (let f = 0; f < floors; f++) {
        const y = 5.47 + f * floorHeight;
        const balcony =
          style === 2 || (style === 0 && (f === 0 || f === floors - 1));
        if (balcony) {
          box(face(0.35), y - 1.06, z, 0.9, 0.22, width + 0.2, trim);
          box(face(0.77), y - 0.62, z, 0.06, 0.12, width + 0.1, '#626967');
        }
        for (let col = 0; col < bays; col++) {
          const wz = z + (col + 0.5 - bays / 2) * spacing;
          const w = style === 2 ? spacing * 0.72 : spacing * 0.42;
          box(face(0.055), y, wz, 0.14, 1.84, w + 0.28, trim);
          box(face(0.135), y + 0.01, wz, 0.06, 1.53, w, pick(GLASS));
          if ((col + f + shopIndex) % 4 === 0)
            box(face(0.175), y + 0.5, wz, 0.05, 0.49, w, '#9dada7');
          if (style === 0) box(face(0.18), y + 0.17, wz, 0.06, 0.08, w, trim);
          if (!balcony) box(face(0.14), y - 0.9, wz, 0.31, 0.13, w + 0.4, trim);
          if (balcony)
            box(face(0.77), y - 0.83, wz, 0.08, 0.44, 0.09, '#696d68');
        }
        // Exposed party walls also face the driver at each intersection.
        if (shopIndex % 2 === 0) {
          for (const edge of [-0.28, 0, 0.28]) {
            box(
              cx + edge * depth,
              y,
              z + width / 2 + 0.045,
              1.32,
              1.58,
              0.09,
              pick(GLASS),
            );
            box(
              cx + edge * depth,
              y - 0.82,
              z + width / 2 + 0.11,
              1.57,
              0.12,
              0.25,
              trim,
            );
          }
        }
      }

      const awning = pick(CANOPIES);
      for (let col = 0; col < bays; col++) {
        const wz = z + (col + 0.5 - bays / 2) * spacing;
        box(face(0.06), 1.66, wz, 0.16, 2.55, spacing * 0.81, '#485e62');
        box(face(0.15), 1.74, wz, 0.11, 2.34, 0.12, trim);
        box(
          face(0.62),
          3.04,
          wz,
          1.32,
          0.22,
          spacing * 0.94,
          awning,
          0,
          outward * -0.12,
        );
        box(face(1.18), 2.81, wz, 0.1, 0.33, spacing * 0.94, awning);
      }
      if (shopIndex % 2 === 0) {
        sign(
          shopSigns[shopIndex % shopSigns.length],
          face(0.17),
          3.52,
          z,
          Math.min(width - 1, 8),
          0.68,
          (outward * Math.PI) / 2,
        );
      }
    }

    function shelter(stop, index) {
      const z = -stop.distance;
      const yellow = '#f6b734';
      const steel = '#353f43';
      const bay = new THREE.Mesh(bayGeo, bayPaint);
      bay.name = 'Parada ' + stop.name;
      bay.position.set(9.48, 0.056, z);
      root.add(bay);

      box(14.24, 0.14, z, 5.52, 0.29, 26, '#d9c6aa');
      for (let i = 0; i < 20; i++) {
        box(
          11.52,
          0.19,
          z - 12.35 + 1.3 * i,
          0.25,
          0.32,
          1.3,
          i % 2 ? yellow : steel,
        );
      }
      box(14.64, 3.43, z, 3.56, 0.24, 9.56, steel);
      box(14.64, 3.59, z, 3.64, 0.1, 9.65, yellow);
      for (const end of [-4.29, 0, 4.29]) {
        box(16.08, 1.87, z + end, 0.15, 3.24, 0.15, steel);
      }
      for (const side of [-1, 1]) {
        box(16.06, 1.78, z + side * 2.16, 0.09, 2.09, 4.02, '#94b8bb');
        box(15.65, 0.76, z + side * 2.1, 0.75, 0.17, 3.3, '#a36d48');
        box(15.64, 0.48, z + side * 2.1, 0.27, 0.49, 0.36, steel);
        box(15.96, 1.13, z + side * 2.1, 0.1, 0.44, 3.3, '#b78156');
      }
      const nameplate = signMaterial(
        'LÍNEA 60 · ' + stop.name.toUpperCase(),
        '#373b37',
        '#ffe5a1',
      );
      box(12.88, 3.22, z, 0.14, 0.48, 8.94, steel);
      sign(nameplate, 12.8, 3.22, z, 8.85, 0.49, -Math.PI / 2);
      box(16.25, 2.43, z + 8.1, 0.22, 4.52, 0.22, steel);
      box(16.25, 5.19, z + 8.1, 3.32, 2.49, 0.19, steel);
      sign(stopPaint(false, stop.name), 16.25, 5.19, z + 8.21, 3.29, 2.46);
      const queue = new THREE.Group();
      queue.name = 'Fila · ' + stop.name;
      for (let n = 0; n < stop.board; n++) {
        const person = createTraveler(n);
        const place = queuePosition(stop, n);
        person.position.set(place.x, 0.26, place.z);
        person.rotation.y = Math.PI / 2;
        queue.add(person);
      }
      root.add(queue);
      stationQueues.push({ queue, stop, index });
    }
    function raceBoards(z) {
      for (const side of [-1, 1]) {
        const x = 12.35 * side;
        box(x, 1.65, z, 0.16, 3.3, 0.18, '#555158');
        box(x, 3.35, z, 1.75, 2.24, 0.14, '#3a363c');
        sign(chevSign, x, 3.35, z + 0.08, 1.72, 2.2);
      }
    }
    function pedestrian(x, z) {
      const h = 0.88 + rand() * 0.18;
      const shirt = pick([
        '#b66750',
        '#528781',
        '#bb9b5b',
        '#7d668e',
        '#c2b598',
      ]);
      const skin = pick(['#d3a27a', '#a6795d', '#d4ab8c', '#966c51']);
      const pants = pick(['#485668', '#665a53', '#52636a']);
      for (const leg of [-1, 1])
        box(
          x + 0.105 * leg,
          0.57 * h,
          z + 0.025 * leg,
          0.16,
          0.68 * h,
          0.22,
          pants,
        );
      box(x, 1.15 * h, z, 0.46, 0.59 * h, 0.27, shirt);
      shape('foliage', x, 1.65 * h, z, 0.33, 0.42, 0.32, skin);
      box(x, 1.81 * h, z, 0.28, 0.13 * h, 0.25, '#5c5049');
    }

    const cz = near - span / 2;
    const road = new THREE.Mesh(roadGeo, asphalt);
    road.position.set(0, -0.03, cz);
    road.scale.z = span;
    root.add(road);
    // Leave a cross street between the ends of each block.
    const islandLength = span - 15;
    const islandZ = -(start + span / 2);
    const nearPlaza = Math.abs(-islandZ - OBELISCO.distance) < 94;
    for (const [left, right, grass] of [
      [ROAD_LIMITS.min - 1, -63.5, false], [-48.5, -40.5, true],
      [-23.5, -11.5, true], [11.5, 19.5, false], [32.5, ROAD_LIMITS.max + 1, false],
    ]) {
      const x = (left + right) / 2;
      box(x, 0.07, islandZ, right - left, 0.2, islandLength, '#c4c6bb');
      box(x, 0.174, islandZ, right - left - 0.5, 0.024, islandLength - 0.6,
        grass ? '#7fa444' : '#d9c7b2');
    }
    for (const line of [-56, -35, -29, -6.3, -2.1, 2.1, 6.3, 26]) {
      for (let dz = 22; dz < span - 6; dz += 11)
        box(line, 0.003, near - dz, 0.14, 0.01, 4.6, '#f3eedf');
    }
    for (const avenue of AVENUES) {
      for (const side of [-1, 1]) {
        const edge = avenue.x + side * (avenue.width / 2 - 0.3);
        box(edge, 0.006, islandZ, 0.15, 0.01, islandLength, side < 0 ? '#f0bc43' : '#eeeae0');
      }
      for (let x = avenue.x - avenue.width / 2 + 0.6; x < avenue.x + avenue.width / 2; x += 1.12)
        box(x, 0.008, -start + 5, 0.54, 0.012, 2.8, '#eeeade');
    }
    const palette = pick(FOLIAGE.slice(0, 3));
    const treeCount = Math.max(1, Math.floor(islandLength / 20));
    for (let i = 0; i < treeCount; i++) {
      const z = -start - 9 - (i + 0.5) * islandLength / treeCount;
      if (Math.abs(-z - OBELISCO.distance) > 63) {
        tree(-17.35 + rand() * 1.3, z, 0.96 + rand() * 0.27, palette);
      }
      if (i % 2 === 0 && clearOfStops(z - 2))
        tree(
          14.38,
          z - 2,
          0.79 + rand() * 0.3,
          block % 5 === 0 ? FOLIAGE[3] : palette,
        );
      if (i % 2 === 1) tree(-45, z, 1 + rand() * 0.32, palette);
      if (i % 2 === 0) {
        if (clearOfStops(z + 3.1)) pedestrian(15.1 + rand(), z + 3.1);
        pedestrian(-44.9 - rand(), z - 3.2);
      }
    }
    for (const prop of ROAD_PROPS) {
      if (prop.kind === 'lamp' && prop.distance >= start && prop.distance < start + span)
        light(prop.x, -prop.distance, Math.sign(prop.x));
    }
    const signZ = -start - 9;
    streetSign(clearOfStops(signZ) ? 16.1 : -15.8, signZ);
    if (crossing) signals();
    if (block % 3 === 0) flag(-14.45, near - 20.7);
    for (const [index, stop] of STOPS.entries()) {
      if (-stop.distance <= near && -stop.distance > near - span)
        shelter(stop, index);
    }
    if (block >= 0 && (block % 4 === 0 || nearPlaza)) raceBoards(near - 49);
    if (DISTRICTS.has(street?.name)) {
      const mat = signMaterial(
        DISTRICTS.get(street.name).toUpperCase(),
        '#315767',
        '#fff1ca',
      );
      const z = near - 32;
      for (const x of [-14.05, -18.85])
        box(x, 2.38, z, 0.12, 4.27, 0.13, '#5a635f');
      sign(mat, -16.45, 4.04, z + 0.11, 5.72, 1.1);
    }

    for (const side of [-1, 1]) {
      const count = Math.max(1, Math.round(islandLength / 21));
      const width = islandLength / count;
      let offset = 15.5;
      for (let i = 0; i < count; i++) {
        const z = near - offset - width / 2;
        const front = (side > 0 ? ROAD_LIMITS.max + 0.8 : ROAD_LIMITS.min - 0.8) + side * rand();
        const diagonalDistance = side > 0 ? 1745 : 1843;
        if (Math.abs(-z - diagonalDistance) < width / 2 + 8 ||
            (side < 0 && street?.name === 'Tucumán')) {
          offset += width;
          continue;
        }
        const style = Math.floor(rand() * 3);
        const floors = 3 + Math.floor(rand() * (nearPlaza ? 8 : 5));
        building(
          side,
          front,
          z,
          width - 0.22,
          floors,
          style,
          (i + block + 7) % SHOPS.length,
        );
        if (i % 2 === 0) {
          const h = 18 + rand() * 22;
          const x = front + side * 21;
          const farColor = pick(['#a6a9a7', '#b2ada6', '#b0b9b4', '#bbb0a2']);
          box(x, h / 2, z, 11, h, width * 0.83, farColor);
          for (let y = 6; y < h - 0.7; y += 3) {
            box(x - side * 5.53, y, z, 0.12, 0.86, width * 0.72, '#828e91');
            box(x, y, z + width * 0.417, 8.8, 0.86, 0.13, '#828e91');
          }
        }
        offset += width;
      }
    }

    if (street?.name === 'Tucumán') {
      // Teatro Colón occupies the Cerrito block between Tucumán and Viamonte.
      const z = islandZ;
      const front = -69.4;
      box(front - 10, 10, z, 20, 20, 100, '#cfbd98');
      shape('roof', front - 10, 22, z, 20, 5, 101, '#526b6c');
      for (const dz of [-36, 0, 36]) {
        box(front + 0.4, 10, z + dz, 1.6, 21, 19, '#e0cdae');
        for (let i = -2; i <= 2; i++) {
          const wz = z + dz + i * 3.2;
          box(front + 1.24, 10.6, wz, 0.15, 8.6, 2.35, '#42535d');
          shape('round', front + 1.8, 10.5, wz - 1.48, 0.59, 12.8, 0.59, '#f3dfba');
        }
        box(front + 0.8, 17.3, z + dz, 2.8, 0.8, 20, '#efdfc4');
      }
      sign(signMaterial('TEATRO COLÓN', '#25464d', '#ffedb5'), front + 1.3, 4.4, z, 19, 2, Math.PI / 2);
    }
    if (start <= OBELISCO.distance && start + span > OBELISCO.distance) {
      const z = -OBELISCO.distance;
      function ground(points, height, tint) {
        const outline = new THREE.Shape(points.map(([x, distance]) => new THREE.Vector2(x, distance)));
        const geometry = new THREE.ShapeGeometry(outline).rotateX(-Math.PI / 2);
        const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color: tint }));
        mesh.position.y = height;
        root.add(mesh);
      }
      // Open Diagonal Norte through both building lines and around the paved plaza.
      for (const [i, points] of PLAZA_ROADS.entries())
        ground(points, 0.23 + i * 0.001, ROAD);
      ground(PLAZA, 0.29, '#dccbbc');
      const plazaBed = (x, distance, w, d) => {
        shape('round', x, 0.315, -distance, w, 0.05, d, '#f3e2c8');
        shape('round', x, 0.35, -distance, w - 1.3, 0.04, d - 1.5, '#6caa46');
      };
      plazaBed(-19.4, 1759, 13, 30);
      plazaBed(-21, 1819, 15, 32);
      // Raised BA topiary on the southern approach.
      const baCanvas = document.createElement('canvas');
      baCanvas.width = 240;
      baCanvas.height = 128;
      const ba = baCanvas.getContext('2d');
      ba.font = '1000 130px Arial, sans-serif';
      ba.textAlign = 'center';
      ba.fillStyle = '#264e28';
      ba.fillText('BA', 120, 117);
      ba.fillStyle = '#6ba748';
      ba.fillText('BA', 116, 114);
      const baMap = new THREE.CanvasTexture(baCanvas);
      baMap.colorSpace = THREE.SRGBColorSpace;
      sign(new THREE.MeshBasicMaterial({ map: baMap, alphaTest: 0.5 }), -19.4, 2.4, -1749, 8, 4.25);
      for (const [x, distance, label, background] of [
        [44, 1733, 'DIAGONAL NORTE', '#194c82'],
        [-75, 1821, 'AV. CORRIENTES', '#b63139'],
      ]) {
        const panel = signMaterial(label, background, '#fff4c7');
        for (const dx of [-5.7, 5.7]) box(x + dx, 9.6, -distance, 0.55, 19.2, 0.55, '#48535c');
        box(x, 21, -distance, 17, 4.9, 0.85, '#343f4c');
        sign(panel, x, 21, -distance + 0.44, 16.7, 4.6);
      }
      const plazaSign = signMaterial(
        'Plaza de la República',
        '#415f49',
        '#fff1cd',
      );
      flag(-13.86, z + 10);
      flag(-20.6, z - 10);
      box(-17.35, 2, z + 17.8, 0.16, 3.6, 0.16, '#585f57');
      sign(plazaSign, -17.35, 3.4, z + 17.9, 6.3, 1.1);
    }

    if (start <= TRACK_LENGTH && start + span > TRACK_LENGTH) {
      const z = -TRACK_LENGTH;
      for (const side of [-1, 1]) {
        const x = side * 12.9;
        box(x, 4.64, z, 0.75, 9.24, 0.84, '#3e3c40');
        box(x, 0.51, z, 1.3, 0.95, 1.5, '#d1bc9d');
        for (let y = 1.4; y < 7.7; y += 1.7) {
          box(x, y, z, 0.77, 0.76, 0.87, '#ffc343');
        }
        flag(x + side * 1.6, z - 0.3);
      }
      box(0, 8.86, z, 26.55, 2.81, 0.6, '#363239');
      sign(finishSign, 0, 8.86, z + 0.32, 26.25, 2.57);
      box(0, 0.012, z, 22.3, 0.014, 1.8, '#e7dfcd');
      for (let i = 0; i < 24; i++) {
        box(
          -10.56 + i * 0.92,
          0.025,
          z + (i % 2 ? 0.45 : -0.45),
          0.92,
          0.014,
          0.9,
          '#3e4546',
        );
      }
    }

    for (const [kind, list] of batches) {
      const mesh = new THREE.InstancedMesh(
        shapes[kind],
        kind === 'shade' ? shade : surface,
        list.length,
      );
      list.forEach(([matrix, tint], i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color.set(tint));
      });
      mesh.computeBoundingSphere();
      root.add(mesh);
    }
  }
  function update(distance, elapsed = 0, race) {
    clouds.position.z = -distance;
    obelisco.visible = Math.abs(OBELISCO.distance - distance) < 990;
    const facing = Math.cos(race?.heading ?? 0);
    const north = 130 + 470 * Math.max(0, facing);
    const south = 130 + 470 * Math.max(0, -facing);
    for (const { root, near, span } of chunks) {
      const ahead = -near - distance;
      root.visible = ahead < north && ahead > -span - south;
    }
    for (const updateCrossing of intersections)
      updateCrossing(distance, elapsed);
    for (const { queue, stop, index } of stationQueues) {
      const ahead = stop.distance - distance;
      // The vehicle draws this same queue while its doors are open.
      const active = race?.stopIndex === index;
      queue.visible = Math.abs(ahead) < 160 && !(active && race.boarding);
      if (queue.visible) {
        const boarded =
          race?.serviceHistory?.[index]?.boarded ?? (active ? race.boarded : 0);
        queue.children.forEach((person, n) => {
          person.visible = n >= boarded;
        });
      }
    }
  }
  update(0);
  return { update };
}
