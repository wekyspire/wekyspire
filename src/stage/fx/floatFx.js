// CPU 粒子门面（飘字/贴图专用）。默认点粒子一律走 GPU 粒子池（fx/gpu/particlePool.js）；
// 本门面只许承接**同时**满足两条件的粒子：①（per-粒子独立纹理/文本，或行为特别复杂）
// 且 ② 总量十几个以内——都成立才走 CPU。
//   · 文本/贴图粒子（spawnText/spawnSprite：伤害数字、治疗读数、符咒碎片、贴图
//     光环）：烘焙纹理 Sprite 池，物理 = 初速度 + gravity + drag，透明度随寿命衰减
//     （fadeIn 三角），scalePop 出生弹跳，按 space 分流 world/ui 两套（UI 前景层
//     恒定屏幕尺寸、不被场景遮挡）——本门面的正当职责。
// 点粒子路由：一次性爆发（spawn）→ gpu/burstFx.js；持续发射器（spawnEmitter）
// → gpu/ambientMotes.js（本文件不提供点粒子）。

import * as THREE from 'three';
import { renderRichTextBlock } from '../richtext/texture.js';
import { UI_FONT } from '../richtext/uiFont.js';
import { GpuResourceScope } from '../gpuResources.js';

const SPRITE_DEFAULTS = Object.freeze({
  vx: 0,
  vy: 0,
  gravity: 0,       // g：加速度（世界单位/秒²）；y 向上，下坠为负
  drag: 0,          // 阻力系数（/秒）：v *= max(1 - drag, 0)^dt
  ttl: 0.9,
  fadeIn: false,    // true = 透明度先升后降（三角），false = 只降
  scalePop: 0,      // 出生弹跳：初始放大倍数增量，约 0.25s 内衰减回 1
  z: 70,
  space: 'world',   // 'world' = 3D 场景池（吃雾/深度）；'ui' = uiScene 前景池（读数文本）
  disposeTexture: false, // 文本纹理一次性使用，死亡即销毁
});

