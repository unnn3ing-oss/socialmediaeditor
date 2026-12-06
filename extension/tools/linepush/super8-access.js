const button = document.getElementById('allow');
const status = document.getElementById('status');
button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    const allowed = await chrome.permissions.request({ origins: ['https://console.no8.io/*'] });
    status.textContent = allowed ? '已允許，請回到 LINE 推播重新按「填入 Super8」。' : '你可以在準備好時再允許。';
    button.disabled = allowed;
  } catch {
    status.textContent = 'Chrome 無法開啟網站權限設定，請重新嘗試。';
    button.disabled = false;
  }
});
