// 工作手冊匯出的「文件模型」與 DOCX 產生。預覽、列印（PDF）與 DOCX 共用同一份模型。
//   模型是一串節點：meta／toc／h1／h2／h3／p／list（ordered、check）／table／shot。
//   動畫 → 編號步驟＋關鍵圖；互動檢查表 → 靜態清單；模板 → 純文字；工具連結只留名稱；停用的做法放章末並標明。
import { buildZip } from './handbook-zip.js';
import { plainRuns } from '../tools/handbook/doc.js';

const TOOLS = { livereq: '直播需求單', fbpost: '排程發布' };
const pad = (v) => String(v).padStart(2, '0');
// 新版文件：連結保留成「文字（網址）」，清單連續的併在一起
const lineOf = (runs = []) => runs.map((r) => (r.type === 'pill' ? r.label : r.text) + (r.href && r.href !== r.text ? `（${r.href}）` : '')).join('');
function richContent(blocks, o) {
  const out = [];
  const LABEL = { info: '提示：', warning: '注意：', danger: '警告：' };
  for (const b of blocks) {
    if (b.type === 'image') {
      const caption = b.caption || b.alt || '圖片';
      if (o.img && b.image) out.push({ t: 'shot', key: 'img-' + b.id, ref: b.image, box: null, caption });
      else out.push({ t: 'p', text: `（圖：${caption}）` });
      continue;
    }
    if (b.type === 'toggle') { out.push({ t: 'h3', text: plainRuns(b.content) }); continue; }   // 匯出一律展開
    if (b.type === 'copy') { out.push(...plainRuns(b.content).split('\n').filter(Boolean).map((text) => ({ t: 'p', text }))); continue; }
    if (b.type === 'button') { out.push({ t: 'p', text: `${b.label}（${b.href}）` }); continue; }
    const kind = { bullet: 'bullet', ordered: 'ordered', todo: 'check' }[b.type];
    if (kind) {
      const last = out[out.length - 1];
      if (last?.t === 'list' && last.kind === kind) last.items.push(lineOf(b.content));
      else out.push({ t: 'list', kind, items: [lineOf(b.content)] });
    } else if (b.type === 'heading') out.push({ t: b.level === 3 ? 'h3' : 'h2', text: plainRuns(b.content) });
    else if (b.type !== 'divider' && b.content.length) out.push({ t: 'p', text: (b.type === 'callout' ? LABEL[b.tone] : '') + lineOf(b.content) });
  }
  return out;
}
const day = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const stopped = (a) => a.work === '已停用' || a.work === '已取代';

function content(b, rules, o) {
  const p = (text) => ({ t: 'p', text });
  const list = (items, kind) => (items.length ? [{ t: 'list', kind, items }] : []);
  if (b.type === 'steps') return list(b.items || [], 'ordered');
  if (b.type === 'checklist') return list(b.items || [], 'check');
  if (b.type === 'table') return [{ t: 'table', rows: b.rows || [] }];
  if (b.type === 'rule') return [p(`共用規則「${rules[b.rule]?.name || b.rule}」：${rules[b.rule]?.text || ''}`)];
  if (b.type === 'link') return [p(`工具：${TOOLS[b.tool] || b.text || b.tool || '—'}`)];
  if (b.type === 'drill') {
    return [p('每次要確認的項目'), ...list(b.fields || [], 'check'),
      ...(b.hand?.length ? [p('交接'), ...list(b.hand.map((h) => `${h.label}（${h.who}）`), 'check')] : []),
      ...(b.next ? [p(b.next)] : [])];
  }
  if (b.type === 'anim') {
    if (!b.steps) return list(b.items || [], 'ordered');
    let image, shown;
    return b.steps.flatMap((s, i) => {
      image = s.image || image;
      const out = [{ t: 'h3', text: `步驟 ${i + 1}：${s.title}` }, p(s.still || s.note || s.title)];
      // 同一張圖、這一步又沒有框：不重複貼
      if (o.img && image && (s.box || image !== shown)) {
        shown = image;
        out.push({ t: 'shot', key: `shot${b.id}-${i}`, ref: image, box: s.box || null, n: i + 1, caption: `圖 ${i + 1}：${s.title}` });
      }
      return out;
    });
  }
  const label = b.type === 'warning' ? '警告：' : b.type === 'tip' ? '提醒：' : '';
  return [...(b.when ? [p('使用時機：' + b.when)] : []), ...String(b.text || '').split('\n').filter(Boolean).map((line, i) => p(i ? line : label + line))];
}

