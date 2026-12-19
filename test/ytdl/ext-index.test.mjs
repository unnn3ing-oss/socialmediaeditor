import test from "node:test";
import assert from "node:assert/strict";

// 在還沒有 chrome 的 Node 底下 import：模組最上層不能碰 chrome.*。
assert.equal(typeof globalThis.chrome, "undefined");
const mod = await import("../../tools/ytdl/ext/index.js");

const isOpName = (name) => name !== "init" && !name.startsWith("_");
const ops = () => Object.entries(mod).filter(([name, fn]) => typeof fn === "function" && isOpName(name));
const EXPECTED = [
  "get_status", "start", "set_output_dir", "doctor", "diagnostics", "update_engine", "update_info", "update_apply",
  "queue_get", "queue_add", "queue_remove", "queue_retry", "queue_clear", "queue_start", "queue_stop",
  "queue_copy_text", "queue_download_cover", "settings_set", "current_tab",
  "company_list", "company_download", "company_file_info", "company_file_read", "nas_list", "nas_archive", "nas_info", "ig_prepare", "company_cleanup", "company_cover",
].sort();

test("op 在 init 之前被呼叫：回 {ok:false} 而不是拋例外", async () => {
  for (const [name, fn] of ops()) {
    const reply = await fn({});
    assert.equal(reply.ok, false, name);
    assert.equal(typeof reply.error, "string", name);
  }
});

// ---- 假 chrome ----
function fakeChrome({ queue = null } = {}) {
  const store = queue ? { "ytdl-queue": queue } : {};
  const touched = [];
  const nativePorts = [];
  const executed = [];
  const chromeStub = {
    runtime: {
      id: "ext-id",
      lastError: undefined,
      onStartup: { addListener() {} },
      connectNative(name) {
        const listeners = { message: [], disconnect: [] };
        const sent = [];
        const p = {
          name, sent, listeners,
          onMessage: { addListener: (f) => listeners.message.push(f) },
          onDisconnect: { addListener: (f) => listeners.disconnect.push(f) },
          postMessage: (m) => sent.push(m),
          disconnect: () => {},
        };
        nativePorts.push(p);
        return p;
      },
    },
    storage: { local: { get: async (k) => ({ [k]: store[k] }), set: async (o) => { Object.assign(store, o); } } },
    alarms: { get: async () => null, create: async (name) => { touched.push(["alarm", name]); }, onAlarm: { addListener() {} } },
    downloads: {},
    tabs: { query: async () => [{ id: 7 }] },
    scripting: { executeScript: async (opts) => { executed.push(opts); return opts.func ? [{ result: false }] : []; } },
    action: new Proxy({}, { get: (_, k) => () => { touched.push(["action", k]); } }),
  };
  return { chromeStub, store, touched, nativePorts, executed };
}

