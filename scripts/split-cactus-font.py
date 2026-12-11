#!/usr/bin/env python3
"""把仙人掌明體整檔 woff2 切成分片（核心常用字一片＋其餘依碼位分片），並產生 tools/design/design-font-slices.js。

用法（需 pip install fonttools brotli；不影響 build.js／build-dist.js，也不會被發布）：
  python3 scripts/split-cactus-font.py
輸入：tools/design/fonts/cactus-classical-serif.woff2（原整檔，保留作備援）
輸出：tools/design/fonts/cactus-classical-serif.s<NN>.woff2 與 tools/design/design-font-slices.js
核心字（s00）＝ ASCII／拉丁、通用標點、CJK 符號、假名、注音、全形、Big5 第一級 5,401 字（常用字，約等於教育部常用字表甲＋乙）與 Big5 標點符號。
其餘字依碼位順序切片，所有分片的字元集互不重疊，聯集＝原字型 cmap 的全部字元。
"""
import json, os, sys
from fontTools.ttLib import TTFont
from fontTools import subset

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'tools/design/fonts/cactus-classical-serif.woff2')
OUTDIR = os.path.join(ROOT, 'tools/design/fonts')
DATA_JS = os.path.join(ROOT, 'tools/design/design-font-slices.js')
BASE = 'cactus-classical-serif'
CHUNK = int(os.environ.get('CHUNK', '4500'))


def big5(rows, lo_end=None):
    out = set()
    for hi in rows:
        for lo in list(range(0x40, 0x7F)) + list(range(0xA1, 0xFF)):
            try:
                out.add(ord(bytes([hi, lo]).decode('big5')))
            except Exception:
                pass
    return out


def is_han(c):
    return 0x3400 <= c <= 0x4DBF or 0x4E00 <= c <= 0x9FFF or 0xF900 <= c <= 0xFAFF or 0x20000 <= c <= 0x3FFFF


def ranges(s):
    s = sorted(s)
    r, st, p = [], s[0], s[0]
    for x in s[1:]:
        if x != p + 1:
            r.append((st, p)); st = x
        p = x
    r.append((st, p))
    return r


def make_slice(job):
    i, kind, cps = job
    name = f'{BASE}.s{i:02d}.woff2'
    opts = subset.Options()
    opts.flavor = 'woff2'
    opts.layout_features = ['*']          # 保留全部排版特性（kern、vert、locl…），分片內的字距與字形替換與原檔一致
    opts.name_IDs = ['*']
    opts.name_languages = ['*']
    opts.notdef_outline = True
    opts.glyph_names = True
    opts.hinting = True
    opts.legacy_kern = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=cps)
    f2 = TTFont(SRC)
    sub.subset(f2)
    path = os.path.join(OUTDIR, name)
    f2.flavor = 'woff2'
    f2.save(path)
    return {'file': name, 'kind': kind, 'count': len(cps), 'bytes': os.path.getsize(path),
            'ranges': ','.join(f'{a:X}' if a == b else f'{a:X}-{b:X}' for a, b in ranges(cps))}


def main():
    font = TTFont(SRC)
    cmap = set(font.getBestCmap())
    l1 = big5(range(0xA4, 0xC7)) & cmap          # 第一級常用字 5,401
    l2 = big5(range(0xC9, 0xF9)) & cmap          # 第二級次常用字 7,536
    punct = big5(range(0xA1, 0xA4)) & cmap       # Big5 標點與符號
    core_nonhan = {c for c in cmap if not is_han(c) and (c <= 0x17F or 0x2000 <= c <= 0x206F or 0x3000 <= c <= 0x30FF
                                                         or 0x3100 <= c <= 0x312F or 0xFE30 <= c <= 0xFE4F or 0xFF00 <= c <= 0xFFEF)}
    # U+25CC 點線圓：瀏覽器遇到「沒有前一個字的組合符號」（例：諺文聲調點 U+302E／302F）會自動補一個點線圓當底，
    # 字型有這個字就補上並多一個全形寬；分片後它若不在與組合符號同一片，字寬與畫面就會與整檔不同（實測 U+302E／302F），所以放進核心片。
    core = l1 | punct | core_nonhan | ({0x25CC} & cmap)
    rest = cmap - core
    sym = sorted(c for c in rest if not is_han(c))
    han2 = sorted(l2 - core)
    far = sorted(c for c in rest if is_han(c) and c not in l2)
    groups = [('core', sorted(core))]
    if sym: groups.append(('sym', sym))
    for i in range(0, len(han2), 4000): groups.append(('han2', han2[i:i + 4000]))
    for i in range(0, len(far), CHUNK): groups.append(('far', far[i:i + CHUNK]))
    assert sum(len(g[1]) for g in groups) == len(cmap)
    assert set().union(*[set(g[1]) for g in groups]) == cmap
    for f in os.listdir(OUTDIR):
        if f.startswith(BASE + '.s') and f.endswith('.woff2'): os.remove(os.path.join(OUTDIR, f))
    import multiprocessing
    jobs = [(i, kind, cps) for i, (kind, cps) in enumerate(groups)]
    with multiprocessing.Pool(min(4, os.cpu_count() or 1)) as pool:
        slices = pool.map(make_slice, jobs)
    for s in slices:
        print(s['file'], s['kind'], s['count'], s['bytes'], file=sys.stderr)
    body = ',\n'.join('    ' + json.dumps({k: v for k, v in s.items() if k != 'bytes'}, ensure_ascii=False) for s in slices)
    with open(DATA_JS, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(f"""// 由 scripts/split-cactus-font.py 產生，請勿手動修改。
// 仙人掌明體分片表：ranges 為 16 進位碼位（單點或 起-迄），各片互不重疊，聯集＝原整檔字型的全部字元。第一片（core）是常用字，先載。
(function (root) {{
  'use strict';
  const CACTUS_SLICES = [
{body}
  ];
  const Q = root.QPTDesign = root.QPTDesign || {{}};
  Q.fontSlices = {{ cactus: CACTUS_SLICES }};
  if (typeof module !== 'undefined' && module.exports) module.exports = {{ cactus: CACTUS_SLICES }};
}})(typeof window !== 'undefined' ? window : globalThis);
""")


main()