// data＝/handbook/admin/export 的回應（版本與歷史範圍由後端決定）
export function buildDoc(data, o = {}) {
  const doc = [];
  if (o.meta) doc.push({ t: 'meta', text: `工作手冊 v${data.version}・發布日 ${day(data.at)}・產出日 ${day(Date.now())}` });
  if (o.toc) doc.push({ t: 'toc', items: data.articles.map((a) => a.title) });
  for (const a of data.articles) {
    doc.push({ t: 'h1', text: (stopped(a) ? '［已停用］' : '') + a.title });
    if (o.meta) doc.push({ t: 'meta', text: [a.cat, a.work, a.done, a.owner && '負責人 ' + a.owner, a.review && '覆核日 ' + a.review].filter(Boolean).join('・') });
    if (a.format === 2) {
      doc.push(...richContent(a.blocks.filter((x) => !x.off), o));
      const gone = a.blocks.filter((x) => x.off);
      if (gone.length) doc.push({ t: 'h2', text: '本章已停用的做法' }, ...gone.flatMap((b) => [{ t: 'p', text: `［已停用］原因：${b.off.reason}・日期：${b.off.date}・替代：${b.off.replace}` }, ...richContent([b], o)]));
      continue;
    }
    for (const b of a.blocks.filter((x) => !x.off)) doc.push({ t: 'h2', text: b.title }, ...content(b, data.rules, o));
    const old = a.blocks.filter((x) => x.off);
    if (old.length) {
      doc.push({ t: 'h2', text: '本章已停用的做法' });
      for (const b of old) {
        doc.push({ t: 'h3', text: '［已停用］' + b.title }, { t: 'p', text: `原因：${b.off.reason}・日期：${b.off.date}・替代：${b.off.replace}` }, ...content(b, data.rules, o));
      }
    }
  }
  return doc;
}
export const shotsOf = (doc) => doc.filter((n) => n.t === 'shot');

/* ---------- DOCX（Office Open XML） ---------- */
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = R + '/';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const WIDTH = 5760000;   // 16 公分（A4 扣 2.5 公分邊界），單位 EMU
const MAX_HEIGHT = 7200000;