function fakeCtx() {
  const pushed = [];
  const subscribers = [];
  return { pushed, subscribers, ctx: { id: "ytdl", push: (d) => pushed.push(d), onSubscribe: (fn) => subscribers.push(fn) } };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("init 之後 op 名單齊全，init 不是 op", async () => {
  const env = fakeChrome();
  globalThis.chrome = env.chromeStub;
  try {
    mod.init(fakeCtx().ctx);
    await settle();
    assert.deepEqual(ops().map(([n]) => n).sort(), EXPECTED);
    assert.ok(!ops().some(([n]) => n === "init"));
    const status = await mod.get_status();
    assert.deepEqual(status, { ok: true, data: { state: "stopped", ready: null, detail: null } });
  } finally { delete globalThis.chrome; }
});

test("未連線時 queue_add（壞網址）／start／doctor 等回 {ok:false}，不拋例外", async () => {
  const env = fakeChrome();
  globalThis.chrome = env.chromeStub;
  try {
    mod.init(fakeCtx().ctx);
    for (const [name, payload] of [
      ["queue_add", { url: "not a url" }], ["queue_start", {}], ["queue_copy_text", { uid: "x" }],
      ["queue_download_cover", { uid: "x" }], ["set_output_dir", { path: "/tmp" }], ["doctor", {}], ["diagnostics", {}],
      ["update_engine", {}], ["update_apply", {}],
    ]) {
      const reply = await mod[name](payload);
      assert.equal(reply.ok, false, name);
      assert.equal(typeof reply.error, "string", name);
    }
    // 合法網址離線時可先排進清單（開始下載時才檢查下載助手），這是舊版就有的行為
    assert.equal((await mod.queue_add({ url: "https://youtu.be/abcdefghijk" })).ok, true);
    assert.equal((await mod.queue_get()).ok, true);
  } finally { delete globalThis.chrome; }
});

test("onSubscribe 會先送 status 快照與 queue_state", async () => {
  const env = fakeChrome();
  globalThis.chrome = env.chromeStub;
  try {
    const c = fakeCtx();
    mod.init(c.ctx);
    assert.equal(c.subscribers.length, 1);
    const sent = [];
    c.subscribers[0]((d) => sent.push(d));
    await settle();
    assert.equal(sent[0].type, "status");
    assert.equal(sent[0].state, "stopped");
    assert.equal(sent[1].type, "queue_state");
    assert.ok(sent[1].state && typeof sent[1].state === "object");
  } finally { delete globalThis.chrome; }
});

test("init 會對開著的工具箱分頁補注入核心 bridge，並用 ytdl- 前綴的鬧鐘；不動圖示 badge", async () => {
  const env = fakeChrome();
  globalThis.chrome = env.chromeStub;
  try {
    mod.init(fakeCtx().ctx);
    await settle();
    assert.ok(env.executed.some((o) => o.target.tabId === 7 && o.target.allFrames === true && o.files?.[0] === "core/bridge.js"));
    assert.deepEqual(env.touched.filter(([k]) => k === "alarm"), [["alarm", "ytdl-check-update"]]);
    assert.deepEqual(env.touched.filter(([k]) => k === "action"), []);
  } finally { delete globalThis.chrome; }
});

test("start 連 com.tbx.ytdl；連上後推播 status；斷線分類", async () => {
  const env = fakeChrome();
  globalThis.chrome = env.chromeStub;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 500, headers: { get: () => null } }); // 連線後的背景檢查不要真的上網
  try {
    const c = fakeCtx();
    mod.init(c.ctx);
    assert.deepEqual(await mod.start(), { ok: true, data: {} });
    assert.equal(env.nativePorts[0].name, "com.tbx.ytdl");
    env.nativePorts[0].listeners.message[0]({ type: "ready", hostVersion: "1.0.0", outputDir: "/d" });
    await settle();
    assert.ok(c.pushed.some((m) => m.type === "status" && m.state === "running"));
    assert.equal((await mod.get_status()).data.state, "running");
    env.chromeStub.runtime.lastError = { message: "Specified native messaging host not found." };
    env.nativePorts[0].listeners.disconnect[0]();
    assert.equal((await mod.get_status()).data.state, "not_installed");
  } finally { globalThis.fetch = realFetch; delete globalThis.chrome; }
});

test("update_info 只比對 tools/ytdl/host/ 這層的 *.py", async () => {
  const env = fakeChrome();
  globalThis.chrome = env.chromeStub;
  const realFetch = globalThis.fetch;
  const COMMIT = "c".repeat(40);
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    const json = (body) => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body });
    if (String(url).endsWith("/commits/main")) return json({ sha: COMMIT, commit: { message: "m\nbody", committer: { date: "2026-11-15T00:00:00Z" } } });
    if (String(url).includes("/contents/tools/ytdl/host")) {
      return json([
        { path: "tools/ytdl/host/host.py", type: "file", sha: "a".repeat(40), size: 10 },
        { path: "tools/ytdl/host/version.py", type: "file", sha: "b".repeat(40), size: 10 },
        { path: "tools/ytdl/host/README.md", type: "file", sha: "d".repeat(40), size: 10 },
        { path: "tools/ytdl/host/tests", type: "dir", sha: "e".repeat(40), size: 0 },
      ]);
    }
    return { ok: false, status: 404, headers: { get: () => null } };
  };
  try {
    mod.init(fakeCtx().ctx);
    await mod.start();
    const port = env.nativePorts[0];
    port.postMessage = (m) => {
      port.sent.push(m);
      if (m.type === "update_check") setImmediate(() => port.listeners.message[0]({ type: "update_status", reqId: m.reqId, changed: ["version.py"] }));
    };
    port.listeners.message[0]({ type: "ready", hostVersion: "1.2.3", outputDir: "/d" });
    await settle();
    port.sent.length = 0;
    const reply = await mod.update_info();
    assert.equal(reply.ok, true);
    assert.deepEqual(reply.data, {
      current: "1.2.3", hostVersion: "1.2.3", latestSha: COMMIT, date: "2026-11-15T00:00:00Z", message: "m",
      hostCount: 1, hostChecked: true, hasUpdate: true,
    });
    const check = port.sent.find((m) => m.type === "update_check");
    assert.deepEqual(check.files.map((f) => f.path), ["host.py", "version.py"]);
    assert.ok(urls.some((u) => u.includes("/repos/unnn3ing-oss/socialmediaeditor/contents/tools/ytdl/host?ref=" + COMMIT)));
    assert.ok(urls.every((u) => !u.includes("/git/trees/")), "不抓整棵樹");
    assert.equal(env.store["ytdl-update-info"].hostChangedCount, 1, "結果存在 ytdl-update-info");
    assert.deepEqual(env.touched.filter(([k]) => k === "action"), []);
  } finally { globalThis.fetch = realFetch; delete globalThis.chrome; }
});

