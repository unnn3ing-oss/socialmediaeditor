// 輪詢節制：閒置停止、失敗退避、429 冷卻、連續失敗熔斷。純計算＋一個閒置偵測，不碰網路。
export const IDLE_MS = 30 * 60 * 1000;      // 這麼久沒有點擊、按鍵、滾動、觸控就停止自動更新，一操作就補抓
export const RATE_COOLDOWN_MS = 3 * 60 * 1000;   // 收到 429 後至少等這麼久
export const BREAKER = 5;                    // 連續失敗這麼多次就停止自動更新（按「重新整理」才再試）

// 連續失敗 n 次後的等待：30 秒起每次加倍，上限 10 分鐘，加 ±15% 隨機避免多分頁同秒重試
export function backoffMs(fails, base = 30000, max = 600000, rnd = Math.random) {
  if (!fails || fails < 1) return 0;
  return Math.min(max, base * 2 ** (fails - 1)) * (0.85 + rnd() * 0.3);
}
export const isRateLimited = (e) => !!e && (e.kind === 'rate_limit' || e.status === 429 || e.code === 'rate_limited');

export function createIdle({ ms = IDLE_MS, win = globalThis.window, now = Date.now, onWake = null } = {}) {
  let last = now(), idle = false;
  const touch = () => { last = now(); if (idle) { idle = false; if (onWake) onWake(); } };
  if (win && win.addEventListener) for (const t of ['pointerdown', 'keydown', 'wheel', 'touchstart']) win.addEventListener(t, touch, { passive: true, capture: true });
  return {
    isIdle() { if (!idle && now() - last >= ms) idle = true; return idle; },
    touch,
  };
}
