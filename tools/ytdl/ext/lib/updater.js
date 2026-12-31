import { RELEASE_BASE, UPDATE_REPO } from "./update-config.js";
import { gitBlobSha } from "./gitsha.js";
import { MAX_FILE_BYTES, isSafeRelativePath, mapTree } from "./update-rules.js";
import { toBase64 } from "./base64.js";

export { toBase64 };

export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const SHA_RE = /^[0-9a-f]{40}$/;

export class UpdateError extends Error {
  constructor(message, code = null) {
    super(message);
    this.name = "UpdateError";
    this.code = code;
  }
}

export function shouldCheck(checkedAt, now = Date.now(), intervalMs = CHECK_INTERVAL_MS) {
  return !Number.isFinite(checkedAt) || now - checkedAt >= intervalMs;
}

async function releaseJson(fetchFn, url) {
  let response;
  try {
    response = await fetchFn(url, { cache: "no-store" });
  } catch {
    throw new UpdateError("連不上更新伺服器，請確認網路連線");
  }
  if (response.status === 404) throw new UpdateError("尚未發佈：找不到更新清單");
  if (!response.ok) throw new UpdateError(`連不上更新伺服器（HTTP ${response.status}）`);
  try {
    return await response.json();
  } catch {
    throw new UpdateError("更新伺服器回傳的資料格式不正確");
  }
}

// 查最新發布裡下載助手的 *.py。
export async function checkLatest({ fetchFn = fetch, base = RELEASE_BASE } = {}) {
  const latest = await releaseJson(fetchFn, `${base}/latest.json`);
  if (!SHA_RE.test(latest?.id ?? "") || !Array.isArray(latest.host)) throw new UpdateError("更新伺服器回傳的資料格式不正確");
  let mapped;
  try {
    mapped = mapTree(latest.host.map((file) => ({ type: "blob", path: `${UPDATE_REPO.path}/${file.path}`, sha: file.sha, size: file.size })), UPDATE_REPO.path);
  } catch (error) {
    throw new UpdateError(error.message);
  }
  return { sha: latest.id, date: "", message: "", hostFiles: mapped.host };
}

// 從指定 commit 下載每個檔案，並用 git blob SHA 逐一驗證；全部相符才回傳。
export async function downloadAll(entries, { sha, base = RELEASE_BASE, fetchFn = fetch, onProgress = () => {} }) {
  if (!SHA_RE.test(sha ?? "")) throw new UpdateError("無效的版本代號，已取消更新");
  const results = [];
  for (const [index, entry] of entries.entries()) {
    if (!isSafeRelativePath(entry.path)) throw new UpdateError(`不安全的檔案路徑：${entry.path}`);
    if (!SHA_RE.test(entry.sha ?? "")) throw new UpdateError(`${entry.path} 的雜湊格式錯誤`);
    const url = `${base}/blob/${entry.sha}`;
    let bytes;
    try {
      const response = await fetchFn(url, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      throw new UpdateError(`下載 ${entry.path} 失敗：${error.message}`);
    }
    if (bytes.length > MAX_FILE_BYTES || (await gitBlobSha(bytes)) !== entry.sha) {
      throw new UpdateError(`${entry.path} 下載內容和清單不一致（可能剛好在部署中），請稍後再試`);
    }
    results.push({ path: entry.path, bytes });
    onProgress({ step: "download", done: index + 1, total: entries.length });
  }
  return results;
}