test("current_tab：只回 YouTube／IG 分頁，其他分頁回 null", async () => {
  const env = fakeChrome();
  globalThis.chrome = env.chromeStub;
  try {
    mod.init(fakeCtx().ctx);
    env.chromeStub.tabs.query = async () => [{ id: 1, url: "https://www.youtube.com/watch?v=abc", title: "標題 - YouTube" }];
    const yt = await mod.current_tab();
    assert.deepEqual(yt, { ok: true, data: { tab: { url: "https://www.youtube.com/watch?v=abc", kind: "video", chip: "影片", title: "標題" } } });
    env.chromeStub.tabs.query = async () => [{ id: 2, url: "https://example.com/", title: "x" }];
    assert.deepEqual(await mod.current_tab(), { ok: true, data: { tab: null } });
    env.chromeStub.tabs.query = async () => [{ id: 3 }]; // 沒權限的分頁拿不到網址
    assert.deepEqual(await mod.current_tab(), { ok: true, data: { tab: null } });
  } finally { delete globalThis.chrome; }
});

test("only the video publishing document that requested a company download can read its ticket", async () => {
  const env = fakeChrome();
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 500, headers: { get: () => null } });
  globalThis.chrome = env.chromeStub;
  const site = "https://unnn3ing-oss.github.io/socialmediaeditor/tools/fbvideo/index.html";
  const sender = { tab: { id: 71 }, documentId: "doc-1", url: site };
  try {
    mod.init(fakeCtx().ctx);
    await mod.start();
    const native = env.nativePorts[0];
    const receive = native.listeners.message[0];
    receive({ type: "ready", hostVersion: "0.7.11", companyTransfer: true, outputDir: "/d" });
    const selection = { url: "https://www.youtube.com/watch?v=abcdefghijk", title: "公司影片" };
    // 舊助手（沒有 companyCleanup）不會被要求清除，也不會碰票證
    assert.equal((await mod.company_cleanup({ ticket: "ticket" }, sender)).code, "host_outdated");
    assert.equal((await mod.company_download(selection, { ...sender, url: "http://localhost/tools/fbvideo/index.html" })).code, "forbidden");
    const added = mod.company_download(selection, sender);
    await settle();
    const download = native.sent.find((message) => message.type === "download");
    receive({ type: "started", reqId: download.reqId });
    assert.equal((await added).ok, true);
    receive({ type: "item_done", itemId: "abcdefghijk~company", skipped: true, fileTicket: "ticket" });
    await settle();
    const payload = { ticket: "ticket" };
    assert.equal((await mod.company_file_info(payload, { ...sender, tab: { id: 72 } })).code, "stale_ticket");
    assert.equal((await mod.company_file_info(payload, { ...sender, documentId: "doc-2" })).code, "stale_ticket");
    const info = mod.company_file_info(payload, sender);
    await settle();
    const request = native.sent.find((message) => message.type === "company_file_info");
    receive({ type: "company_file_info_result", reqId: request.reqId, name: "公司影片.mp4", size: 8 });
    assert.deepEqual(await info, { ok: true, data: { name: "公司影片.mp4", size: 8 } });

    // 整理成 Instagram 格式：舊助手 host_outdated；只處理本文件的票證；新票證也只給本文件
    assert.equal((await mod.ig_prepare({ ticket: "ticket" }, sender)).code, "host_outdated");
    receive({ type: "ready", hostVersion: "0.11.0", companyTransfer: true, igPrepare: true, companyCleanup: true, outputDir: "/d" });
    assert.equal((await mod.ig_prepare({ ticket: "ticket" }, { ...sender, documentId: "doc-2" })).code, "stale_ticket");
    const prepared = mod.ig_prepare({ ticket: "ticket" }, sender);
    await settle();
    const prepRequest = native.sent.find((message) => message.type === "ig_prepare");
    receive({ type: "ig_prepare_result", reqId: prepRequest.reqId, ticket: "ticket-2", changed: true, actions: ["把影片資訊移到檔頭"] });
    assert.deepEqual(await prepared, { ok: true, data: { ticket: "ticket-2", changed: true, actions: ["把影片資訊移到檔頭"] } });
    const second = mod.company_file_info({ ticket: "ticket-2" }, sender);   // 新票證可讀、別的文件不行
    await settle();
    receive({ type: "company_file_info_result", reqId: native.sent.filter((m) => m.type === "company_file_info").at(-1).reqId, name: "x.mp4", size: 3 });
    assert.equal((await second).ok, true);
    assert.equal((await mod.company_file_info({ ticket: "ticket-2" }, { ...sender, documentId: "doc-2" })).code, "stale_ticket");
    // 清除：新版助手才支援，且只接受這個文件自己下載的票證
    receive({ type: "ready", hostVersion: "0.9.0", companyTransfer: true, companyCleanup: true, outputDir: "/d" });
    assert.equal((await mod.company_cleanup({ ticket: "ticket" }, { ...sender, documentId: "doc-2" })).code, "stale_ticket");
    assert.equal((await mod.company_cleanup({ ticket: "other" }, sender)).code, "stale_ticket");
    const cleaned = mod.company_cleanup({ ticket: "ticket" }, sender);
    await settle();
    const cleanup = native.sent.find((message) => message.type === "company_cleanup");
    assert.deepEqual({ ...cleanup, reqId: undefined }, { type: "company_cleanup", ticket: "ticket", reqId: undefined });
    receive({ type: "company_cleanup_result", reqId: cleanup.reqId, removed: ["公司影片.mp4", "公司影.jpg"] });
    assert.deepEqual(await cleaned, { ok: true, data: { removed: ["公司影片.mp4", "公司影.jpg"] } });
    native.listeners.disconnect[0]();
  } finally { globalThis.fetch = oldFetch; delete globalThis.chrome; }
});