export function createFloatFx({ maxSprites = 64, pixelsPerWorld = 10 } = {}) {
  const ppw = pixelsPerWorld;
  const gpu = new GpuResourceScope('floatFx');

  // ---- Sprite 池（world / ui 两套，空间分流）----
  const buildSpriteGroup = (n) => {
    const group = new THREE.Group();
    group.renderOrder = 71;   // 贴图/文本粒子层
    group.userData.free = [];
    for (let i = 0; i < n; i++) {
      // fog:false——精灵是演出读数，不吃场景雾的压暗
      const mat = gpu.create(() => new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: false }), 'spriteMat');
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      group.add(sprite);
      group.userData.free.push(sprite);
    }
    return group;
  };
  const sprites = buildSpriteGroup(maxSprites);        // 世界池：3D 场景内
  let spriteFree = sprites.userData.free;
  const spritesUI = buildSpriteGroup(maxSprites);      // UI 池：挂 uiScene（读数文本）
  let spriteUIFree = spritesUI.userData.free;
  const stackTops = new Map(); // 每帧从最新的跳字往上叠，独立单位和盾/血互不干扰
  const spritePool = [];           // 活精灵 { sprite, space, vx, vy, gravity, drag, life, ttl, fadeIn, scalePop, w, h, disposeTexture }

  /**
   * 发射一个贴图粒子（textured particle）。
   * @param {object} options
   *   texture: THREE.Texture；width/height: 世界单位尺寸；
   *   space: 'world'（3D 场景池）| 'ui'（uiScene 前景池）；
   *   其余物理/表现参数见 SPRITE_DEFAULTS
   */
  function spawnSprite(x, y, { texture, width, height, ...rest }) {
    const o = { ...SPRITE_DEFAULTS, ...rest };
    const freeList = o.space === 'ui' ? spriteUIFree : spriteFree;
    const sprite = freeList.pop();
    if (!sprite) { o.disposeTexture && gpu.release(texture); return null; } // 池满静默丢弃
    sprite.material.map = texture;
    sprite.material.opacity = o.fadeIn ? 0 : 1;
    sprite.material.needsUpdate = true;
    sprite.visible = true;
    const rec = {
      sprite, space: o.space, x, y, stack: o.stack, rise: 0,
      vx: o.vx, vy: o.vy,
      gravity: o.gravity, drag: o.drag,
      life: 0, ttl: o.ttl,
      fadeIn: o.fadeIn, scalePop: o.scalePop,
      w: width, h: height,
      disposeTexture: o.disposeTexture, z: o.z,
    };
    writeSpriteTransform(rec, 0);
    spritePool.push(rec);
    return rec;
  }

  /**
   * 发射一个文本粒子（伤害/治疗数字等）：文本烘焙为一次性纹理。
   * @param {object} options  fontSize/color/fontWeight（烘焙样式，px）+ 物理参数
   */
  function spawnText(x, y, text, options = {}) {
    const { fontSize = 32, color = '#ffffff', fontWeight = 'normal', ...physics } = options;
    const baked = gpu.createWith(
      () => bakeText(text, { fontSize, color, fontWeight }),
      (b) => b.texture,
      'text',
    );
    const rec = spawnSprite(x, y, {
      texture: baked.texture,
      width: baked.width / ppw,
      height: baked.height / ppw,
      disposeTexture: true,
      ...physics,
    });
    return rec;
  }

  function update(dt) {
    stackTops.clear();
    for (let k = spritePool.length - 1; k >= 0; k--) {
      const p = spritePool[k];
      p.life += dt;
      if (p.life >= p.ttl) {
        p.sprite.visible = false;
        if (p.disposeTexture) gpu.release(p.sprite.material.map);
        p.sprite.material.map = null;
        (p.space === 'ui' ? spriteUIFree : spriteFree).push(p.sprite);
        spritePool.splice(k, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      if (p.drag > 0) {
        const f = Math.pow(Math.max(1 - p.drag, 0.0001), dt);
        p.vx *= f;
        p.vy *= f;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const t = p.life / p.ttl;
      p.sprite.material.opacity = p.fadeIn ? Math.min(t, 1 - t) * 2 : 1 - t;
      writeSpriteTransform(p, dt);
    }
  }

  function writeSpriteTransform(p, dt) {
    const s = p.scalePop > 0 ? 1 + p.scalePop * Math.max(0, 1 - p.life / 0.25) : 1;
    if (p.stack && dt > 0) {
      // 只给仍有交叠的旧字一个短暂的向上冲量。较新的字退场也不让它再弹回来。
      const half = p.h * s * 0.391;
      const top = stackTops.get(p.stack);
      if (top != null) {
        const overlap = top + half - p.y - p.rise;
        if (overlap > 0) p.rise += overlap * (1 - Math.exp(-41 * dt));
      }
      stackTops.set(p.stack, p.y + p.rise + half);
    }
    p.sprite.position.set(p.x, p.y + p.rise, p.z);
    p.sprite.scale.set(p.w * s, p.h * s, 1);
  }

  /** 舞台拆除：在场文本纹理、全部 SpriteMaterial、两组容器一并回收。 */
  function dispose() {
    spritePool.length = 0;
    stackTops.clear();
    gpu.dispose();
    sprites.removeFromParent();
    spritesUI.removeFromParent();
  }

  return {
    spawnSprite, spawnText, update, dispose,
    sprites, spritesUI,
  };
}

// 文本烘焙：RichTextEngine
function bakeText(text, { fontSize, color, fontWeight }) {
  return renderRichTextBlock(text, {
    textStroke: { width: Math.max(2.2, fontSize * 0.076), color: 'rgba(13,10,19,0.88)' },
    style: { fontSize, color, fontWeight, lineHeight: Math.ceil(fontSize * 1.3), fontFamily: UI_FONT }, // 行高随字号，防大字号裁剪
    scale: 2,
  });
}
