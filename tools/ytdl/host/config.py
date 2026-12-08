"""Persisted user settings (currently only the output folder)."""
from __future__ import annotations

import json
import os
from pathlib import Path


OLD_SUBFOLDER = "YT下載"  # the default up to 0.7.8
OLD_ARCHIVE = ".ytdl-archive.json"  # equals jobs.Archive.FILENAME (a test enforces it)
EXT_FOLDER = "toolbox-ext"  # the extension installers put the extension in Documents/toolbox-ext (shell/config.js EXT_FOLDER)
VIDEO_FOLDER = "ytdownload"  # default output, inside the extension folder; the installers keep it on reinstall


def documents_dir() -> Path:
    """The user's Documents folder; on Windows the real one (it may be redirected, e.g. to OneDrive), as the installer uses."""
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            from uuid import UUID
            guid = (ctypes.c_byte * 16).from_buffer_copy(UUID("FDD39AD0-238F-46AF-ADB4-6C85480369C7").bytes_le)
            out = ctypes.c_wchar_p()
            if ctypes.windll.shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(out)) == 0:
                try:
                    if out.value:
                        return Path(out.value)
                finally:
                    ctypes.windll.ole32.CoTaskMemFree(out)
        except (OSError, AttributeError, ValueError):
            pass
    return Path.home() / "Documents"


class ConfigStore:
    def __init__(self, path: Path):
        self.path = Path(path)

    def _load(self) -> dict:
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        return data if isinstance(data, dict) else {}

    @property
    def output_dir(self) -> Path:
        value = self._load().get("outputDir")
        if isinstance(value, str) and value.strip():
            return Path(value)
        old = Path.home() / "Downloads" / OLD_SUBFOLDER
        # whoever already downloaded there keeps that folder: its archive is what stops everything coming down again
        if (old / OLD_ARCHIVE).is_file():
            return old
        return documents_dir() / EXT_FOLDER / VIDEO_FOLDER  # 2026-12-08: was Downloads itself

    def set_output_dir(self, value: object) -> Path:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("output directory must be a non-empty string")
        target = Path(value.strip()).expanduser()
        target.mkdir(parents=True, exist_ok=True)
        data = self._load()
        data["outputDir"] = str(target)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_name(self.path.name + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, self.path)
        return target
