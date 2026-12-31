// 必須和 tools/ytdl/host/update_config.py 一致（測試會檢查）。
export const UPDATE_REPO = {
  owner: "unnn3ing-oss",
  repo: "socialmediaeditor",
  branch: "main",
  path: "tools/ytdl/host",
};

// 下載助手更新檔的來源（build-dist.js 產生的發布檔）。repo 之後改私人，不能再向 GitHub 取檔。
export const RELEASE_BASE = "https://toolbox-site.19jpz-3.workers.dev/release";
