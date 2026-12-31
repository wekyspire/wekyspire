// 同一批演员接受剧本指令和房间即兴动作。入镜走位用机器锚点，不依赖卡牌/战斗状态。
// 故事是否带瑞米由 Shell 决定。脚本控制期间，镜头与闲逛均不能覆盖走位。
import { playerStandeeFile } from '../art/playerSwordArt.js';
import { createRng } from '../scenes/kit/scatter.js';
import { FLOOR_Y } from '../scenes/rooms/walls.js';
import { WRAP_RADIUS } from '../scenes/props/trainingDummy.js';
import { RoomUnitObject } from '../objects/RoomUnitObject.js';

const REMI_ART = {
  idle: { file: 'unit_remi_front.webp', facing: -1 },
  back: { file: 'unit_remi.webp', facing: 1 },
};

export function createRoomUnits({ scene, unitArt, remi = false, sword = false, room, sounds, notify, seed = 0 } = {}) {
  const units = new Map(), directed = new Set();
  const rng = createRng(seed + ':actors');
  const weather = room?.interior?.weather;
  let heard = weather?.heard;
  const fire = room?.interactives?.get('camp');
  const post = room?.interactives?.get('training');
  const home = fire
    ? { x: post ? (fire.x + post.x) * 0.5 : fire.x + 9.6, z: fire.z + (post ? 12.6 : 6.4) }
    : { x: -8, z: -6 };
  function step(n, position) {
    const left = n % 2 === 1;
    if (weather) notify?.('footfall', { at: position, force: 0.57 });
    sounds?.play(left ? 'boot' : 'heel', { pan: position.x / 52, rate: left ? 0.89 : 0.96 });
  }
  function spawn(name, art, standeeHeight, x, z) {
    const actor = new RoomUnitObject({
      name, unitArt, art, standeeHeight, onStep: name === 'knight' ? step : null,
    });
    actor.position.set(x, FLOOR_Y, z);
    scene.add(actor);
    units.set(name, actor);
    return actor;
  }
  const knightHeight = 13;
  const knight = spawn('knight', { idle: playerStandeeFile(sword ? 'sword1' : null) }, knightHeight, home.x, home.z);
  const foxSeat = near => fire ? { x: fire.x - (near ? 7.4 : 8.9), z: fire.z + (near ? 2.5 : 4.6) } : { x: 5, z: -10 };
  const seat = foxSeat(false);
  let fox = remi ? spawn('remi', REMI_ART, 7, seat.x, seat.z) : null;
  knight.face(fire ? -1 : 1);
  if (fire && fox) fox.setPose('sit', { hold: true });
  let focus = null, glance = null, idleIn = 2.9 + rng() * 1.8;
  let disposed = false;
  const free = actor => actor && !directed.has(actor.unitName);
  // 营地找回瑞米与休整共用同行快照。进房时就在场的瑞米不重演，退镜和剧本可以接走她。
  function rejoin() {
    if (fox || disposed || !fire) return;
    const near = focus === 'camp';
    const { x, z } = foxSeat(near);
    fox = spawn('remi', REMI_ART, 7, near ? fire.x - 27 : x, z);
    if (!near) { fox.setPose('sit', { hold: true }); return; }
    fox.setPose('alert');
    fox.moveTo(x, z, { duration: 0.66, hopHeight: 0.66, face: 1 }).then(arrived => {
      if (arrived && !disposed && focus === 'camp' && free(fox)) fox.setPose('happy');
    });
  }

  function look(name) {
    const target = room?.interactives?.get(name);
    if (free(knight) && target && !knight.moving) {
      knight.face(target.x - knight.position.x);
      knight.setPose('listen');
    }
    if (free(fox) && target && !fox.moving) {
      fox.face(target.x - fox.position.x);
      fox.setPose('curious');
    }
  }

  function frame(name) {
    if (focus === name) return;
    focus = name;
    glance = null;
    if (!fire) { look(name); return; }
    const atFire = name === 'camp', atPost = name === 'training';
    if (free(knight)) {
      // 直拳伸到身高约 0.64 处，脚留在木桩稍后方，拳锋落在迎面那层缠布上。
      const x = atFire ? fire.x + 8.9 : atPost ? post.x - post.scale * WRAP_RADIUS - knightHeight * 0.64 : home.x;
      const z = atFire ? fire.z + 2.4 : atPost ? post.z - 1.07 : home.z;
      const face = atFire ? -1 : atPost || room.campfire.spent ? 1 : -1;
      knight.moveTo(x, z, { duration: 0.46, face });
      knight.setPose(atFire ? 'warm' : atPost ? 'ready' : 'idle', { hold: !!name, blendMs: 240 });
    }
    if (free(fox)) {
      const { x, z } = foxSeat(atFire);
      fox.moveTo(x, z, { duration: 0.39, face: 1 });
      fox.setPose(atPost ? 'alert' : atFire ? 'curious' : 'sit', { hold: !name });
    }
    idleIn = 3.5;
  }

  function rest(onCue) {
    if (free(knight)) knight.setPose('rest', { blendMs: 120, onCue });
    else onCue?.('exhale');
    if (free(fox) && !fox.moving) fox.setPose('sleepy');
    idleIn = 3.2;
  }

  function train(onImpact) {
    idleIn = 3.1;
    if (!free(knight)) { onImpact(); return; }
    return knight.setPose('strike', {
      blendMs: 64, onCue: name => {
        if (name !== 'impact') return;
        onImpact();
        if (weather && post) notify?.('impact', { at: post, severity: 5 });
        if (free(fox)) fox.setPose('alert');
      },
    }).whenDone();
  }

  // 受令的角色离开自动调度。moveTo 和此前一样保证在打断、销毁时也唤醒等待者。
  async function command({ unit, op, ...args } = {}) {
    const actor = units.get(unit);
    if (!actor || disposed) return;
    if (op === 'wander') {
      if (args.on) { directed.delete(unit); idleIn = 0.5; }
      else directed.add(unit);
      return;
    }
    if (!['moveTo', 'pose', 'face'].includes(op)) return;
    directed.add(unit);
    if (op === 'moveTo') {
      const arrived = await actor.moveTo(args.x ?? actor.position.x, args.z ?? actor.position.z, args);
      if (arrived && args.pose && !disposed) actor.setPose(args.pose, { hold: true });
    } else if (op === 'pose') {
      const track = actor.setPose(args.name, { hold: true });
      if (args.wait) await track.whenDone();
    }
    else actor.face(args.dir);
  }

  // 只在空闲远景里听雷。正在执行剧情、走位、聚焦或查看机器时错过这一声，不在归位后补演。
  function hearThunder() {
    if (heard === weather?.heard) return;
    heard = weather.heard;
    if (focus || glance) return;
    if (free(knight) && !knight.moving) knight.setPose('rain');
    if (free(fox) && !fox.moving) fox.setPose('ears');
    idleIn = 3.25;
  }

  function idle() {
    idleIn = 3.5 + rng() * 3;
    if (glance) return;
    if (!focus && free(knight) && !knight.moving) {
      if (fox) knight.face(fox.position.x - knight.position.x);
      knight.setPose('listen');
    }
    if (!free(fox) || fox.moving) return;
    if (fire) {
      if (focus && focus !== 'camp') return;
      fox.face(1);
      const nap = rng() < (room.campfire.spent ? 0.15 : 0.55);
      fox.setPose(nap ? 'sleepy' : 'lookback', { hold: nap });
    } else if (!focus) {
      const x = -18 + rng() * 36, z = -15 + rng() * 12;
      if (Math.hypot(knight.position.x - x, knight.position.z - z) < 7) return;
      fox.moveTo(x, z).then(arrived => {
        if (arrived && !disposed && free(fox) && !focus) fox.setPose(rng() < 0.5 ? 'curious' : 'lookback');
      });
    }
  }

  return {
    command, frame, rest, train, rejoin,
    get busy() { for (const actor of units.values()) if (actor.moving) return true; return false; },
    tick(dt, camera, key, hover) {
      if (!focus && glance !== hover) {
        glance = hover;
        if (hover) look(hover);
      }
      hearThunder();
      idleIn -= dt;
      if (idleIn <= 0) idle();
      for (const actor of units.values()) actor.tick(dt, camera, key);
    },
    refreshArt() { for (const actor of units.values()) actor.refreshArt(); },
    cancel() {
      for (const actor of units.values()) { actor.motion.clear(); actor.stop(); }
    },
    dispose() {
      disposed = true;
      for (const actor of units.values()) actor.dispose();
      units.clear();
    },
  };
}
