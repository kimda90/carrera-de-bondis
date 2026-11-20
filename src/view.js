import * as THREE from 'three';
import { createBus, createCarFleet, poseBus } from './vehicles.js';
import { STOPS } from './race.js';
import { createWorld } from './world.js';

export function createView(container, race) {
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

  function resize() {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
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
        model.position.set(state.x, 0, -state.distance);
        model.rotation.y = state.heading;
      }
      const gap = state.distance - distance;
      model.visible = gap > -20 && gap < 350;
      const snap = !dt || Math.abs(model.position.z + state.distance) > 12;
      const blend = snap ? 1 : 1 - Math.exp(-dt * 16);
      model.position.x += (state.x - model.position.x) * blend;
      model.position.z += (-state.distance - model.position.z) * blend;
      const turn = state.heading - model.rotation.y;
      model.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * blend;
    });
    buses.forEach(({ state, model }) => {
      const gap = state.distance - distance;
      model.visible = gap > -15 && gap < 350;
      if (model.visible) {
        model.position.set(state.x, 0, -state.distance);
        model.rotation.y = state.heading;
      }
      poseBus(
        model,
        state,
        STOPS[state.stopIndex],
        elapsed,
        gap > -20 && gap < 105,
      );
    });

    const snap = dt <= 0 || distance < lastDistance - 5;
    const blend = snap ? 1 : 1 - Math.exp(-dt * 6);
    const lerp = THREE.MathUtils.lerp;
    followX = lerp(followX, x, blend);
    followHeading = lerp(
      followHeading,
      heading,
      snap ? 1 : 1 - Math.exp(-dt * 3.8),
    );
    const yaw = THREE.MathUtils.clamp(followHeading * 0.67, -0.55, 0.55);
    const shoulder = 2.65 - 1.5 * Math.min(speed / 70, 1);
    const chaseX = THREE.MathUtils.clamp(
      followX + shoulder + Math.sin(yaw) * trailingDistance,
      -11.7,
      11.7,
    );
    const chaseLookX = followX - shoulder * 1.45 - Math.sin(yaw) * 13;
    const nearStop =
      stop && Math.abs(distance - stop.distance) < 21 && x > 7 && speed < 20;
    const focus = race.boarding ? 1 : nearStop ? 0.28 * (1 - speed / 20) : 0;
    stopView = lerp(stopView, focus, snap ? 1 : 1 - Math.exp(-dt * 4));
    // Keep the road ahead in view while passengers use the right entrance.
    const stopShoulder = Math.min(12.1, followX + 4.05);
    camera.position.set(
      lerp(chaseX, stopShoulder, stopView),
      4.95 - stopView * 0.32,
      -distance + trailingDistance * Math.cos(yaw),
    );
    camera.lookAt(
      chaseLookX + stopView * 0.7,
      1.2,
      -distance - 14 * Math.cos(yaw),
    );
    const rush = reducedMotion.matches
      ? 0
      : 9 * THREE.MathUtils.smoothstep(speed, 18, 125);
    const fov = baseFov + rush;
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    updateCars(distance, elapsed, camera);
    renderer.render(scene, camera);
    lastDistance = distance;
  }

  resize();
  draw();
  return { draw, resize };
}
