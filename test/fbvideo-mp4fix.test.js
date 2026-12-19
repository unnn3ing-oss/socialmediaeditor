const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let M, C;
const load = async () => { M = M || (await import('../tools/fbvideo/mp4fix.js')); C = C || (await import('../tools/fbvideo/mp4check.js')); return { ...M, ...C }; };
const has = spawnSync('ffmpeg', ['-version']).status === 0;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mp4fix-'));
const ff = (...args) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]); assert.equal(r.status, 0, String(r.stderr)); };
const asFile = (p) => new File([fs.readFileSync(p)], path.basename(p), { type: 'video/mp4' });
const frames = (p) => Number(/frame=\s*(\d+)/.exec(spawnSync('ffmpeg', ['-i', p, '-f', 'null', '-'], { encoding: 'utf8' }).stderr.replace(/\r/g, '\n').split('\n').filter((l) => /frame=/.test(l)).pop())[1]);
const decodes = (p) => spawnSync('ffmpeg', ['-v', 'error', '-i', p, '-f', 'null', '-']).stderr.length === 0;

// ffmpeg 預設輸出：moov 在最後、帶 edit list（正是 Instagram 會拒收的樣子）
const sample = path.join(dir, 'a.mp4');
if (has) ff('-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:v', 'libx264', '-bf', '2', '-c:a', 'aac', '-shortest', sample);

test('moov 在最後＋edit list：修成合規容器，影音資料不變', { skip: !has }, async () => {
  const { fixMp4, analyzeMp4 } = await load();
  const src = asFile(sample);
  assert.equal((await analyzeMp4(src)).problems.length, 2);
  const r = await fixMp4(src);
  assert.ok(r.file instanceof File);
  assert.deepEqual(r.actions, ['把影片資訊（moov）移到檔案最前面', '移除 edit list']);
  assert.deepEqual((await analyzeMp4(r.file)).problems, []);
  assert.equal(r.file.name, 'a.mp4');
  const out = path.join(dir, 'fixed.mp4');
  fs.writeFileSync(out, Buffer.from(await r.file.arrayBuffer()));
  assert.ok(decodes(out), '修好的檔案要能完整解碼');
  assert.equal(frames(out), frames(sample), '影格數一致');
  assert.ok(src.size > 0 && (await analyzeMp4(src)).problems.length === 2, '原檔不變');
});

test('已經合規的檔案：不動', { skip: !has }, async () => {
  const { fixMp4 } = await load();
  const ok = path.join(dir, 'ok.mp4');
  ff('-i', sample, '-c', 'copy', '-movflags', '+faststart', '-use_editlist', '0', ok);
  assert.deepEqual(await fixMp4(asFile(ok)), { file: null, actions: [] });
});

test('只有 edit list（moov 已在前面）：只移除 edit list', { skip: !has }, async () => {
  const { fixMp4, analyzeMp4 } = await load();
  const p = path.join(dir, 'edl.mp4');
  ff('-i', sample, '-c', 'copy', '-movflags', '+faststart', p);
  const src = asFile(p);
  assert.deepEqual((await analyzeMp4(src)).problems.length, 1);
  const r = await fixMp4(src);
  assert.deepEqual(r.actions, ['移除 edit list']);
  const out = path.join(dir, 'edl-fixed.mp4');
  fs.writeFileSync(out, Buffer.from(await r.file.arrayBuffer()));
  assert.ok(decodes(out));
  assert.equal(frames(out), frames(sample));
});

test('看不懂或不安全的檔案：回傳 null，不拋錯', { skip: !has }, async () => {
  const { fixMp4 } = await load();
  assert.deepEqual(await fixMp4(new File([new Uint8Array(50)], 'x.mp4')), { file: null, actions: [] });
  const frag = path.join(dir, 'frag.mp4');
  ff('-i', sample, '-c', 'copy', '-movflags', 'frag_keyframe+empty_moov', frag);
  assert.equal((await fixMp4(asFile(frag))).file, null);
  const bytes = fs.readFileSync(sample);
  assert.equal((await fixMp4(new File([bytes.subarray(0, bytes.length - 3)], 'cut.mp4'))).file, null);   // 檔尾被截斷
  assert.equal((await fixMp4(new File([Buffer.concat([bytes, Buffer.from('junk')])], 'tail.mp4'))).file, null);   // 尾巴多了看不懂的資料
});

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
