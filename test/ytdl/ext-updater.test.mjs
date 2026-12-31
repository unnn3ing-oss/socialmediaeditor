import test from "node:test";
import assert from "node:assert/strict";
import { gitBlobSha } from "../../tools/ytdl/ext/lib/gitsha.js";
import { UpdateError, checkLatest, downloadAll, shouldCheck } from "../../tools/ytdl/ext/lib/updater.js";

const BASE = "https://x.test/release";
const COMMIT = "c".repeat(40);
const LATEST = `${BASE}/latest.json`;
const blob = (sha) => `${BASE}/blob/${sha}`;
const enc = (text) => new TextEncoder().encode(text);
const dec = (bytes) => new TextDecoder().decode(bytes);
const readLocal = (files) => async (path) => (files[path] === undefined ? null : enc(files[path]));

function makeFetch(routes, calls = []) {
  return async (url) => {
    calls.push(url);
    const route = routes[url];
    if (route instanceof Error) throw route;
    if (!route) return { ok: false, status: 404, json: async () => ({}), headers: { get: () => null } };
    if (route.bytes) {
      const b = route.bytes;
      return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
    }
    const status = route.status ?? 200;
    const headers = { get: (name) => route.headers?.[name.toLowerCase()] ?? null };
    return { ok: status < 400, status, json: async () => route.json, headers };
  };
}

const hostItem = async (path, content) => ({ path, sha: await gitBlobSha(enc(content)), size: enc(content).length });

test("checkLatest reads release/latest.json and keeps only the host's *.py", async () => {
  const calls = [];
  const host = [await hostItem("host.py", "print(1)"), await hostItem("README.md", "x")];
  const info = await checkLatest({ fetchFn: makeFetch({ [LATEST]: { json: { id: COMMIT, host } } }, calls), base: BASE });
  assert.deepEqual(calls, [LATEST]);
  assert.deepEqual(info.hostFiles.map((e) => e.path), ["host.py"]);
  assert.equal(info.sha, COMMIT);
});

test("checkLatest maps failures to friendly messages", async () => {
  const cases = [
    [{ [LATEST]: new Error("offline") }, /連不上更新伺服器，請確認網路連線/],
    [{ [LATEST]: { status: 404 } }, /尚未發佈/],
    [{ [LATEST]: { status: 500 } }, /HTTP 500/],
    [{ [LATEST]: { json: { id: "bad", host: [] } } }, /格式不正確/],
    [{ [LATEST]: { json: { id: COMMIT } } }, /格式不正確/],
    [{ [LATEST]: { json: { id: COMMIT, host: [{ path: "../x.py", sha: "a".repeat(40), size: 1 }] } } }, /不安全/],
  ];
  for (const [routes, pattern] of cases) {
    await assert.rejects(checkLatest({ fetchFn: makeFetch(routes), base: BASE }),
      (error) => error instanceof UpdateError && pattern.test(error.message), String(pattern));
  }
});

test("shouldCheck honours the 6 hour interval", () => {
  const now = 10_000_000_000;
  const hour = 3_600_000;
  assert.equal(shouldCheck(undefined, now), true);
  assert.equal(shouldCheck(now - hour, now), false);
  assert.equal(shouldCheck(now - 6 * hour, now), true);
  assert.equal(shouldCheck(now - hour, now, hour), true);
});

test("downloadAll fetches each file by its blob sha", async () => {
  const calls = [];
  const entry = { path: "version.py", sha: await gitBlobSha(enc("v")) };
  const got = await downloadAll([entry], { sha: COMMIT, base: BASE, fetchFn: makeFetch({ [blob(entry.sha)]: { bytes: enc("v") } }, calls) });
  assert.deepEqual(calls, [blob(entry.sha)]);
  assert.deepEqual(got.map((f) => [f.path, dec(f.bytes)]), [["version.py", "v"]]);
});

test("downloadAll verifies every file and returns nothing when one is tampered", async () => {
  const entries = [{ path: "a.py", sha: await gitBlobSha(enc("A")) }, { path: "b.py", sha: await gitBlobSha(enc("B")) }];
  const fetchFn = makeFetch({ [blob(entries[0].sha)]: { bytes: enc("A") }, [blob(entries[1].sha)]: { bytes: enc("tampered") } });
  await assert.rejects(downloadAll(entries, { sha: COMMIT, base: BASE, fetchFn }), /b\.py.*不一致/);
  await assert.rejects(downloadAll(entries, { sha: "main", base: BASE, fetchFn }), /版本/);
  await assert.rejects(downloadAll([{ path: "../x.py", sha: "a".repeat(40) }], { sha: COMMIT, base: BASE, fetchFn }), /不安全/);
});
