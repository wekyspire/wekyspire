// 特效预览台的动作时间轴。拖动只采样姿势和笔触，播放时才派发粒子、镜头震动和房间响应。
// 与战斗共用演员、网格、首领剧本及其收尾。预览时间只控制所选角色，不改全局 GSAP 倍速。
import { ScriptContext } from '../stage/fx/script.js';
import { startPose } from '../stage/animator/PoseMixer.js';
import { wolfSpring, wolfSnap, wolfFinish, wolfRetreat } from '../stage/animator/houndPoses.js';
import { ROOM_POSES } from '../stage/animator/roomPoses.js';
import { HIT_POSES } from '../stage/animator/hitPoses.js';
import { DRAW, PUNCH, THROW, GUARD } from '../stage/animator/castPoses.js';
import { STRIKES, RAKE, RIP } from '../stage/animator/strikePoses.js';
import { PYRO, KARDAS, MEFM, PANGOLIN, SOURCE } from '../stage/animator/bossPoses.js';
import { THRUST, SHOULDER, KNIFE, MARCH } from '../stage/animator/palaceSteps.js';
import { palaceEdge } from '../stage/fx/scripts/enemies/palaceMelee.js';
import { PALACE_ARRIVALS, palaceAction, STILL, CHIME, DECREE, OATH, PRAYER, POUR, VERDICT, WARD, PASS, ANSWER, ALONE } from '../stage/animator/palacePoses.js';
import { palaceActCues } from '../stage/fx/scripts/enemies/palaceActs.js';
import { startArrival } from '../stage/fx/scripts/bosses/arrival.js';

const clips = {
  骑士: {
    draw: [DRAW], punch: [PUNCH], throw: [THROW], guard: [GUARD],
    hurt: [HIT_POSES.knight], brace: [HIT_POSES.brace], dodge: [HIT_POSES.dodge],
  },
  营地: {
    listen: [ROOM_POSES.listen], warm: [ROOM_POSES.warm], rest: [ROOM_POSES.rest],
    measure: [ROOM_POSES.ready], train: [ROOM_POSES.strike], rain: [ROOM_POSES.rain],
  },
  敌方受力: {
    gel: [HIT_POSES.gel, 'slime'], shell: [HIT_POSES.shell, 'hedgehog'],
    root: [HIT_POSES.root, 'thornWeed'], flight: [HIT_POSES.flight, 'staticPuff'],
    beast: [HIT_POSES.beast, 'snowwolf'], stagger: [HIT_POSES.stagger, 'youngRakshasa'],
    tick: [HIT_POSES.tick, 'mossBallA'],
  },
  近战: {
    thrust: [THRUST, 'knightCommander'], ambush: [KNIFE, 'corpAssassin'], shoulder: [SHOULDER, 'corpGuard'],
    sweep: [STRIKES.moth, 'motherNymph'],
    ram: [STRIKES.shell, 'hedgehog'], dive: [STRIKES.flight, 'buzzbugA'],
    pounce: [wolfSpring, 'snowwolf'], snap: [wolfSnap, 'snowwolf'],
    finish: [wolfFinish, 'snowwolf'], retreat: [wolfRetreat, 'snowwolf'],
    rake: [RAKE, 'youngRakshasa'], rip: [RIP, 'youngRakshasa'],
  },
  南孚宫: {
    armour: [HIT_POSES.guard, 'palaceGuard'], mantle: [HIT_POSES.robe, 'candleWarden'],
    cloak: [HIT_POSES.rogue, 'spy'], moth: [HIT_POSES.moth, 'nymph'], boiler: [HIT_POSES.engine, 'burnBot'],
    powder: [palaceAction('nymph', 'moth'), 'nymph'],
    bolt: [palaceAction('wireGuard', 'guard', false, 'forkedBolt'), 'wireGuard', 'forkedBolt'],
    grounded: [palaceAction('wireGuard', 'guard', false, 'grounded'), 'wireGuard', 'grounded'],
    receipt: [palaceAction('lampClerk', 'robe', false, 'receipt'), 'lampClerk', 'receipt'],
    horn: [palaceAction('lateBugler', 'robe'), 'lateBugler', 'rollCall'],
    abacus: [palaceAction('lampClerk', 'robe'), 'lampClerk', 'abacus'],
  },
  宫中仪典: {
    decree: [DECREE, 'knightCommander', 'order'], march: [MARCH, 'courtSquire'], oath: [OATH, 'courtSquire'],
    toll: [CHIME, 'candleWarden', 'toll'], muted: [STILL, 'candleWarden', 'muted'],
    prayer: [PRAYER, 'bishopMarchand', 'prayer'], pour: [POUR, 'bishopMarchand', 'pour'],
    yes: [VERDICT, 'oracleYes', 'yes'], no: [VERDICT, 'oracleNo', 'no'], ward: [WARD, 'oracleNo', 'twinWard'],
    pass: [PASS, 'oracleNo'], answer: [ANSWER, 'oracleYes'], alone: [ALONE, 'oracleYes'],
  },
  首领登场: {
    ...Object.fromEntries(Object.entries(PALACE_ARRIVALS).map(([id, clip]) => [id, [clip, id]])),
    kardas: [KARDAS, 'kardas'], pyro: [PYRO, 'pyro'], mefm1: [MEFM, 'mefm1'],
    pangolinKing: [PANGOLIN, 'pangolinKing'], corruptSource: [SOURCE, 'corruptSource'],
  },
};
const names = {
  draw: '抽刀', ready: '蓄力', contact: '命中', lock: '合拢', cut: '出刃', release: '离手', clear: '让开',
  spring: '起跳', paw: '着爪', land: '落地', exhale: '收臂',
  cast: '出手', impact: '落点', echo: '余电', embers: '余烬', boot: '上电', scales: '鳞甲', sap: '树液',
};
const el = id => document.getElementById('motion-' + id);

