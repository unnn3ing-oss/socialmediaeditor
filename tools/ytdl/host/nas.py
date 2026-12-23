"""NAS 資料夾：依日期與午間／晚間組出資料夾，列出影片，並把同名 txt 當作該支影片的授權文字（前綴不同也配得到，見 notes_for）。

網頁只能給「根目錄、月、日、時段」，資料夾由這裡組（網頁不能指定任意子路徑）。
影片只回票證，讀檔沿用 company_file_info／company_file_read；txt 內容由這裡讀完直接回傳。
"""
from __future__ import annotations

import base64
import os
import re
import stat
import subprocess
import unicodedata
from pathlib import Path

from company import CompanyFiles, completed_identity

PERIODS = ("午間", "晚間")
SUBFOLDER = ("網新自製純影", "TO社群")
VIDEO_EXTENSIONS = (".mp4", ".mov")
NOTE_PREFIX = "備註"
MAX_VIDEOS = 50
MAX_ENTRIES = 5000   # 一個資料夾最多看這麼多筆，避免 NAS 上超大資料夾卡住
MAX_NOTE_BYTES = 64 * 1024
MIN_FUZZY_KEY = 4   # 前綴不同時的比對：較短的那段至少要這麼長，避免「a」「影片」這種短名字亂配
MAX_ROOT = 400


class NasError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _int(value: object, low: int, high: int) -> int | None:
    return value if type(value) is int and low <= value <= high else None


def folder_for(root: object, month: object, day: object, period: object) -> Path:
    """根目錄＋「{M}月」＋「{MM}{DD}午間／晚間」＋「網新自製純影」＋「TO社群」。月份資料夾不補零，日期碼補零。"""
    month, day = _int(month, 1, 12), _int(day, 1, 31)
    if month is None or day is None or period not in PERIODS:
        raise NasError("bad_request", "日期或時段不正確")
    if (not isinstance(root, str) or not root.strip() or len(root) > MAX_ROOT
            or any(ord(ch) < 32 or ord(ch) == 127 for ch in root)):
        raise NasError("bad_request", "NAS 根目錄不正確，請填完整路徑")
    base = Path(root.strip())
    if not base.is_absolute() or ".." in base.parts:
        raise NasError("bad_request", "NAS 根目錄不正確，請填完整路徑")
    return base / f"{month}月" / f"{month:02d}{day:02d}{period}" / SUBFOLDER[0] / SUBFOLDER[1]


def _same(a: str, b: str) -> bool:
    return unicodedata.normalize("NFC", a).casefold() == unicodedata.normalize("NFC", b).casefold()


def _child_dir(parent: Path, name: str) -> Path | None:
    """parent 底下名稱相同（大小寫不拘）的資料夾；符號連結不算。"""
    exact = parent / name
    if exact.is_dir() and not exact.is_symlink():
        return exact
    try:
        with os.scandir(parent) as entries:
            for entry in entries:
                if _same(entry.name, name) and entry.is_dir(follow_symlinks=False):
                    return parent / entry.name
    except OSError:
        return None
    return None


def _locate(root: object, month: object, day: object, period: object) -> Path:
    """依 folder_for 的名稱一層一層往下找，每一層大小寫不拘（根目錄照填的用）。"""
    target = folder_for(root, month, day, period)
    base = Path(str(root).strip())
    current = base
    for name in target.relative_to(base).parts:
        found = _child_dir(current, name)
        if found is None:
            raise FileNotFoundError(name)
        current = found
    return current


def match_key(filename: str) -> str:
    """影片與 txt 的比對鍵：去副檔名、NFC、去掉 txt 開頭的「備註」，所有非文字非數字的符號都換成單一 _。"""
    stem = os.path.splitext(unicodedata.normalize("NFC", filename))[0]
    stem = re.sub(rf"^{NOTE_PREFIX}[_＿\s]*", "", stem)
    return re.sub(r"[\W_]+", "_", stem).strip("_").lower()


def notes_for(key: str, notes: dict) -> list:
    """這支影片對得到的 txt 檔名。先找比對鍵完全相同的；沒有才容許前綴不同：
    其中一邊是另一邊「在 _ 邊界上的尾段」（Reels_甲乙丙丁 ↔ 甲乙丙丁、備註_／日期_ 前綴都算），且較短那段至少 MIN_FUZZY_KEY 字。"""
    exact = notes.get(key)
    if exact:
        return list(exact)
    found = []
    head = key.partition("_")[2]   # 去掉第一個前綴段：兩邊各有一個不同前綴（Shorts_甲乙丙丁 ↔ 1224_甲乙丙丁）
    for note_key, names in notes.items():
        short, long_ = sorted((key, note_key), key=len)
        same_tail = len(short) >= MIN_FUZZY_KEY and long_.endswith("_" + short)
        same_head = len(head) >= MIN_FUZZY_KEY and head == note_key.partition("_")[2]
        if same_tail or same_head:
            found.extend(names)
    return found


