"""影片進發佈列表前，整理成 Instagram Reels 收得下的格式。

Instagram 對 Reels 影片檔很嚴格（Meta 文件 IG User Media → Reel Specifications）：MP4／MOV、不能有 edit list、
moov 要在檔案最前面；音訊 AAC 最高 48kHz、1～2 聲道；影片 H.264 或 HEVC、4:2:0、寬 ≤1920、23～60 fps、位元率 ≤25Mbps。
臉書什麼都收，所以這些問題到 Instagram 才爆出「Request processing failed」。一般編碼器輸出（含 ffmpeg 預設）就是
「moov 在最後面＋有 edit list」，所以幾乎每支都要處理。

做法：先檢查，沒問題就直接用原檔；只有容器問題（moov 位置、edit list）→ 不重新編碼，只重新封裝（幾秒）；
編碼、取樣率、幀率等不符才重新編碼那一部分。結果放在助手自己的暫存資料夾，不動原檔（NAS 的原檔還要歸檔、YouTube 的原檔另有清除流程）。
"""
from __future__ import annotations

import os
import re
import secrets
import stat
import subprocess
import time
from pathlib import Path

from company import CompanyFiles, completed_identity

PREP_DIR = "tbx-ig-prepare"
EXTENSIONS = (".mp4", ".mov")
MAX_MOOV = 32 * 1024 * 1024
RUN_TIMEOUT = 3600          # 重新編碼大檔可能很久
MAX_AGE = 86400             # 暫存超過一天就清掉（正常讀完就已刪）
MAX_BITRATE_KBPS = 25000
MAX_WIDTH = 1920
VIDEO_OK = ("h264", "hevc")
_BOX = re.compile(rb"^[\x20-\x7e]{4}$")


class PrepError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def prep_dir() -> Path:
    import tempfile
    return Path(tempfile.gettempdir()) / PREP_DIR


def purge(directory: Path | None = None, now: float | None = None) -> None:
    """助手啟動時清掉太舊的暫存檔。"""
    directory = directory or prep_dir()
    now = now if now is not None else time.time()
    try:
        for item in directory.iterdir():
            try:
                info = item.lstat()
                if stat.S_ISREG(info.st_mode) and now - info.st_mtime > MAX_AGE:
                    item.unlink()
            except OSError:
                pass
    except OSError:
        pass


# ---- 容器：moov 位置與 edit list ----
def top_boxes(path: Path) -> list[tuple[str, int, int]]:
    boxes = []
    with open(path, "rb") as file:
        size_total = os.fstat(file.fileno()).st_size
        offset = 0
        while offset + 8 <= size_total and len(boxes) < 64:
            file.seek(offset)
            head = file.read(16)
            if len(head) < 8:
                break
            size = int.from_bytes(head[:4], "big")
            kind = head[4:8]
            if size == 1 and len(head) >= 16:
                size = int.from_bytes(head[8:16], "big")
            elif size == 0:
                size = size_total - offset
            if size < 8 or not _BOX.match(kind):
                break
            boxes.append((kind.decode("ascii"), offset, size))
            offset += size
    return boxes


def container_problems(path: Path) -> list[str]:
    """['moov_last', 'edit_list'] 中有的項目；讀不出來就空（交給 ffmpeg 與 Instagram 自己判斷）。"""
    try:
        boxes = top_boxes(path)
    except OSError:
        return []
    moov = next((b for b in boxes if b[0] == "moov"), None)
    mdat = next((b for b in boxes if b[0] == "mdat"), None)
    if not moov or not any(b[0] == "ftyp" for b in boxes):
        return []
    out = []
    if mdat and moov[1] > mdat[1]:
        out.append("moov_last")
    if moov[2] <= MAX_MOOV:
        with open(path, "rb") as file:
            file.seek(moov[1])
            if b"elst" in file.read(moov[2]):
                out.append("edit_list")
    return out


# ---- 編碼：解析 ffmpeg -i 的輸出 ----
_VIDEO = re.compile(r"Video:\s*([\w-]+)[^\n]*?,\s*(yuv\w+|nv12|gray\w*|rgb\w*|bgr\w*|p010\w*)(?:\([^)]*\))?[^\n]*?,\s*(\d{2,5})x(\d{2,5})")
_FPS = re.compile(r"([\d.]+)\s*fps")
_AUDIO = re.compile(r"Audio:\s*([\w.-]+)[^\n]*?,\s*(\d+)\s*Hz,\s*([^,\n]+)")
_BITRATE = re.compile(r"bitrate:\s*(\d+)\s*kb/s")
_DURATION = re.compile(r"Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)")


def parse_streams(text: str) -> dict:
    info: dict = {}
    video = _VIDEO.search(text)
    if video:
        info["video"] = {"codec": video.group(1).lower(), "pix_fmt": video.group(2).lower(),
                         "width": int(video.group(3)), "height": int(video.group(4))}
        line = text[video.start():text.find("\n", video.start())]
        fps = _FPS.search(line)
        if fps:
            info["video"]["fps"] = float(fps.group(1))
    audio = _AUDIO.search(text)
    if audio:
        layout = audio.group(3).strip().lower()
        channels = 1 if layout.startswith("mono") else 2 if layout.startswith("stereo") else 0
        count = re.match(r"(\d+) channels", layout)
        if count:
            channels = int(count.group(1))
        info["audio"] = {"codec": audio.group(1).lower(), "rate": int(audio.group(2)), "channels": channels or 6}
    bitrate = _BITRATE.search(text)
    if bitrate:
        info["bitrate_kbps"] = int(bitrate.group(1))
    dur = _DURATION.search(text)
    if dur:
        info["duration"] = int(dur.group(1)) * 3600 + int(dur.group(2)) * 60 + float(dur.group(3))
    return info