export function installMotionPreview({ player, enemy, selectEnemy, actors, prepare, share, camera, orbit, ...deps }) {
  const selector = el('clip'), slider = el('head'), readout = el('time'), play = el('play');
  const speed = el('speed'), marks = el('marks');
  const items = new Map();
  for (const [title, list] of Object.entries(clips)) {
    const group = document.createElement('optgroup');
    group.label = title;
    for (const [id, [clip, defId, fx]] of Object.entries(list)) {
      const attack = title === '近战';
      items.set(id, { clip, defId, fx, arrival: list === clips.首领登场, attack });
      group.append(new Option(clip.name, id));
    }
    selector.append(group);
  }

  let owner = null, actor = null, track = null, playing = false;
  const entry = () => items.get(selector.value);
  function display(ms) {
    const time = Math.round(ms);
    slider.value = String(time);
    readout.value = time + '/' + entry().clip.duration + 'ms';
  }
  function pause() { playing = false; play.textContent = '播放'; }
  function stop() {
    pause();
    owner?.kill();
    owner = actor = track = null;
    display(0);
  }
  function arm() {
    if (track) return;
    const { clip, defId, fx, arrival, attack } = entry();
    prepare();
    if (defId) selectEnemy(defId);
    actor = defId ? enemy() : player;
    owner = new ScriptContext();
    // 逐帧检查落脚与收爪时让开血条。复位时恢复进入预览前的显隐。
    for (const v of actors) {
      if (v === actor) continue;
      const visible = v.visible;
      v.visible = false;
      owner.onKill(() => { v.visible = visible; });
    }
    if (actor._hpBar.visible) {
      actor.hideStatus();
      owner.onKill(() => actor.showStatus());
    }
    // 把焦点移到面板右侧的有效画幅中心。沿相机右轴平移，拖动视角与滚轮仍可用。
    const homeTarget = orbit.target.clone(), distance = orbit.dist;
    const h = actor._standeeHeight * actor._baseScale;
    const panel = document.getElementById('fx-side').offsetWidth;
    const aspect = Math.max(0.44, (window.innerWidth - panel) / window.innerHeight);
    const height = h * Math.max(2.12, (arrival ? 3.22 : 2.21) / aspect);
    orbit.dist = height / (2 * Math.tan(camera.fov * Math.PI / 360));
    const side = height * panel * 0.5 / window.innerHeight;
    orbit.target.copy(actor.position);
    orbit.target.y += h * 0.51;
    orbit.target.x -= side * Math.cos(orbit.az);
    orbit.target.z += side * Math.sin(orbit.az);
    owner.onKill(() => { orbit.target.copy(homeTarget); orbit.dist = distance; });
    if (arrival) {
      const fov = camera.fov;
      const set = value => { camera.fov = fov + value; camera.updateProjectionMatrix(); };
      track = startArrival(owner, actor, {
        ...deps, camera: { setFovOffset: (_, value) => set(value), clearFovOffset: () => set(0) },
      });
    } else {
      const home = actor.position.clone();
      const stride = player.position.clone().sub(home);
      stride.y = 0;
      stride.setLength(8);
      const paint = [THRUST, KNIFE, SHOULDER].includes(clip) ? palaceEdge(owner, actor, clip) : fx && palaceActCues({
        ctx: owner, unit: actor, kinds: ['attack'], args: { fx, hits: fx === 'forkedBolt' ? 4 : 2 },
      }, fx === 'forkedBolt' ? 0x8de8ff : 0xf0b761, clip).paint;
      const reaction = Object.values(HIT_POSES).includes(clip);
      const moves = attack || clip === MARCH;
      if (clip === MARCH) stride.set(5.4, 0, -11.7);
      if (moves) owner.onKill(() => actor.position.copy(home));
      track = startPose(owner, actor, clip, {
        lane: 'preview', direction: attack || (!defId && reaction) ? -1 : 1,
        onFrame: moves ? (ms, pose) => {
          actor.position.copy(home).addScaledVector(stride, pose.travel);
          if (paint) paint(ms);
        } : paint,
      });
    }
  }
  function scrub(ms) {
    pause();
    arm();
    track.seek(ms);
    display(track.ms);
  }
  function load() {
    stop();
    const { clip } = entry();
    slider.max = String(clip.duration);
    marks.replaceChildren();
    for (const [name, at] of clip.cues) {
      const b = document.createElement('button');
      b.textContent = (names[name] ?? name) + ' ' + at;
      b.onclick = () => scrub(at);
      marks.append(b);
    }
  }
  // 时间轴按毫秒存，步进对齐 60 Hz 采样点。每次从帧号反算，避免累积取整误差。
  function step(dir) {
    // 标记不一定恰落在帧上。从 356ms 向前看是 350ms，向后看是 367ms。
    const boundary = (slider.valueAsNumber + 0.5 * dir) * 60 / 1000;
    const frame = dir < 0 ? Math.floor(boundary) : Math.ceil(boundary);
    scrub(Math.round(frame * 1000 / 60));
  }
  el('prev').onclick = () => step(-1);
  el('next').onclick = () => step(1);
  el('copy').onclick = () => {
    scrub(slider.valueAsNumber);
    const url = new URL(location.pathname, location.href);
    url.searchParams.set('motion', selector.value);
    url.searchParams.set('ms', slider.value);
    share(url.href);
  };
  slider.oninput = () => scrub(slider.valueAsNumber);
  selector.onchange = () => { load(); scrub(0); };
  el('stop').onclick = stop;
  play.onclick = () => {
    if (playing) return pause();
    arm();
    if (track.ms >= entry().clip.duration) track.seek(0);
    playing = true;
    play.textContent = '暂停';
  };
  const params = new URLSearchParams(location.search);
  const id = params.get('motion');
  if (items.has(id)) selector.value = id;
  load();
  if (items.has(id)) scrub(Number(params.get('ms')) || 0);
  return {
    stop,
    tick(dt) {
      if (!playing) return;
      track.advance(track.ms + dt * 1000 * Number(speed.value));
      display(track.ms);
      if (track.ms >= track.clip.duration) pause();
    },
    delta(unit, dt) { return unit === actor ? playing ? dt * Number(speed.value) : 0 : dt; },
  };
}
