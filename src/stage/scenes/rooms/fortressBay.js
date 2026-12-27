// 以背墙两道扶壁之间的净宽为尺度，延续原有石墙与手绘悬旗。所有结构件一次合批。
import * as THREE from 'three';
import { K, P, createRng, shade } from '../kit/index.js';
import { getProp } from '../props/index.js';
import { FLOOR_Y, BACK_WALL_Z } from './walls.js';

export function dressBay(plan, bay, root) {
  const rng = createRng(plan.seed + ':bay');
  const group = new THREE.Group();
  root.add(K.put(group, bay.center, FLOOR_Y, BACK_WALL_Z));
  const span = bay.half - 1.05;
  function mount(id, x, y, z, scale, opts = {}) {
    const o = getProp(id).build({ rng, ...opts });
    o.scale.setScalar(scale);
    group.add(K.put(o, x, y, z));
  }
  function bar(x0, y0, x1, y1, z, w, color = P.woodDark, family = 'wood') {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const m = K.box({ color, family, size: [len, w, w * 0.83] });
    m.rotation.z = Math.atan2(y1 - y0, x1 - x0);
    group.add(K.put(m, (x0 + x1) * 0.5, (y0 + y1) * 0.5, z));
  }

  if (plan.kind === 'armory') {
    // 军械架的盾数取决于墙宽。上面露枪头，下面收住长柄。
    const count = Math.max(2, Math.floor((span * 2) / 5.6));
    for (const y of [7, 13.6]) bar(-span, y, span, y, 2.25, 1.25);
    for (let i = 0; i < count; ++i) {
      const x = span * ((i + 0.5) * 2 / count - 1);
      const h = 17 + rng() * 2.2;
      for (const d of [-1, 1]) {
        bar(x + 0.86 * d, 1.4, x + 1.7 * d, h, 2.58, 0.37, P.wood);
        group.add(K.put(K.cone({ color: P.silver, r: 0.66, h: 2.5, family: 'metal', seg: 4 }),
          x + 1.7 * d, h + 0.92, 2.58));
      }
      mount('shieldWall', x, 6.9 + rng() * 0.88, 3.24, 1.2);
    }
  } else if (plan.kind === 'collapse') {
    const dir = rng() < 0.5 ? 1 : -1;
    bar(-span, 27.5, span, 29, 2.4, 2.3);
    bar(dir * span, 28, -dir * span * 0.4, 0.2, 3.1, 1.9);
    bar(-dir * span, 27.5, -dir * span * 0.66, 13, 2.8, 1.46, P.wood);
    for (let i = 0; i < 7; i++) {
      const r = rng() * 2.3 + 1.2;
      const rock = K.cyl({ r, rTop: r * 0.76, h: r * 1.26, color: shade(P.rock, rng() * 0.057), seg: 5 });
      K.jitter(rock, rng, { pos: 0.12, rot: 0.33 });
      group.add(K.put(rock, -dir * span * rng(), r * 0.49, 4.6 + rng() * 1.1));
    }
  } else if (plan.kind === 'cloister') {
    const scale = Math.min(1.38, span / 7.45);
    mount('reliefBattle', 0, 1.4, 1.55, scale);
    for (const d of [-1, 1]) mount('pilasterHalf', d * span, 0, 1.46, 1.35, { shaftH: 21 });
  } else {
    // 首领厅收紧墙面节奏。竖向石带留在旗的两边，短链的下垂量随墙宽变化。
    for (const d of [-1, 1]) mount('wallColumnStrip', d * span * 0.66, 0, 1.13, Math.min(1.47, span / 9));
    const links = 2 * Math.floor(span / 1.4) + 1;
    for (let i = 0; i <= links; i++) {
      const u = i / links * 2 - 1;
      const ring = new THREE.Mesh(K.paint(new THREE.TorusGeometry(0.69, 0.17, 4, 8), P.iron), K.materialOf('metal'));
      ring.scale.x = 1.37;
      ring.rotation.set(i % 2 ? 1 : 0.27, 0, u * 0.4, 'ZXY');
      group.add(K.put(ring, span * u, 26 + span * u * u * 0.24, 4.2));
    }
  }
}
