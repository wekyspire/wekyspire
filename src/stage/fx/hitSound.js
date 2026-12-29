// 只在真正命中拍用结算结果选一次落点声。穿盾、破防和躲闪互斥，多段的限流交给混音器。
export function hitSound(play, x, payload, fx, allyRush) {
  if (!play) return;
  const { guardBreak, dodged, shieldAbsorbed = 0, defenseBlocked = 0, dealt = 0 } = payload;
  const pan = Math.max(-0.5, Math.min(0.5, x / 56));
  if (dodged) return play('air', { pan, rate: 1.23, volume: 0.64 });
  if (guardBreak) return play('break', { pan, rate: 0.96, volume: 1.16 });
  if (dealt <= 0) {
    if (shieldAbsorbed || defenseBlocked) play('steel', { pan, rate: 0.93 });
    return;
  }
  if (!fx && !allyRush && payload.type === 'minor') return;
  const heavy = fx?.tier === 'heavy' || fx?.heavy || dealt >= 18;
  const rapid = fx?.tier === 'rapid' || fx?.rapid;
  const loudness = heavy ? 1.2 : rapid ? 0.72 : 0.91;
  const rate = heavy ? 0.8 : rapid ? 1.23 : 1.07 - Math.min(0.16, 0.008 * dealt);
  const kind = fx?.kind;
  if (kind === 'fireburst' || kind === 'ignition' || kind === 'nova' || kind === 'flameslash') {
    play('flare', { pan, volume: loudness, rate: kind === 'ignition' ? 1.36 : rate });
  } else if (kind === 'slash') {
    play('steel', { pan, volume: loudness * 1.12, rate: rate * 1.14 });
  } else {
    play('punch', { pan, volume: loudness, rate: allyRush ? 1.35 : rate });
  }
}
