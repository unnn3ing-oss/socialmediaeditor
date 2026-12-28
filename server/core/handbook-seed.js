// 工作手冊示例資料：全部虛構。只在還沒有任何發布版本時回給有權限的人。
//   正式內容由後台建立（Phase 3），不寫進原始碼。
const b = (id, type, title, extra) => ({ id, type, title, off: null, ...extra });
const off = (reason, date, replace) => ({ reason, date, replace });
// 示意圖是 1280×720：像素換成 0～1 的相對座標
const at = (x, y, w, h) => ({ x: x / 1280, y: y / 720, w: w / 1280, h: h / 720 });
const art = (id, cat, nav, title, extra, blocks) => ({
  id, cat, nav, title, aliases: [], owner: '示例編輯', review: '2026-12-20', audience: '早班、晚班',
  pub: '已發布', work: '現行', done: '已驗證', ver: 0, ...extra, blocks,
});

export const SEED = {
  cats: [
    { name: '工作入門', items: ['名詞', '粉專', '群組用途', '常用系統'] },
    { name: '工作流程', items: ['少康早晚班', '少康完整版', '娛樂', '國際', '主粉純影', '直播', '網新影與 Reels', '擠看看', 'LINE 推播'] },
    { name: '其他平台', items: ['IG', 'Threads', 'TikTok'] },
    { name: '規範', items: ['RD', 'UTM', '警語', '來源與版權', '社群守則', '工作公告'] },
  ],
  quick: [
    { label: '警語與模板', desc: '挑情境、一鍵複製', article: 'warn' },
    { label: 'RD 組合', desc: '示例格式', article: 'rd' },
    { label: '直播檢查', desc: '六項要填什麼', article: 'live', block: 'live-six' },
    { label: '封面交接', desc: '製作、交接、設定分開', article: 'live', block: 'live-cover' },
  ],
  rules: { r1: { name: '示例規則：標題前綴', text: '（示例）影音類貼文標題開頭加「【影】」，每則只加一次。' } },
  articles: [
    art('sot', '工作流程', '主粉純影', '主粉純影發布', { aliases: ['SOT', '純影'] }, [
      b('sot-when', 'text', '什麼時候用', { text: '（示例）只有影片、沒有對應文章時，用純影方式發布。先確認素材來源可公開使用。', quick: true }),
      b('sot-steps', 'steps', '發布步驟', { items: ['確認影片素材與來源', '選擇示範粉專', '填入標題與內文', '勾選「已確認預覽」', '按「模擬確認」'], quick: true }),
      b('sot-anim', 'anim', '動畫教學', { quick: true, steps: [
        { id: 's1', title: '選擇粉專', note: '在「發布粉專」選「示範粉專甲」。', image: 'demo:post-a', kind: 'select', value: '示範粉專甲', box: at(80, 150, 520, 64) },
        { id: 's2', title: '填標題與內文', note: '在編輯區填入示範標題與內文。', kind: 'type', value: '【影】示範標題', box: at(80, 280, 760, 240) },
        { id: 's3', title: '確認預覽', note: '確認預覽一致後勾選「已確認預覽」。', kind: 'check', box: at(80, 560, 40, 40) },
        { id: 's4', title: '進下一步', note: '按「下一步」開啟送出前確認。', kind: 'none', box: at(900, 620, 260, 64) },
        { id: 's5', title: '模擬確認', note: '核對粉專後按「模擬確認」。這裡不會真的發布。', image: 'demo:post-b', kind: 'confirm', box: at(500, 430, 280, 70) },
      ] }),
      b('sot-rule', 'rule', '標題規則', { rule: 'r1', quick: true }),
      b('sot-warn', 'warning', '送出前檢查', { text: '（示例）素材含他人畫面時，確認授權與來源標示後才能發布。', quick: true }),
      b('sot-case', 'text', '常見狀況', { text: '（示例）預覽圖沒出現：重新整理預覽一次，仍失敗就回報值班主管。' }),
      b('sot-link', 'link', '相關工具', { tool: 'fbpost', text: '排程發布' }),
      b('sot-old1', 'text', '舊做法：手動在內文加影音前綴', { text: '（示例）發布前在內文第一行自己輸入前綴。', off: off('改由標題規則統一處理', '2026-12-10', '標題規則') }),
      b('sot-old2', 'text', '舊做法：影片另傳群組備份', { text: '（示例）發布後把影片再傳到群組留底。', off: off('未確認', '未確認', '未確認') }),
    ]),
    art('live', '工作流程', '直播', '直播作業', { aliases: ['直播需求單', '18氣象'], done: '待確認', audience: '值班小編' }, [
      b('live-six', 'drill', '直播檢查表', { quick: true,
        fields: ['新聞事件', '直播平台', '訊號來源', '值班小編', '社群標題', '社群內文或小編文'],
        hand: [{ label: '製作封面', who: '小編或影音小幫手' }, { label: '交接給 YT、FB 導播', who: '值班小編' }, { label: '放入直播設定', who: 'YT、FB 導播' }],
        next: '（示例）隔天的直播若要先預發，下班前寫進交接。' }),
      b('live-cover', 'text', '直播封面交接', { text: '（示例）小編把封面交給 YT、FB 導播，由導播放入直播設定。製作、交接、設定與小編自行更換是不同動作。', quick: true }),
      b('live-next', 'warning', '隔日預發', { text: '（示例）隔天的直播若要先預發，下班前寫進交接。', quick: true }),
      b('live-wx', 'steps', '18 氣象：用直播需求單', { items: ['貼上需求單，確認成品與缺漏狀態', '按「複製封面提醒」轉給影音小幫手', '提示主播或標題沒抓到時，人工核對'], quick: true }),
      b('live-tool', 'link', '開啟工具', { tool: 'livereq', text: '直播需求單', quick: true }),
      b('live-self', 'text', '小編自行更換封面', { text: '（示例）小編登入直播後台自己換封面。', off: off('暫停使用；交接給導播仍要做', '2026-12-01', '直播封面交接') }),
    ]),
    art('warn', '規範', '警語', '警語與模板', { aliases: ['模板'] }, [
      b('warn-1', 'template', '畫面不適', { when: '（示例）影片含衝突或事故畫面', text: '（示例警語）畫面可能引起不適，請斟酌觀看。', quick: true }),
      b('warn-2', 'template', '呼籲守法', { when: '（示例）危險行為相關報導', text: '（示例警語）請勿模仿，遵守相關法規。', quick: true }),
      b('warn-3', 'template', '純影貼文', { when: '（示例）主粉純影', text: '【影】{標題}\n\n{一句話說明}\n#示範', quick: true }),
    ]),
    art('rd', '規範', 'RD', 'RD 代碼（示例）', { aliases: ['RunDown'] }, [
      b('rd-t', 'table', '組合方式', { rows: [['位置', '可用值'], ['班別', 'AM、PM'], ['類型', 'V（影音）、N（文章）、L（直播）'], ['序號', '兩碼']], quick: true }),
      b('rd-tip', 'tip', '提醒', { text: '（示例）這張表只示範版型，不是正式規則。', quick: true }),
    ]),
    art('threads', '其他平台', 'Threads', 'Threads 發布（示例）', { aliases: ['脆'], done: '待確認' }, [
      b('th-1', 'text', '示例內容', { text: '（示例）Threads 貼文另外改寫開頭，不直接沿用臉書內文。', quick: true }),
    ]),
    art('tiktok', '其他平台', 'TikTok', 'TikTok 發布', { aliases: ['抖音'], done: '待補充', audience: '未確認', review: '—' }, [
      b('tt-1', 'text', '待補充', { text: '這一章還沒有內容，整理完成前不提供步驟。', quick: true }),
    ]),
  ],
};