test("nas_list needs an updated helper and hands ticket access only to the video publishing document that listed it", async () => {
  const env = fakeChrome();
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 500, headers: { get: () => null } });
  globalThis.chrome = env.chromeStub;
  const site = "https://unnn3ing-oss.github.io/socialmediaeditor/tools/fbvideo/index.html";
  const sender = { tab: { id: 81 }, documentId: "doc-1", url: site };
  const query = { root: "/nas", month: 12, day: 19, period: "午間", extra: "不會轉送" };
  try {
    mod.init(fakeCtx().ctx);
    await mod.start();
    const native = env.nativePorts[0];
    const receive = native.listeners.message[0];
    receive({ type: "ready", hostVersion: "0.7.13", companyTransfer: true, outputDir: "/d" });
    assert.equal((await mod.nas_list(query, sender)).code, "host_outdated");
    receive({ type: "ready", hostVersion: "0.8.0", companyTransfer: true, nasFolder: true, outputDir: "/d" });
    assert.equal((await mod.nas_list(query, { ...sender, url: "http://localhost/tools/fbvideo/index.html" })).code, "forbidden");

    const listed = mod.nas_list(query, sender);
    await settle();
    const request = native.sent.find((message) => message.type === "nas_list");
    assert.deepEqual({ ...request, reqId: undefined }, { type: "nas_list", root: "/nas", month: 12, day: 19, period: "午間", reqId: undefined });
    receive({ type: "nas_list_result", reqId: request.reqId, folder: "/nas/12月", truncated: false,
      items: [{ name: "片.mov", size: 8, mtime: 1, ticket: "nas-ticket", license: "影音授權：測試", licenseFile: "備註_片.txt", licenseNote: null }] });
    const reply = await listed;
    assert.equal(reply.ok, true);
    assert.equal(reply.data.items[0].ticket, "nas-ticket");

    const payload = { ticket: "nas-ticket" };
    assert.equal((await mod.company_file_info(payload, { ...sender, tab: { id: 82 } })).code, "stale_ticket");
    assert.equal((await mod.company_file_info(payload, { ...sender, documentId: "doc-2" })).code, "stale_ticket");
    assert.equal((await mod.company_file_info({ ticket: "not-listed" }, sender)).code, "stale_ticket");
    const info = mod.company_file_info(payload, sender);
    await settle();
    const infoRequest = native.sent.find((message) => message.type === "company_file_info");
    receive({ type: "company_file_info_result", reqId: infoRequest.reqId, name: "片.mov", size: 8 });
    assert.deepEqual(await info, { ok: true, data: { name: "片.mov", size: 8 } });

    const failed = mod.nas_list(query, sender);
    await settle();
    const second = native.sent.filter((message) => message.type === "nas_list")[1];
    receive({ type: "error", reqId: second.reqId, code: "nas_folder_missing", message: "找不到這一天的資料夾" });
    assert.deepEqual(await failed, { ok: false, error: "找不到這一天的資料夾", code: "nas_folder_missing" });
    native.listeners.disconnect[0]();
  } finally { globalThis.fetch = oldFetch; delete globalThis.chrome; }
});

