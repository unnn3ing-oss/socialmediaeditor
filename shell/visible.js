// 工具是否顯示在首頁卡與上方選單（純函式，不碰 DOM）。
//   ctx: { unlocked, hide, guestHide, authPending }
//   - 公司工具：已登入才可能顯示；公開工具：任何人都可能顯示
//   - hide（登入者的權限組沒勾的工具）：一律不顯示
//   - guestHide（全站「未登入時隱藏」）：只對未登入且已確認登入狀態者生效
export function toolShown(t, ctx = {}) {
  const { unlocked = false, hide, guestHide, authPending = false } = ctx;
  if (!(t.tier === 'public' || unlocked)) return false;
  if (Array.isArray(hide) && hide.includes(t.id)) return false;
  if (guestHide && guestHide.has(t.id) && !unlocked && !authPending) return false;
  return true;
}
