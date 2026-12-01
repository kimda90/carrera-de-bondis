import { STOPS, TRACK_LENGTH } from './race.js';
import { AVENUES, CROSS_STREETS, DIAGONAL, OBELISCO, PLAZA, ROAD_LIMITS } from './map.js';

const route = [[0, 0]];
for (const stop of STOPS) {
  route.push([0, stop.distance - 70], [stop.x, stop.distance - 12],
    [stop.x, stop.distance + 12], [0, stop.distance + 70]);
}
route.push([0, TRACK_LENGTH]);

export function drawRouteMap(canvas, driver) {
  const ctx = canvas.getContext('2d');
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!ctx || !w || !h) return;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#203936';
  ctx.fillRect(0, 0, w, h);

  // Keep north up while driving. The narrow lobby overview reads left to right.
  const south = driver ? driver.distance - 65 : -160;
  const north = driver ? driver.distance + 245 : TRACK_LENGTH + 160;
  const west = ROAD_LIMITS.min - 15, east = ROAD_LIMITS.max + 15;
  function project(x, distance) {
    const across = (x - west) / (east - west);
    const along = (distance - south) / (north - south);
    return driver ? [across * w, (1 - along) * h] : [along * w, across * h];
  }
  function path(points, color, width) {
    ctx.beginPath();
    points.forEach(([x, d], i) => {
      const [px, py] = project(x, d);
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  for (const { x, width } of AVENUES)
    path([[x, south], [x, north]], '#637478', width * (driver ? w : h) / (east - west));
  for (const street of CROSS_STREETS) {
    if (street.distance < south || street.distance > north) continue;
    path([[west, street.distance], [east, street.distance]], '#637478', driver ? 4 : 1.3);
  }
  path(DIAGONAL, '#758586', driver ? 5 : 2.5);
  ctx.beginPath();
  PLAZA.forEach(([x, d], i) => {
    if (i) ctx.lineTo(...project(x, d));
    else ctx.moveTo(...project(x, d));
  });
  ctx.closePath();
  ctx.fillStyle = '#859475';
  ctx.fill();
  path(route, '#132725', driver ? 5 : 4);
  path(route, '#ffd72e', driver ? 2.5 : 2);
  const [ox, oy] = project(OBELISCO.x, OBELISCO.distance);
  ctx.fillStyle = '#fbf2cb';
  ctx.beginPath();
  ctx.moveTo(ox, oy - 4);
  ctx.lineTo(ox + 2, oy + 3);
  ctx.lineTo(ox - 2, oy + 3);
  ctx.fill();
  if (driver && oy > 10 && oy < h - 10) {
    ctx.font = 'bold 9px sans-serif';
    ctx.fillText('Obelisco', Math.max(2, ox - 39), oy - 5);
  }
  STOPS.forEach((stop, i) => {
    const [x, y] = project(stop.x, stop.distance);
    const next = driver && i === driver.stopIndex;
    const size = next ? 4 : 2.6;
    ctx.fillStyle = next ? '#a5ff49' : '#fee08d';
    ctx.strokeStyle = '#1f2825';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.rect(x - size, y - size, size * 2, size * 2);
    ctx.fill();
    ctx.stroke();
  });
  const [fx, fy] = project(0, TRACK_LENGTH);
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = i % 2 ? '#162225' : '#fffadd';
    ctx.fillRect(fx + (i % 3) * 2.5, fy - 6 + Math.floor(i / 3) * 2.5, 2.5, 2.5);
  }
  if (!driver) return;
  ctx.save();
  ctx.translate(...project(driver.x, driver.distance));
  ctx.rotate(-driver.heading);
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(4.5, 4.5);
  ctx.lineTo(0, 2.8);
  ctx.lineTo(-4.5, 4.5);
  ctx.closePath();
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#141d24';
  ctx.lineWidth = 2;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#162927';
  ctx.fillRect(3, 3, 14, 14);
  ctx.fillStyle = '#fff4d9';
  ctx.font = 'bold 10px sans-serif';
  ctx.fillText('N', 6.5, 13.5);
}
