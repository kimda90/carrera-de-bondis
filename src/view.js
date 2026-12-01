import * as THREE from 'three';
import { createBus, createCarFleet, poseBus } from './vehicles.js';
import { STOPS } from './race.js';
import { createWorld } from './world.js';
import { ROAD_LIMITS } from './map.js';
import { BUS_NAME_HEIGHT, busNameOpacity, createBusNameImage } from './bus-name.js';

export function createView(container, race, getPlayerName = () => '') {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
  });
  const canvas = renderer.domElement;
  canvas.setAttribute(
    'aria-label',
    'Cámara de seguimiento del colectivo de la línea 60 en la avenida 9 de Julio',
  );
  canvas.style.cssText = 'display:block;width:100%;height:100%';
  container.append(canvas);

  const scene = new THREE.Scene();
  const world = createWorld(scene);
  const camera = new THREE.PerspectiveCamera(57, 1, 0.2, 1000);
  const bus = createBus();
  const rivals = new Map();
  const nameplates = new Map();
  let rivalTemplate;
  bus.rotation.order = 'YXZ';
  scene.add(bus);
  const updateCars = createCarFleet(
    scene,
    race.traffic.filter((vehicle) => vehicle.kind === 'car'),
  );
  const buses = race.traffic
    .filter((vehicle) => vehicle.kind === 'bus')
    .map((state) => {
      const model = createBus(state.color, state.style);
      scene.add(model);
      return { state, model };
    });
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let followX = race.x;
  let followHeading = race.heading;
  let stopView = 0;
  let lastDistance = race.distance;
  let baseFov = 57;
  let trailingDistance = 11.6;
  let viewportHeight = 1;

  function removeNameplate(model) {
    const plate = nameplates.get(model);
    if (!plate) return;
    model.remove(plate);
    plate.material.map.dispose();
    plate.material.dispose();
    nameplates.delete(model);
  }

  function updateNameplate(model, name, scale) {
    let plate = nameplates.get(model);
    if (plate && plate.name !== name) {
      removeNameplate(model);
      plate = undefined;
    }
    if (!name) return;
    if (!plate) {
      const texture = new THREE.CanvasTexture(createBusNameImage(name));
      texture.colorSpace = THREE.SRGBColorSpace;
      plate = new THREE.Sprite(new THREE.SpriteMaterial({
        map: texture, sizeAttenuation: false, depthWrite: false, fog: false,
      }));
      plate.name = name;
      plate.center.set(0.5, 0);
      plate.position.y = BUS_NAME_HEIGHT;
      plate.frustumCulled = false;
      model.add(plate);
      nameplates.set(model, plate);
    }
    plate.material.opacity = busNameOpacity(model.position.distanceTo(camera.position));
    const { width, height } = plate.material.map.image;
    plate.scale.set(width * scale, height * scale, 1);
  }

  function resize() {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    viewportHeight = height;
    camera.aspect = width / height;
    const portrait = camera.aspect < 0.9;
    baseFov = portrait ? 68 : 57;
    trailingDistance = portrait ? 12.3 : 11.6;
    camera.fov = baseFov;
    camera.updateProjectionMatrix();
    const pixelRatio = Math.min(
      window.devicePixelRatio || 1,
      1.75,
      Math.sqrt(1_800_000 / (width * height)),
    );
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
  }

  function draw(dt = 0) {
    const { distance, x, heading, speed } = race;
    const elapsed = race.groupElapsed ?? race.elapsed;
    const stop = STOPS[race.stopIndex];
    world.update(distance, elapsed, race);
    bus.position.set(x, 0, -distance);
    bus.rotation.y = heading;
    poseBus(bus, race, stop, elapsed);
    for (const [id, model] of rivals) {
      if (race.peers?.has(id)) continue;
      removeNameplate(model);
      scene.remove(model);
      rivals.delete(id);
    }
    race.peers?.forEach((state, id) => {
      let model = rivals.get(id);
      if (!model) {
        rivalTemplate ??= createBus(0x25d9df, 1);
        model = rivalTemplate.clone();
        rivals.set(id, model);
        scene.add(model);
      }
      const gap = Math.abs(state.distance - distance);
      model.visible = gap < 350;
      model.position.set(state.x, 0, -state.distance);
      model.rotation.y = state.heading;
    });
    buses.forEach(({ state, model }) => {
      const gap = Math.abs(state.distance - distance);
      model.visible = gap < 350;
      if (model.visible) {
        model.position.set(state.x, 0, -state.distance);
        model.rotation.y = state.heading;
      }
      poseBus(
        model,
        state,
        STOPS[state.stopIndex],
        elapsed,
        gap < 105,
      );
    });

    const snap = dt <= 0 || distance < lastDistance - 5;
    const blend = snap ? 1 : 1 - Math.exp(-dt * 6);
    const lerp = THREE.MathUtils.lerp;
    followX = lerp(followX, x, blend);
    const turn = heading - followHeading;
    followHeading += Math.atan2(Math.sin(turn), Math.cos(turn)) * (snap ? 1 : 1 - Math.exp(-dt * 5));
    const sin = Math.sin(followHeading);
    const cos = Math.cos(followHeading);
    const shoulder = 2.25 - 1.4 * Math.min(speed / 70, 1);
    const nearStop =
      stop && Math.abs(distance - stop.distance) < 21 && x > 7 && speed < 20;
    const focus = race.boarding ? 1 : nearStop ? 0.28 * (1 - speed / 20) : 0;
    stopView = lerp(stopView, focus, snap ? 1 : 1 - Math.exp(-dt * 4));
    // Keep the road ahead in view while passengers use the right entrance.
    const offset = lerp(shoulder, 4.05, stopView);
    camera.position.set(
      THREE.MathUtils.clamp(followX + offset * cos + trailingDistance * sin, ROAD_LIMITS.min, ROAD_LIMITS.max),
      4.95 - stopView * 0.32,
      -distance + trailingDistance * cos - offset * sin,
    );
    camera.lookAt(
      followX - 14 * sin,
      1.2,
      -distance - 14 * cos,
    );
    const rush = reducedMotion.matches
      ? 0
      : 9 * THREE.MathUtils.smoothstep(speed, 18, 125);
    const fov = baseFov + rush;
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    // Each texture uses two image pixels per CSS pixel.
    const nameScale = 1 / (viewportHeight * camera.projectionMatrix.elements[5]);
    updateNameplate(bus, getPlayerName(), nameScale);
    for (const [id, model] of rivals)
      updateNameplate(model, getPlayerName(id), nameScale);
    updateCars(distance, elapsed, camera);
    renderer.render(scene, camera);
    lastDistance = distance;
  }

  resize();
  draw();
  return { draw, resize };
}