def decode_text(data: bytes) -> str:
    """UTF-8（含 BOM）優先，失敗退回 Big5（cp950）；去頭尾空白，換行轉成一個空格。"""
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp950")
    return re.sub(r"\s*[\r\n]+\s*", " ", text).strip()


def _read_note(path: Path) -> str | None:
    try:
        with open(path, "rb") as file:
            data = file.read(MAX_NOTE_BYTES + 1)
        if len(data) > MAX_NOTE_BYTES:
            return None
        text = decode_text(data)
    except (OSError, UnicodeError):
        return None
    return None if any(ord(ch) < 32 and ch != "\t" for ch in text) else text


def scan_folder(files: CompanyFiles, root: object, month: object, day: object, period: object) -> dict:
    folder = folder_for(root, month, day, period)
    videos, notes, seen = [], {}, 0
    try:
        resolved = _locate(root, month, day, period).resolve(strict=True)
        with os.scandir(resolved) as entries:
            for entry in entries:
                seen += 1
                if seen > MAX_ENTRIES:
                    break
                name = entry.name
                lower = name.lower()
                if name.startswith(".") or not (lower.endswith(VIDEO_EXTENSIONS) or lower.endswith(".txt")):
                    continue
                try:
                    info = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                if not stat.S_ISREG(info.st_mode):
                    continue
                if lower.endswith(".txt"):
                    notes.setdefault(match_key(name), []).append(name)
                elif info.st_size > 0:
                    videos.append((name, info))
    except FileNotFoundError:
        raise NasError("nas_folder_missing", "找不到這一天的資料夾") from None
    except NotADirectoryError:
        raise NasError("nas_folder_missing", "找不到這一天的資料夾") from None
    except PermissionError:
        raise NasError("nas_no_access", "下載助手沒有權限讀取這個資料夾") from None
    except OSError:
        raise NasError("nas_unreachable", "下載助手連不到這個資料夾") from None

    videos.sort(key=lambda item: item[0].casefold())
    paired = {name: notes_for(match_key(name), notes) for name, _ in videos}
    users = {}   # 每個 txt 被幾支影片對到：超過一支就不猜
    for names in paired.values():
        for note_name in names:
            users[note_name] = users.get(note_name, 0) + 1
    truncated = len(videos) > MAX_VIDEOS
    items = []
    for name, info in videos[:MAX_VIDEOS]:
        identity = completed_identity(resolved, name, VIDEO_EXTENSIONS)
        ticket = files.remember(resolved, name, identity, VIDEO_EXTENSIONS) if identity else None
        if not ticket:
            continue
        matched = paired[name]
        text, note_file, note = None, None, None
        if matched and any(users[n] > 1 for n in matched):
            note = "name_conflict"
        elif len(matched) > 1:
            note = "many_notes"
        elif matched:
            text = _read_note(resolved / matched[0])
            note_file = matched[0]
            if not text:
                text, note, note_file = None, "unreadable", None
        files.set_meta(ticket, {"nas": True, "note": note_file or (matched[0] if len(matched) == 1 and users[matched[0]] == 1 else None)})
        items.append({"name": name, "size": info.st_size, "mtime": int(info.st_mtime * 1000), "ticket": ticket,
                      "license": text, "licenseFile": note_file, "licenseNote": note})
    return {"folder": str(folder), "items": items, "truncated": truncated}


SENT_FOLDER = "已傳"   # 與影片同一層：…\網新自製純影\TO社群\已傳
DAY_FOLDER = re.compile(r"\d{4}(?:午間|晚間)")


def _dest_dir(parent: Path, name: str) -> Path:
    found = _child_dir(parent, name)
    if found is not None:
        return found
    created = parent / name
    created.mkdir(exist_ok=True)
    return created


