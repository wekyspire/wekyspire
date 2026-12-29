// 开发服专用。只在此测试页导入像素夹具，不把测试代码放进游戏包。
import assert from 'node:assert/strict';
import { launch } from './browserHarness.mjs';

const h = await launch({ viewport: { width: 960, height: 540 } });
try {
  await h.page.route('**/__pixels', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><link rel="icon" href="data:,">',
  }));
  await h.goto('__pixels', { waitApp: false });
  const result = await h.eval(async () => (await import('/tools/bloomPixels.js')).checkBloomPixels());
  assert.deepEqual(result, { pixels: 8192, errors: [], different: 0, wrong: 0 });
  console.log('通过辉光遮挡与透明混合，复用和独立目标 8192 个像素逐通道相符');

  const { near, far, changed, remaining, errors } = await h.eval(async () =>
    (await import('/tools/deferredPixels.js')).checkDeferredPixels());
  assert.deepEqual(errors, []);
  assert(near[0] > 1 && near[1] === 0 && near[2] === 0, '近墙应被红灯照亮');
  assert(far[0] === 0 && far[1] === 0 && far[2] > 0.8, '远墙应被蓝灯照亮');
  assert.deepEqual([changed, remaining], [0, 0]);
  console.log('通过延迟光照的深度、分块、反转灯表和全部关灯');

  for (const page of ['roomGallery', 'restGallery', 'fxGallery', 'modGallery', 'cloudGallery', 'propGallery', 'uiGallery']) {
    await h.goto(page + '.html', { waitApp: false });
    await h.waitFor(() => window.__ready === true || !!window.__uiStage);
    await h.waitIdleFrames(8);
    if (page === 'roomGallery') {
      await h.page.fill('#seed-input', '2712');
      await h.page.click('#rebuild');
      await h.page.selectOption('#floor-select', '7');
      await h.page.check('#ally-toggle');
      await h.page.check('#guide-toggle');
      await h.waitFor(() => window.__ready && window.__roomRef().recipe.allyCount === 1);
      await h.waitIdleFrames(6);
      assert(await h.eval(() => {
        const r = window.__roomRef().recipe;
        return window.__gallery.renderer.shadowMap.enabled && !!window.__roomRef().moonlight.shadow.map
          && r.towerFloor === 7 && r.towerSeed === 2712 && r.layout.trails.length === 3
          && document.querySelectorAll('#room-guide .item').length >= 4;
      }));
      // 直接核对 WebGPU 的属性更新。DynamicDrawUsage 在此版 Three 中会每帧重传。
      await h.eval(() => {
        const backend = window.__gallery.renderer.backend, prev = backend.updateAttribute;
        const position = window.__roomRef().marks.mesh.geometry.attributes.position;
        window.writes = [];
        backend.updateAttribute = function (attribute) {
          if (attribute === position) window.writes.push(position.updateRanges.map(r => ({ ...r })));
          return prev.call(this, attribute);
        };
        window.restoreAttribute = () => { backend.updateAttribute = prev; };
      });
      try {
        await h.waitIdleFrames(10);
        assert.equal(await h.eval(() => window.writes.length), 0, '待机不上传地面');
        await h.eval(() => {
          const { impact } = window.__roomRef().interior.interactions;
          for (let i = 0; i < 22; i++) impact.respond(null, { at: { x: i - 8, z: -17 } });
        });
        await h.waitIdleFrames(6);
        await h.page.click('#impact');
        await h.waitIdleFrames(6);
        const writes = await h.eval(() => window.writes);
        assert.deepEqual(writes.map(w => w.length), [1, 1]);
        assert(writes[0][0].start > 0 && writes[0][0].count === 8 * writes[1][0].count);
      } finally {
        await h.eval(() => window.restoreAttribute());
      }
      await h.page.locator('#room-canvas').dispatchEvent('wheel', { deltaY: 100 });
      assert(await h.eval(() => document.getElementById('room-guide').hidden && !new URL(location.href).searchParams.has('guide')));
      await h.page.click('#camera-reset');
      await h.page.selectOption('#floor-select', '6');
      await h.waitFor(() => window.__ready && window.__roomRef().recipe.towerFloor === 6);
      const ordinary = await h.eval(() => window.__roomRef().recipe);
      assert.equal(ordinary.encounter.length, 2);
      await h.page.selectOption('#challenge-select', 'elite');
      await h.waitFor(() => window.__ready && window.__roomRef().recipe.encounter.length === 1);
      const elite = await h.eval(() => window.__roomRef().recipe);
      assert.equal(elite.fortress.structure, ordinary.fortress.structure);
      assert.equal(elite.layout.trails[0].kind, 'cracks');
      assert.equal(new URL(h.page.url()).searchParams.get('challenge'), 'elite');
      await h.page.click('#next-seed');
      await h.waitFor(() => window.__ready && window.__roomRef().recipe.towerSeed === 2713);
      assert.equal(await h.eval(() => window.__roomRef().recipe.towerFloor), 6);
      await h.page.selectOption('#floor-select', '17');
      await h.page.selectOption('#enemy-select', 'pangolinKing');
      await h.waitFor(() => window.__ready && !!window.__roomRef().recipe.fortress.guardian);
      await h.page.click('#gate');
      await h.page.click('#gate');
      await h.waitFor(() => {
        const r = window.__roomRef();
        return r.group.getObjectByName('fortress:gate').position.y < r.interior.group.position.y - 8;
      });
      await h.page.selectOption('#recipe-select', 'palace');
      await h.waitFor(() => window.__ready && window.__roomRef().recipe.palace?.towerFloor === 19);
      await h.page.selectOption('#floor-select', '35');
      await h.page.selectOption('#enemy-select', 'oracleYes');
      await h.waitFor(() => window.__ready && window.__roomRef().recipe.palace?.structure === 'verdict');
      assert.deepEqual(await h.eval(() => window.__roomRef().recipe.encounter.map(e => e.defId)), ['oracleYes', 'oracleNo']);
      await h.page.click('#gate');
      await h.page.click('#gate');
      await h.waitFor(() => window.__roomRef().interior.works.state.pair === 1);
      await h.page.selectOption('#recipe-select', 'ruins');
      await h.waitFor(() => window.__ready && !window.__roomRef().marks);
      assert.equal(await h.eval(() => window.__scene.children.length), 1, '切房后只保留一间');
    }
    if (page === 'fxGallery') {
      // 拖帧不能派发一次性事件。切回骑士时，要先归还首领的挂件、灯与镜头。
      await h.page.selectOption('#motion-clip', 'kardas');
      await h.waitFor(() => window.__fxGallery.enemyViews[0]._artFor === 'kardas');
      const slider = h.page.locator('#motion-head');
      await h.page.locator('#motion-marks button').first().click();
      assert.equal(await slider.inputValue(), '356');
      assert(await h.eval(() => {
        const { playerView, enemyViews } = window.__fxGallery;
        return !playerView.visible && !enemyViews[0]._hpBar.visible;
      }));
      await h.page.click('#motion-prev');
      assert.equal(await slider.inputValue(), '350');
      await h.page.locator('#motion-marks button').first().click();
      await h.page.click('#motion-next');
      assert.equal(await slider.inputValue(), '367');
      await h.page.click('#motion-prev');
      assert.equal(await slider.inputValue(), '350');
      // 仅在测试页截取链接，不碰系统剪贴板。
      await h.eval(() => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true, value: { writeText(url) { window.copied = url; } },
        });
      });
      await h.page.click('#motion-copy');
      assert.equal(new URL(await h.eval(() => window.copied)).search, '?motion=kardas&ms=350');
      await slider.evaluate(el => { el.value = '93'; el.dispatchEvent(new Event('input')); });
      assert.equal(await h.eval(() => window.__fxGallery.enemyViews[0].motion._lanes.get('entrance').ms), 93);
      for (const [clip, id] of [['candleWarden', 'candleWarden'], ['bolt', 'wireGuard']]) {
        await h.page.selectOption('#motion-clip', clip);
        await h.page.locator('#motion-marks button').first().click();
        await h.waitFor(() => window.__fxGallery.enemyViews[0]._sockets.size >= 4);
        assert.equal(await h.eval(() => window.__fxGallery.enemyViews[0]._defId), id);
      }
      await h.page.selectOption('#motion-clip', 'draw');
      await h.page.click('#motion-marks button');
      assert(await h.eval(() => {
        const g = window.__fxGallery, boss = g.enemyViews[0];
        return g.playerView.motion.active && !boss.motion.active && !boss._sockets.size &&
          g.stageStub.cast.get('light:fx1').intensity === 0 && g.camera.fov === 24;
      }));
      // 连续换到跨线扑咬和营地动作，检查拖帧后旧演员的位置与轨道一起复原。
      const enemyHome = await h.eval(() => window.__fxGallery.enemyViews[0].position.toArray());
      await h.page.selectOption('#motion-clip', 'pounce');
      await h.page.locator('#motion-marks button').nth(1).click();
      await h.waitFor(() => window.__fxGallery.enemyViews[0]._artFor === 'snowwolf');
      assert.equal(await slider.inputValue(), '376');
      assert.equal(await h.eval(() => window.__fxGallery.enemyViews[0].motion.track('preview').value.travel), 1);
      assert.notDeepEqual(await h.eval(() => window.__fxGallery.enemyViews[0].position.toArray()), enemyHome);
      for (const [clip, ms] of [['train', 242], ['rest', 410]]) {
        await h.page.selectOption('#motion-clip', clip);
        await h.page.click('#motion-marks button');
        assert.equal(await h.eval(() => window.__fxGallery.playerView.motion.track('preview').ms), ms);
        assert.deepEqual(await h.eval(() => window.__fxGallery.enemyViews[0].position.toArray()), enemyHome);
      }
      await h.page.click('#motion-stop');
      assert.equal(await slider.inputValue(), '0');
      assert(await h.eval(() => {
        const { playerView, enemyViews } = window.__fxGallery;
        return [playerView, ...enemyViews].every(v => v.visible && !v.motion.active && v._hpBar.visible);
      }));
    }
    assert.deepEqual(h.errors, []);
    assert.deepEqual(h.consoleErrors, []);
    console.log('通过', page);
  }
} catch (err) {
  console.error(h.page.url(), h.errors, h.consoleErrors.slice(-5));
  throw err;
} finally {
  await h.close();
}
