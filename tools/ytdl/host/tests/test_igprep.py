"""影片整理成 Instagram 收得下的格式（用真的 ffmpeg 產生樣本；沒有 ffmpeg 就跳過需要它的測試）。"""
import shutil
import subprocess
from pathlib import Path

import pytest

import igprep
from company import CompanyFiles, completed_identity
from igprep import PrepError, container_problems, encoding_problems, parse_streams, prepare_ticket
from test_host import new_host

FFMPEG = shutil.which("ffmpeg")
needs_ffmpeg = pytest.mark.skipif(not FFMPEG, reason="ffmpeg is not installed")


def make(path: Path, *extra: str, audio_rate=44100, vcodec="libx264", acodec="aac", size="640x360", fps=30):
    cmd = [FFMPEG, "-y", "-v", "error", "-f", "lavfi", "-i", f"testsrc=duration=2:size={size}:rate={fps}",
           "-f", "lavfi", "-i", f"sine=frequency=440:duration=2:sample_rate={audio_rate}",
           "-c:v", vcodec, "-pix_fmt", "yuv420p", "-c:a", acodec, *extra, str(path)]
    subprocess.run(cmd, check=True, capture_output=True)
    return path


def ticket_for(directory: Path, name: str, meta=None):
    files = CompanyFiles()
    return files, files.remember(directory, name, completed_identity(directory, name, igprep.EXTENSIONS), igprep.EXTENSIONS, meta=meta or {"nas": True})


def test_parse_streams_reads_codec_size_fps_and_audio():
    text = ("  Duration: 00:00:03.00, start: 0.000000, bitrate: 138 kb/s\n"
            "  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 640x360 [SAR 1:1 DAR 16:9], 56 kb/s, 30 fps, 30 tbr\n"
            "  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 69 kb/s (default)\n")
    info = parse_streams(text)
    assert info["video"] == {"codec": "h264", "pix_fmt": "yuv420p", "width": 640, "height": 360, "fps": 30.0}
    assert info["audio"] == {"codec": "aac", "rate": 48000, "channels": 2}
    assert info["bitrate_kbps"] == 138 and info["duration"] == 3.0
    assert encoding_problems(info) == {"video": [], "audio": []}


def test_encoding_problems_name_each_rule_from_the_official_spec():
    info = {"video": {"codec": "vp9", "pix_fmt": "yuv444p", "width": 3840, "height": 2160, "fps": 120.0}, "bitrate_kbps": 40000,
            "audio": {"codec": "opus", "rate": 96000, "channels": 6}}
    bad = encoding_problems(info)
    assert len(bad["video"]) == 5 and len(bad["audio"]) == 3


@needs_ffmpeg
def test_container_problems_sees_moov_last_and_edit_list_and_faststart_clears_them(tmp_path):
    src = make(tmp_path / "a.mp4")
    assert container_problems(src) == ["moov_last", "edit_list"]
    fixed = tmp_path / "b.mp4"
    subprocess.run([FFMPEG, "-y", "-v", "error", "-i", str(src), "-c", "copy", "-movflags", "+faststart", "-use_editlist", "0", str(fixed)], check=True)
    assert container_problems(fixed) == []


@needs_ffmpeg
def test_prepare_remuxes_without_reencoding_and_the_result_meets_the_container_rules(tmp_path):
    src = make(tmp_path / "in" / "a.mp4") if (tmp_path / "in").mkdir() is None else None
    files, ticket = ticket_for(tmp_path / "in", "a.mp4")
    out = prepare_ticket(files, FFMPEG, ticket, work=tmp_path / "work")
    assert out["changed"] is True and out["ticket"] != ticket
    assert out["actions"] == ["把影片資訊移到檔頭", "移除 edit list"]
    path, _, meta = files.entry(out["ticket"])
    assert meta == {"temp": True} and container_problems(path) == []
    assert src.exists() and container_problems(src) == ["moov_last", "edit_list"]      # 原檔不動
    info = parse_streams(subprocess.run([FFMPEG, "-hide_banner", "-i", str(path)], capture_output=True, text=True).stderr)
    assert info["video"]["codec"] == "h264" and info["audio"]["codec"] == "aac"        # 沒有重新編碼