test("nas_archive only moves a ticket this document listed, and only once", async () => {
  const env = fakeChrome();
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 500, headers: { get: () => null } });
  globalThis.chrome = env.chromeStub;
  const site = "https://unnn3ing-oss.github.io/socialmediaeditor/tools/fbvideo/index.html";
  const sender = { tab: { id: 91 }, documentId: "doc-1", url: site };
  try {
    mod.init(fakeCtx().ctx);
    await mod.start();
    const native = env.nativePorts[0];
    const receive = native.listeners.message[0];
    receive({ type: "ready", hostVersion: "0.8.0", companyTransfer: true, nasFolder: true, outputDir: "/d" });
    const listed = mod.nas_list({ root: "/nas", month: 12, day: 19, period: "午間" }, sender);
    await settle();
    const listRequest = native.sent.find((message) => message.type === "nas_list");
    receive({ type: "nas_list_result", reqId: listRequest.reqId, folder: "x", truncated: false, items: [{ name: "片.mov", ticket: "nas-ticket" }] });
    await listed;

    // 卡片資訊：同樣只給列出這張票證的文件；舊助手（沒有 nasInfo）回 host_outdated
    assert.equal((await mod.nas_info({ ticket: "nas-ticket" }, sender)).code, "host_outdated");
    receive({ type: "ready", hostVersion: "0.9.0", companyTransfer: true, nasFolder: true, nasInfo: true, outputDir: "/d" });
    assert.equal((await mod.nas_info({ ticket: "nas-ticket" }, { ...sender, documentId: "doc-2" })).code, "stale_ticket");
    const infoReply = mod.nas_info({ ticket: "nas-ticket" }, sender);
    await settle();
    const infoRequest = native.sent.find((message) => message.type === "nas_info");
    receive({ type: "nas_info_result", reqId: infoRequest.reqId, duration: 31, thumb: "AAAA" });
    assert.deepEqual(await infoReply, { ok: true, data: { duration: 31, thumb: "AAAA" } });
    assert.equal((await mod.nas_archive({ ticket: "nas-ticket" }, { ...sender, documentId: "doc-2" })).code, "stale_ticket");
    assert.equal((await mod.nas_archive({ ticket: "not-listed" }, sender)).code, "stale_ticket");
    const moved = mod.nas_archive({ ticket: "nas-ticket" }, sender);
    await settle();
    const request = native.sent.find((message) => message.type === "nas_archive");
    assert.deepEqual({ ...request, reqId: undefined }, { type: "nas_archive", ticket: "nas-ticket", reqId: undefined });
    receive({ type: "nas_archive_result", reqId: request.reqId, moved: ["片.mov"], to: "已傳" });
    assert.deepEqual(await moved, { ok: true, data: { moved: ["片.mov"], to: "已傳" } });
    assert.equal((await mod.nas_archive({ ticket: "nas-ticket" }, sender)).code, "stale_ticket");
    native.listeners.disconnect[0]();
  } finally { globalThis.fetch = oldFetch; delete globalThis.chrome; }
});

test("company_cover gives the original cover as base64 JPEG, only to the video publishing page", async () => {
  const oldFetch = globalThis.fetch;
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(url);
    return url.includes("maxresdefault") ? { ok: false } : { ok: true, arrayBuffer: async () => jpeg.buffer };
  };
  const site = "https://unnn3ing-oss.github.io/socialmediaeditor/tools/fbvideo/index.html";
  const sender = { tab: { id: 5 }, documentId: "d", url: site };
  try {
    assert.equal((await mod.company_cover({ id: "abcdefghijk" }, { ...sender, url: "http://localhost/x.html" })).code, "forbidden");
    assert.equal((await mod.company_cover({ id: "../etc" }, sender)).code, "bad_request");
    const reply = await mod.company_cover({ id: "abcdefghijk" }, sender);
    assert.deepEqual(reply, { ok: true, data: { data: Buffer.from(jpeg).toString("base64") } });
    assert.match(asked.at(-1), /i\.ytimg\.com\/vi\/abcdefghijk\/hq720\.jpg$/);
  } finally { globalThis.fetch = oldFetch; }
});
