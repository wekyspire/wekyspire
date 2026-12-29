// 牌背用与牌库相同的蓝灰底。尖塔、月轮和红围巾只保留能在半张牌尺寸下读出的轮廓。
import { CanvasTexture, SRGBColorSpace } from 'three';
import { pinGpuResource } from '../gpuResources.js';

let back = null;
export function cardBackTexture() {
  if (back || typeof document === 'undefined') return back;
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 540;
  const c = canvas.getContext('2d');
  c.scale(2, 2);
  // 背面共用正面的 UV，预先做一次水平镜像。
  c.translate(100, 0); c.scale(-1, 1);
  const outline = '#96b1d3', dusk = '#4d6585', navy = '#182436', dark = '#0e1729';
  const moon = '#e2d9bc', gold = '#afa17a';
  const polygon = (color, ...points) => {
    c.beginPath();
    for (const [x, y] of points) c.lineTo(x, y);
    c.closePath(); c.fillStyle = color; c.fill();
  };
  const line = (color, width, ...points) => {
    c.beginPath();
    for (const [x, y] of points) c.lineTo(x, y);
    c.strokeStyle = color; c.lineWidth = width; c.stroke();
  };
  const circle = (x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); };
  const diamond = (x, y, w, color) => polygon(color, [x - w, y], [x, y - w * 1.46], [x + w, y], [x, y + w * 1.46]);
  c.beginPath();
  c.roundRect(-98, 2, 196, 266, 10);
  c.clip();
  c.fillStyle = navy; c.fillRect(-100, 0, 200, 270);
  c.lineWidth = 6; c.strokeStyle = outline; c.stroke();
  const sky = c.createLinearGradient(0, 24, 0, 220);
  sky.addColorStop(0, '#1a2c48'); sky.addColorStop(0.55, '#39577f'); sky.addColorStop(1, '#8090ac');
  c.fillStyle = sky;
  c.fillRect(-84, 16, 168, 238);
  for (let x = -340; x < 86; x += 8) {
    line('#9eb5d21c', 1.4, [x, 17], [x + 235, 252]);
  }
  circle(0, 110, 56);
  c.strokeStyle = gold; c.lineWidth = 1.4; c.stroke();
  circle(0, 110, 45);
  c.fillStyle = moon; c.fill();
  for (const [x, y] of [[-42, 53], [47, 63], [-73, 132], [26, 32], [65, 102], [-60, 84]]) diamond(x, y, 2.4, moon);
  for (const side of [-1, 1]) {
    c.save(); c.scale(side, 1);
    polygon(dusk, [0, 171], [50, 132], [64, 144], [86, 119], [86, 219], [0, 219]);
    polygon(navy, [0, 183], [24, 173], [44, 159], [52, 161], [86, 148], [86, 219], [0, 219]);
    polygon(dark, [0, 212], [46, 194], [86, 173], [86, 254], [0, 254]);
    // 角上的金属书扣，与牌面角标同形。
    polygon(navy, [85, 16], [85, 56], [50, 16]);
    polygon(navy, [85, 253], [85, 214], [50, 253]);
    line(outline, 1.6, [0, 13], [70, 13], [87, 29], [87, 241], [70, 257], [0, 257]);
    line(gold, 1.8, [31, 21], [57, 21], [79, 43], [79, 80]);
    line(gold, 1.8, [31, 249], [57, 249], [79, 227], [79, 190]);
    for (const y of [27, 243]) diamond(74, y, 4.4, moon);
    c.restore();
  }
  // 窄塔向上穿出月轮，向下由悬梯接上山路。
  polygon(dark, [-24, 205], [-14, 114], [-21, 107], [-21, 101], [-13, 101], [-8, 81], [0, 30],
    [8, 81], [13, 101], [21, 101], [21, 107], [14, 114], [24, 205]);
  polygon('#314563', [-19, 196], [-12, 114], [-3, 113], [-6, 186]);
  polygon(dark, [-35, 201], [-35, 134], [-30, 111], [-24, 134], [-24, 145], [24, 145], [24, 134], [30, 111], [35, 134], [35, 201]);
  line(dusk, 3, [-33, 149], [33, 149]);
  line(gold, 2.2, [-17, 106], [17, 106]);
  polygon('#efc882', [-6, 200], [-6, 170], [0, 163], [6, 170], [6, 200]);
  diamond(0, 125, 3.6, moon);
  for (let i = 1; i <= 6; i++) {
    const x = 8 + i * i * 0.96, y = 188 + 2 * i + i * i * 0.76;
    line(i > 4 ? dusk : gold, 1 + i * 0.49, [-x, y], [x, y]);
  }
  polygon('#c24443', [1, 48], [16, 43], [32, 48], [50, 44], [35, 57], [15, 54], [1, 60]);
  diamond(0, 17, 7, gold); diamond(0, 17, 3.6, dark); diamond(0, 250, 5.1, gold);
  const texture = new CanvasTexture(canvas);
  texture.name = 'card:moonlitTower';
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  back = pinGpuResource(texture, texture.name);
  return back;
}
