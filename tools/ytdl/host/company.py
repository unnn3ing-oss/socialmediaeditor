"""YouTube list URLs and temporary access to files completed by the downloader."""
from __future__ import annotations

import os
import re
import secrets
import stat
import threading
from collections import OrderedDict
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from security import ALLOWED_HOSTS, VIDEO_ID, is_allowed_url


_CHANNEL = re.compile(r"/(?:@[^/]+|(?:channel|c|user)/[^/]+)(?P<tab>/(?:videos|shorts|streams))?")
_PLAYLIST_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
_TICKET = re.compile(r"[a-f0-9]{32}")
MAX_CHUNK = 512 * 1024  # The base64 reply must fit Chrome's native message limit.
MAX_TICKETS = 200


def _youtube_url(url: object):
    if not is_allowed_url(url):
        return None
    parts = urlsplit(url.strip())
    return parts if parts.hostname in ALLOWED_HOSTS and parts.hostname != "youtu.be" else None


def list_url(url: object) -> str | None:
    parts = _youtube_url(url)
    if not parts:
        return None
    path = parts.path.rstrip("/")
    channel = _CHANNEL.fullmatch(path)
    if channel:
        return "https://www.youtube.com" + path + ("" if channel.group("tab") else "/videos")
    if path == "/playlist":
        ids = parse_qs(parts.query).get("list", [])
        if len(ids) == 1 and _PLAYLIST_ID.fullmatch(ids[0]):
            return "https://www.youtube.com/playlist?list=" + ids[0]
    return None


def video_id(url: object) -> str | None:
    parts = _youtube_url(url)
    if parts and parts.path == "/watch":
        ids = parse_qs(parts.query).get("v", [])
        if len(ids) == 1 and VIDEO_ID.fullmatch(ids[0]):
            return ids[0]
    return None


# ctime is left out: it moves on metadata changes alone (macOS extended attributes from iCloud Drive syncing
# Documents, Spotlight, Finder tags), which made finished downloads read as "changed". Content changes move mtime/size.
IDENTITY_LEN = 4


def _identity(info: os.stat_result) -> tuple:
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns


def _completed_file(directory: Path, name: str, extensions: tuple = (".mp4",)):
    if "/" in name or "\\" in name or not name.lower().endswith(extensions):
        return None, None
    try:
        path = directory.resolve(strict=True) / name
        info = path.lstat()
    except (OSError, ValueError):
        return None, None
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size < 1:
        return None, None
    return path, _identity(info)


def completed_identity(directory: Path, name: str, extensions: tuple = (".mp4",)) -> tuple | None:
    return _completed_file(directory, name, extensions)[1]


class CompanyFiles:
    def __init__(self):
        self._files = OrderedDict()
        self._meta = {}
        self._lock = threading.Lock()

    def remember(self, directory: Path, name: str, expected: tuple, extensions: tuple = (".mp4",), meta: dict | None = None) -> str | None:
        path, identity = _completed_file(directory, name, extensions)
        if not path or expected != identity:
            return None
        ticket = secrets.token_hex(16)
        with self._lock:
            self._files[ticket] = (path, identity)
            if meta:
                self._meta[ticket] = dict(meta)
            if len(self._files) > MAX_TICKETS:
                old, _ = self._files.popitem(last=False)
                self._meta.pop(old, None)
        return ticket

    def entry(self, ticket: object):
        """(path, identity, meta) of a remembered file, or None."""
        if not isinstance(ticket, str) or not _TICKET.fullmatch(ticket):
            return None
        with self._lock:
            found = self._files.get(ticket)
            return (*found, dict(self._meta.get(ticket, {}))) if found else None

    def set_meta(self, ticket: str, meta: dict) -> None:
        with self._lock:
            if ticket in self._files:
                self._meta[ticket] = dict(meta)

    def forget(self, ticket: str) -> None:
        with self._lock:
            self._files.pop(ticket, None)
            self._meta.pop(ticket, None)

    @contextmanager
    def open(self, ticket: object):
        if not isinstance(ticket, str) or not _TICKET.fullmatch(ticket):
            raise ValueError("invalid transfer ticket")
        with self._lock:
            entry = self._files.get(ticket)
            if entry:
                self._files.move_to_end(ticket)
        if not entry:
            raise ValueError("unknown transfer ticket")
        path, expected = entry
        if path.parent.resolve(strict=True) != path.parent:
            raise ValueError("transfer folder has moved")
        flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
        before = path.lstat()
        if not stat.S_ISREG(before.st_mode) or before.st_nlink != 1 or _identity(before) != expected:
            raise ValueError("transfer file changed")
        with os.fdopen(os.open(path, flags), "rb") as file:
            if _identity(os.fstat(file.fileno())) != expected:
                raise ValueError("transfer file changed")
            yield path.name, before.st_size, file
            if _identity(os.fstat(file.fileno())) != expected:
                raise ValueError("transfer file changed")


class CleanupError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def cleanup_download(files: "CompanyFiles", ticket: object) -> dict:
    """After the video has been uploaded, delete the file this helper downloaded and the cover saved next to it.

    Only a ticket made for a download of ours (not one listed from a NAS folder) is accepted, the file must still be the
    one that was downloaded (same identity), and only that file and the registered cover of the same video are removed."""
    from covers import forget_cover  # imported here: covers is not needed by anything else in this module

    entry = files.entry(ticket)
    if not entry:
        raise CleanupError("stale_ticket", "影片讀取期限已結束，無法清除")
    path, identity, meta = entry
    video = meta.get("download")
    if not isinstance(video, str) or not video:
        raise CleanupError("bad_request", "這支影片不是助手下載的，不會清除")
    current_path, current = _completed_file(path.parent, path.name)
    if current is None or current != identity:
        raise CleanupError("download_changed", "下載的檔案已被改動或移走，不自動清除")
    removed = []
    try:
        current_path.unlink()
        removed.append(path.name)
    except OSError as exc:
        raise CleanupError("cleanup_failed", f"無法刪除下載的影片：{exc}") from exc
    files.forget(ticket)
    try:
        cover = forget_cover(path.parent, video)
    except OSError:
        cover = None
    if cover:
        removed.append(cover)
    return {"removed": removed}