@needs_ffmpeg
def test_prepare_leaves_a_compliant_file_alone(tmp_path):
    (tmp_path / "in").mkdir()
    src = make(tmp_path / "in" / "raw.mp4")
    good = tmp_path / "in" / "good.mp4"
    subprocess.run([FFMPEG, "-y", "-v", "error", "-i", str(src), "-c", "copy", "-movflags", "+faststart", "-use_editlist", "0", str(good)], check=True)
    files, ticket = ticket_for(tmp_path / "in", "good.mp4")
    assert prepare_ticket(files, FFMPEG, ticket, work=tmp_path / "work") == {"ticket": ticket, "changed": False, "actions": []}
    assert not (tmp_path / "work").exists()


@needs_ffmpeg
def test_prepare_reencodes_only_what_the_spec_rejects(tmp_path):
    (tmp_path / "in").mkdir()
    make(tmp_path / "in" / "odd.mp4", audio_rate=96000, acodec="libmp3lame", fps=12)
    files, ticket = ticket_for(tmp_path / "in", "odd.mp4")
    out = prepare_ticket(files, FFMPEG, ticket, work=tmp_path / "work")
    assert any("音訊" in a for a in out["actions"]) and any("幀率" in a for a in out["actions"])
    path = files.entry(out["ticket"])[0]
    info = parse_streams(subprocess.run([FFMPEG, "-hide_banner", "-i", str(path)], capture_output=True, text=True).stderr)
    assert info["audio"] == {"codec": "aac", "rate": 48000, "channels": 2}
    assert 23 <= info["video"]["fps"] <= 60 and info["video"]["codec"] == "h264"
    assert encoding_problems(info) == {"video": [], "audio": []} and container_problems(path) == []


def test_prepare_refuses_unknown_and_changed_files(tmp_path):
    (tmp_path / "in").mkdir()
    (tmp_path / "in" / "a.mp4").write_bytes(b"x" * 64)
    files, ticket = ticket_for(tmp_path / "in", "a.mp4")
    with pytest.raises(PrepError) as err:
        prepare_ticket(files, "ffmpeg", "0" * 32)
    assert err.value.code == "stale_ticket"
    (tmp_path / "in" / "a.mp4").write_bytes(b"y" * 99)
    with pytest.raises(PrepError) as err:
        prepare_ticket(files, "ffmpeg", ticket)
    assert err.value.code == "changed"


def test_purge_removes_only_old_files(tmp_path):
    old, new = tmp_path / "old.mp4", tmp_path / "new.mp4"
    old.write_bytes(b"1"); new.write_bytes(b"2")
    import os, time
    os.utime(old, (time.time() - 2 * 86400,) * 2)
    igprep.purge(tmp_path)
    assert not old.exists() and new.exists()


@needs_ffmpeg
def test_host_ig_prepare_hands_out_a_ticket_that_is_deleted_after_the_last_read(tmp_path, monkeypatch):
    h, events = new_host(tmp_path)
    (tmp_path / "in").mkdir()
    make(tmp_path / "in" / "a.mp4")
    files, ticket = ticket_for(tmp_path / "in", "a.mp4")
    h.runner.company_files = files
    monkeypatch.setattr(igprep, "prep_dir", lambda: tmp_path / "work")
    import host as host_mod
    monkeypatch.setattr("transcode.ffmpeg_path", lambda engine: FFMPEG)
    h.handle({"type": "ig_prepare", "ticket": ticket, "reqId": 1})
    h.wait(60)
    done = events[-1]
    assert done["type"] == "ig_prepare_result" and done["changed"] is True and "ticket" in done
    path = files.entry(done["ticket"])[0]
    size = path.stat().st_size
    h.handle({"type": "company_file_read", "ticket": done["ticket"], "offset": 0, "length": size, "reqId": 2})
    h.wait()
    assert events[-1]["type"] == "company_file_read_result"
    assert not path.exists() and files.entry(done["ticket"]) is None
