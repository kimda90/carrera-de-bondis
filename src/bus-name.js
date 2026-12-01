export const BUS_NAME_HEIGHT = 3.9;

export function busNameOpacity(distance) {
  return 1 - 0.22 * Math.min(1, Math.max(0, (distance - 50) / 35));
}

export function createBusNameImage(name) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const font = 'bold 26px Arial, sans-serif';
  ctx.font = font;
  canvas.width = Math.min(380, Math.ceil(ctx.measureText(name).width) + 28);
  canvas.height = 44;
  ctx.fillStyle = 'rgba(18, 27, 29, 0.94)';
  ctx.beginPath();
  ctx.roundRect(0, 0, canvas.width, canvas.height, 9);
  ctx.fill();
  ctx.font = font;
  ctx.fillStyle = '#fff8df';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, canvas.width / 2, canvas.height / 2, canvas.width - 24);
  return canvas;
}