const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const run = (text, rpr = '') => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
const para = (text, style, extra = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>${run(text)}</w:p>`;
const fld = (type) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const instr = (text) => `<w:r><w:instrText xml:space="preserve"> ${text} </w:instrText></w:r>`;

// 真正的 Word 目錄欄位：先放好章名，在 Word 按「更新功能變數」即可帶出頁碼
function toc(items) {
  if (!items.length) return '';
  return para('目錄', 'TOCHeading') + items.map((title, i) => `<w:p><w:pPr><w:pStyle w:val="TOC1"/></w:pPr>${i === 0 ? fld('begin') + instr('TOC \\o "1-1" \\h') + fld('separate') : ''}${run(title)}${i === items.length - 1 ? fld('end') : ''}</w:p>`).join('');
}
function table(rows) {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const width = Math.floor(9072 / cols);
  const side = (n) => `<w:${n} w:val="single" w:sz="4" w:color="808080"/>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="9072" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(cols)}</w:tblGrid>`
    + rows.map((r, i) => `<w:tr><w:trPr><w:cantSplit/>${i === 0 ? '<w:tblHeader/>' : ''}</w:trPr>${Array.from({ length: cols }, (_, c) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${i === 0 ? '<w:shd w:val="clear" w:fill="E8EEF8"/>' : ''}</w:tcPr>${para(String(r[c] ?? ''))}</w:tc>`).join('')}</w:tr>`).join('') + '</w:tbl><w:p/>';
}
function drawing(n, name, image) {
  let cx = WIDTH, cy = Math.round((WIDTH * image.h) / image.w);
  if (cy > MAX_HEIGHT) { cx = Math.round((cx * MAX_HEIGHT) / cy); cy = MAX_HEIGHT; }
  return `<w:p><w:pPr><w:keepNext/></w:pPr><w:r><w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="image${n}" descr="${esc(name)}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rImg${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

const style = (id, name, ppr, rpr, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'}${extra}<w:pPr>${ppr}</w:pPr><w:rPr>${rpr}</w:rPr></w:style>`;
const heading = (n, size) => style('Heading' + n, 'heading ' + n, `<w:keepNext/><w:spacing w:before="${n === 1 ? 360 : 200}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/>`, `<w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`, '<w:qFormat/>');
const STYLES = `${HEAD}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Microsoft JhengHei" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:eastAsia="zh-TW"/></w:rPr></w:rPrDefault></w:docDefaults>`
  + style('Normal', 'Normal', '<w:spacing w:after="80" w:line="300" w:lineRule="auto"/>', '', '<w:qFormat/>')
  + heading(1, 36) + heading(2, 28) + heading(3, 24)
  + style('Meta', 'Meta', '', '<w:color w:val="666666"/><w:sz w:val="18"/>')
  + style('Caption', 'caption', '<w:spacing w:after="200"/>', '<w:color w:val="666666"/><w:sz w:val="18"/>')
  + style('TOCHeading', 'TOC Heading', '<w:keepNext/>', '<w:b/><w:sz w:val="28"/>')
  + style('TOC1', 'toc 1', '<w:spacing w:after="40"/>', '')
  + '</w:styles>';

const level = (fmt, text) => `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="567" w:hanging="425"/></w:pPr></w:lvl>`;
// 每個編號清單各自從 1 開始
const numbering = (ordered) => `${HEAD}<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0">${level('decimal', '%1.')}</w:abstractNum><w:abstractNum w:abstractNumId="1">${level('bullet', '☐')}</w:abstractNum><w:abstractNum w:abstractNumId="2">${level('bullet', '•')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="1000"><w:abstractNumId w:val="2"/></w:num>`
  + Array.from({ length: ordered }, (_, i) => `<w:num w:numId="${i + 2}"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`).join('') + '</w:numbering>';

// images：Map(shot.key → { bytes（PNG）, w, h }）
export function buildDocx(doc, images, o = {}) {
  let ordered = 0, pics = 0;
  const media = [];
  const body = doc.map((n) => {
    if (n.t === 'meta') return para(n.text, 'Meta');
    if (n.t === 'toc') return toc(n.items);
    if (n.t === 'h1') return para(n.text, 'Heading1');
    if (n.t === 'h2') return para(n.text, 'Heading2');
    if (n.t === 'h3') return para(n.text, 'Heading3');
    if (n.t === 'p') return para(n.text);
    if (n.t === 'table') return n.rows.length ? table(n.rows) : '';
    if (n.t === 'list') {
      const num = n.kind === 'check' ? 1 : n.kind === 'bullet' ? 1000 : 2 + ordered++;
      return n.items.map((text) => para(text, '', `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${num}"/></w:numPr>`)).join('');
    }
    const image = images.get(n.key);
    if (!image) return para(`（圖片載入失敗：${n.caption}）`, 'Caption');
    media.push(image);
    return drawing(++pics, n.caption, image) + para(n.caption, 'Caption');
  }).join('');
  const footer = !!o.num;
  const sect = `<w:sectPr>${footer ? '<w:footerReference w:type="default" r:id="rFooter"/>' : ''}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`;
  const document = `${HEAD}<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}${sect}</w:body></w:document>`;

  const type = (part, kind) => `<Override PartName="/word/${part}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/>`;
  const types = `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${type('document', 'document.main')}${type('styles', 'styles')}${type('numbering', 'numbering')}${footer ? type('footer1', 'footer') : ''}</Types>`;
  const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, t, target]) => `<Relationship Id="${id}" Type="${REL}${t}" Target="${target}"/>`).join('')}</Relationships>`;
  const enc = new TextEncoder();
  const file = (name, text) => ({ name, bytes: enc.encode(text) });
  return buildZip([
    file('[Content_Types].xml', types),
    file('_rels/.rels', rels([['rDoc', 'officeDocument', 'word/document.xml']])),
    file('word/document.xml', document),
    file('word/styles.xml', STYLES),
    file('word/numbering.xml', numbering(ordered)),
    file('word/_rels/document.xml.rels', rels([['rStyles', 'styles', 'styles.xml'], ['rNum', 'numbering', 'numbering.xml'],
      ...(footer ? [['rFooter', 'footer', 'footer1.xml']] : []), ...media.map((_, i) => [`rImg${i + 1}`, 'image', `media/image${i + 1}.png`])])),
    ...(footer ? [file('word/footer1.xml', `${HEAD}<w:ftr xmlns:w="${W}"><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${fld('begin')}${instr('PAGE')}${fld('separate')}${run('1')}${fld('end')}</w:p></w:ftr>`)] : []),
    ...media.map((m, i) => ({ name: `word/media/image${i + 1}.png`, bytes: m.bytes })),
  ]);
}