def archive_ticket(files: CompanyFiles, ticket: object) -> dict:
    """上傳完成後，把「從 NAS 列出的那支影片」和它的同名 txt 搬到同一個 TO社群 資料夾裡的「已傳」（沒有就建立）。

    只搬這張票證列出的影片與它配對的 txt；同名檔不覆蓋，只要有一個名稱被佔用就一個都不搬。
    """
    entry = files.entry(ticket)
    if not entry or not entry[2].get("nas"):
        raise NasError("stale_ticket", "影片讀取期限已結束，請重新讀取資料夾")
    path, identity, meta = entry
    source = path.parent
    day = source.parent.parent
    if not (_same(source.name, SUBFOLDER[1]) and _same(source.parent.name, SUBFOLDER[0]) and DAY_FOLDER.fullmatch(day.name)):
        raise NasError("stale_ticket", "影片讀取期限已結束，請重新讀取資料夾")
    if completed_identity(source, path.name, VIDEO_EXTENSIONS) != identity:
        raise NasError("nas_changed", "NAS 上的影片已被改動或移走，沒有移動檔案")
    names = [path.name]
    note = meta.get("note")
    if isinstance(note, str) and "/" not in note and "\\" not in note:
        note_path = source / note
        try:
            if stat.S_ISREG(note_path.lstat().st_mode):
                names.append(note)
        except OSError:
            pass
    try:
        target = _dest_dir(source, SENT_FOLDER)
        taken = {entry.name.casefold() for entry in os.scandir(target)}
        if any(unicodedata.normalize("NFC", name).casefold() in {unicodedata.normalize("NFC", t) for t in taken} for name in names):
            raise NasError("nas_dest_exists", "「已傳」資料夾裡已有同名檔案，沒有移動")
        moved = []
        for name in names:
            try:
                os.rename(source / name, target / name)
            except OSError:
                if moved:
                    raise NasError("nas_partial", "影片已移到「已傳」，但文字檔沒有移動") from None
                raise
            moved.append(name)
    except NasError:
        raise
    except PermissionError:
        raise NasError("nas_no_access", "下載助手沒有權限移動檔案") from None
    except OSError:
        raise NasError("nas_move_failed", "無法移動檔案，請確認 NAS 連線") from None
    files.forget(ticket)
    return {"moved": moved, "to": SENT_FOLDER}


# ---- 影片卡片：片長與預覽圖 ----
THUMB_EDGE = 320            # 預覽圖長邊（像素）
THUMB_TIMEOUT = 40          # NAS 可能很慢；逾時就只給文字資訊
_DURATION = re.compile(r"Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)")


def parse_duration(text: str) -> int | None:
    """Seconds from the 'Duration: 00:00:31.04' line ffmpeg prints when opening a file."""
    found = _DURATION.search(text or "")
    if not found:
        return None
    seconds = int(found.group(1)) * 3600 + int(found.group(2)) * 60 + float(found.group(3))
    return int(round(seconds)) if seconds > 0 else None


def _run(cmd: list[str], binary: bool):
    from ytdlp import _popen_kwargs
    return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, timeout=THUMB_TIMEOUT, **_popen_kwargs())


def file_info(files: CompanyFiles, ffmpeg: str, ticket: object, run=_run) -> dict:
    """片長（秒）與 JPEG 預覽圖（base64）。只讀這張票證列出的 NAS 影片；讀不到的欄位省略，不當成錯誤。"""
    entry = files.entry(ticket)
    if not entry or not entry[2].get("nas"):
        raise NasError("stale_ticket", "影片讀取期限已結束，請重新讀取資料夾")
    path, identity, _ = entry
    if completed_identity(path.parent, path.name, VIDEO_EXTENSIONS) != identity:
        raise NasError("nas_changed", "NAS 上的影片已被改動或移走")
    out: dict = {}
    try:
        probe = run([ffmpeg, "-nostdin", "-hide_banner", "-i", str(path)], True)
        duration = parse_duration((probe.stderr or b"").decode("utf-8", "replace"))
        if duration:
            out["duration"] = duration
        at = 1 if not duration or duration > 3 else 0
        shot = run([ffmpeg, "-nostdin", "-v", "error", "-ss", str(at), "-i", str(path), "-frames:v", "1",
                    "-vf", f"scale='if(gt(iw,ih),{THUMB_EDGE},-2)':'if(gt(iw,ih),-2,{THUMB_EDGE})'",
                    "-q:v", "5", "-f", "image2pipe", "-vcodec", "mjpeg", "-"], True)
        if shot.returncode == 0 and shot.stdout.startswith(b"\xff\xd8\xff") and len(shot.stdout) <= 512 * 1024:
            out["thumb"] = base64.b64encode(shot.stdout).decode("ascii")
    except (OSError, subprocess.SubprocessError):
        pass  # 沒有 ffmpeg、被擋或逾時：卡片只顯示文字資訊
    return out
