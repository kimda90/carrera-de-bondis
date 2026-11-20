import * as THREE from 'three';
import { createBus, createCar, poseBus } from './vehicles.js';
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
  bus.rotation.order = 'YXZ';
  scene.add(bus);
  const vehicles = race.traffic.map(({ kind, color, style }) => {
    const vehicle =
      kind === 'bus' ? createBus(color, style) : createCar(color, style);
    scene.add(vehicle);
    return vehicle;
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
    const { distance, x, heading, speed, elapsed } = race;
    const stop = STOPS[race.stopIndex];
    world.update(distance);
    bus.position.set(x, 0, -distance);
    bus.rotation.y = heading;
    poseBus(bus, race, stop, elapsed);
    race.traffic.forEach((state, i) => {
      const model = vehicles[i];
      const gap = state.distance - distance;
      model.visible = gap > -15 && gap < 350;
      if (model.visible) {
        model.position.set(state.x, 0, -state.distance);
        model.rotation.y = state.heading;
      }
      if (state.kind === 'bus')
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
    // Stay below the shelter roof and point at the front entrance during the exchange.
    const portrait = camera.aspect < 0.9;
    camera.position.set(
      lerp(chaseX, Math.min(15.6, x + 7.2), stopView),
      lerp(4.95, 2.5, stopView),
      -distance +
        lerp(trailingDistance * Math.cos(yaw), portrait ? 10.5 : 9.8, stopView),
    );
    camera.lookAt(
      lerp(chaseLookX, x + 1.55, stopView),
      lerp(1.2, 1.35, stopView),
      -distance + lerp(-14 * Math.cos(yaw), -1.25, stopView),
    );
    const rush = reducedMotion.matches
      ? 0
      : 9 * THREE.MathUtils.smoothstep(speed, 18, 125);
    const fov = baseFov + rush + -5 * stopView;
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    renderer.render(scene, camera);
    lastDistance = distance;
  }

  resize();
  draw();
  return { draw, resize };
}
