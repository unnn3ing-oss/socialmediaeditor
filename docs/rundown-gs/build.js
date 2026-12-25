// 把 rdcore.js＋四份補丁組成「整份 rundown.gs」（貼進 Apps Script 用）。用法：node docs/rundown-gs/build.js（--check＝只檢查已提交的 rundown.gs 是不是最新）
// 改 RD 邏輯一律改下面四個來源檔，不要直接改 rundown.gs（會被覆蓋）。順序＝Apps Script 裡的貼法順序。
const fs = require('node:fs');
const path = require('node:path');

const PARTS = ['rdcore.js', 'rdslot.js', 'rdread.js', 'rdmove.js', 'rdreserve.js'];
const OUT = path.join(__dirname, 'rundown.gs');

function assemble() {
  const banner = '// 本檔由 docs/rundown-gs/build.js 自動組成（rdcore＋rdslot＋rdread＋rdmove＋rdreserve），請改來源檔再重新組，勿直接改這份。\n'
    + '// 貼法：Apps Script 專案 → rundown.gs 全選刪掉 → 貼上整份 → 存檔 → 部署 → 管理部署作業 → 編輯 → 版本選「新版本」→ 部署。\n'
    + '// 試算表 ID 不在檔案裡：要在「專案設定 → 指令碼屬性」設 SHEET_ID（TOKEN 沿用）。\n\n';
  return banner + PARTS.map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '\n')).join('\n');
}

if (require.main === module) {
  const text = assemble();
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (cur !== text) { console.error('rundown.gs 不是最新，請跑 node docs/rundown-gs/build.js'); process.exit(1); }
    console.log('rundown.gs 是最新的');
  } else { fs.writeFileSync(OUT, text); console.log('已寫入 ' + path.relative(process.cwd(), OUT) + '（' + text.split('\n').length + ' 行）'); }
}
module.exports = { assemble };
