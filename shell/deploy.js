// 部署設定：這份是 GitHub Pages 版的預設值（網站在 github.io，API 是另一個 Worker）。
// Cloudflare 單一 Worker 版由 build-dist.js 在 dist/ 產生同名檔覆蓋：api＝'/api'（同網域）、apiDev＝''（沒有測試後端）。
export const DEPLOY = {
  site: 'https://unnn3ing-oss.github.io/socialmediaeditor/',
  api: 'https://toolbox-api.19jpz-3.workers.dev',
  // 測試後端（wrangler.toml 的 [env.dev]）；空字串＝沒有，登出視窗不會出現「切到測試後端」
  apiDev: 'https://toolbox-api-dev.19jpz-3.workers.dev',
  // 安裝外掛用的發布檔（build-dist.js 產生，只有 Cloudflare 站有）
  release: 'https://toolbox-site.19jpz-3.workers.dev/release'
};
