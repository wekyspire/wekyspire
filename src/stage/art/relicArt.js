// 遗物立绘缓存（`src/assets/relics/<遗物名>.{png,webp,jpg}`）——
// key 就是**遗物显示名**（与 core 注册的 `name` 同字），不引 id：
// 素材由「遗物名」直接对应美术文件（`art_src/遗物/` 的生产管线也按名落盘），
// 中间不加 id 映射层；core 侧改名时素材文件同步改名即可（构建期查表，失配只会退化成无色块）。
//
// 遗物种类多，跨舞台只复用解码图。特写、候选卡和小图标分别按需上传，
// 贴图随各自的资源域离场。get 未命中会启动加载，可用 addOnLoad 补图。

import { ArtImageCache, indexArtUrls } from './imageCache.js';

// node（单测/冒烟）没有 import.meta.glob：document 守卫短路成空表，浏览器行为不变
//（vite 构建期仍会把 glob 调用变换为静态导入表——守卫只挡 node 的裸跑）。
const RELIC_ART_URLS = typeof document !== 'undefined'
  ? indexArtUrls(
      import.meta.glob('../../assets/relics/*.{png,jpg,jpeg,webp}', { eager: true, query: '?url', import: 'default' }),
    )
  : {};

class RelicArtCache extends ArtImageCache {
  get(key) {
    const url = RELIC_ART_URLS[key];
    return url ? this.getByUrl(url) : null;
  }
}

export const sharedRelicArtCache = new RelicArtCache();
