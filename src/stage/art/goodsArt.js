// 货架只需要解码好的图来烘商品和价签。遗物名优先，药水和卡包回退到物品表。
import { sharedPropArtCache } from './propArt.js';
import { sharedRelicArtCache } from './relicArt.js';

export function goodsArtImage(key) {
  return sharedRelicArtCache.get(key) ?? sharedPropArtCache.get(key);
}
