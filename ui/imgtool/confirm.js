// 「全部清除」前的確認：轉接全站共用確認框 ui/confirm.js（紅色確定鈕、預設焦點在「先不要」、Esc／點背景取消）。
//   原本各頁自帶的 #confirmOverlay 已移除；呼叫端寫法不變：askConfirm({ title, message, okText }) → Promise<boolean>
import { askConfirm as askShared } from '../confirm.js';

export function askConfirm({
  title = '確定要全部清除？',
  message = '這會清空目前畫面上的所有設定，且無法復原。',
  okText = '全部清除',
} = {}) {
  return askShared({ title, message, okText, cancelText: '先不要', danger: true });
}

export function isImageFile(file) {
  if (!file) return false;
  if (file.type && file.type.startsWith('image/')) return true;
  return /\.(jpe?g|png|gif|webp|bmp|avif|heic|heif|svg)$/i.test(file.name || '');
}