def encoding_problems(info: dict) -> dict:
    """{'video': [...], 'audio': [...]}：要重新編碼的那一部分與原因。"""
    out = {"video": [], "audio": []}
    video = info.get("video")
    if video:
        if video["codec"] not in VIDEO_OK:
            out["video"].append(f"影片編碼 {video['codec']}")
        if not video["pix_fmt"].startswith("yuv420p"):
            out["video"].append(f"色度 {video['pix_fmt']}")
        if video["width"] > MAX_WIDTH:
            out["video"].append(f"寬度 {video['width']}")
        fps = video.get("fps")
        if fps and not 23 <= fps <= 60:
            out["video"].append(f"幀率 {fps:g}")
        if info.get("bitrate_kbps", 0) > MAX_BITRATE_KBPS:
            out["video"].append(f"位元率 {info['bitrate_kbps']}kb/s")
    audio = info.get("audio")
    if audio:
        if audio["codec"] != "aac":
            out["audio"].append(f"音訊編碼 {audio['codec']}")
        if audio["rate"] > 48000:
            out["audio"].append(f"取樣率 {audio['rate']}Hz")
        if audio["channels"] > 2:
            out["audio"].append(f"{audio['channels']} 聲道")
    return out


def build_command(ffmpeg: str, src: Path, dst: Path, info: dict, bad: dict, encoder: str = "libx264") -> list[str]:
    cmd = [ffmpeg, "-y", "-nostdin", "-v", "error", "-i", str(src), "-map", "0:v:0", "-map", "0:a:0?"]
    if bad["video"]:
        cmd += ["-c:v", encoder]
        if encoder == "libx264":
            cmd += ["-preset", "veryfast", "-crf", "20", "-profile:v", "high"]
        else:
            cmd += ["-b:v", "8M"]
        cmd += ["-pix_fmt", "yuv420p"]
        video = info.get("video", {})
        if video.get("width", 0) > MAX_WIDTH:
            cmd += ["-vf", f"scale='min({MAX_WIDTH},iw)':-2"]
        fps = video.get("fps")
        if fps and not 23 <= fps <= 60:
            cmd += ["-r", "30"]
        cmd += ["-maxrate", "20M", "-bufsize", "40M"]
    else:
        cmd += ["-c:v", "copy"]
    if bad["audio"]:
        cmd += ["-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2"]
    else:
        cmd += ["-c:a", "copy"]
    cmd += ["-movflags", "+faststart", "-use_editlist", "0", str(dst)]
    return cmd


def _run(cmd: list[str], timeout: int = RUN_TIMEOUT):
    from ytdlp import _popen_kwargs
    return subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout, **_popen_kwargs())


def prepare_ticket(files: CompanyFiles, ffmpeg: str, ticket: object, work: Path | None = None, run=_run) -> dict:
    """回 {ticket, changed, actions}：沒問題就是原票證；整理過就是指向暫存檔的新票證（網頁讀完後由助手自動刪除）。"""
    entry = files.entry(ticket)
    if not entry:
        raise PrepError("stale_ticket", "影片讀取期限已結束，請重新準備")
    path, identity, meta = entry
    if completed_identity(path.parent, path.name, EXTENSIONS) != identity:
        raise PrepError("changed", "影片已被改動或移走")
    container = container_problems(path)
    try:
        probe = run([ffmpeg, "-nostdin", "-hide_banner", "-i", str(path)], 120)
        info = parse_streams((probe.stderr or b"").decode("utf-8", "replace"))
    except (OSError, subprocess.SubprocessError) as exc:
        raise PrepError("no_ffmpeg", f"無法執行 ffmpeg：{exc}") from exc
    bad = encoding_problems(info)
    if not container and not bad["video"] and not bad["audio"]:
        return {"ticket": ticket, "changed": False, "actions": []}
    work = work or prep_dir()
    work.mkdir(parents=True, exist_ok=True)
    name = f"ig-{secrets.token_hex(8)}.mp4"
    dst = work / name
    encoders = ["libx264", "h264_videotoolbox"] if bad["video"] else ["libx264"]
    try:
        done = None
        for encoder in encoders:
            dst.unlink(missing_ok=True)
            done = run(build_command(ffmpeg, path, dst, info, bad, encoder))
            if done.returncode == 0 and dst.exists() and dst.stat().st_size > 0:
                break
        else:
            raise PrepError("prepare_failed", "整理影片格式失敗：" + ((done.stderr or b"").decode("utf-8", "replace").strip()[-200:] if done else ""))
        left = container_problems(dst)
        if left:
            raise PrepError("prepare_failed", "整理後仍不符合 Instagram 規格：" + "、".join(left))
        new_ticket = files.remember(work, name, completed_identity(work, name, EXTENSIONS), EXTENSIONS, meta={"temp": True})
        if not new_ticket:
            raise PrepError("prepare_failed", "整理後的影片無法讀取")
    except (OSError, subprocess.SubprocessError) as exc:
        dst.unlink(missing_ok=True)
        raise PrepError("prepare_failed", f"整理影片格式失敗：{exc}") from exc
    except PrepError:
        dst.unlink(missing_ok=True)
        raise
    actions = []
    if "moov_last" in container:
        actions.append("把影片資訊移到檔頭")
    if "edit_list" in container:
        actions.append("移除 edit list")
    actions += [f"重新編碼影片（{'、'.join(bad['video'])}）"] if bad["video"] else []
    actions += [f"重新編碼音訊（{'、'.join(bad['audio'])}）"] if bad["audio"] else []
    return {"ticket": new_ticket, "changed": True, "actions": actions}
