"""NAS 資料夾：組路徑、影片與同名 txt 配對、txt 解碼、票證讀取。"""
import pytest

from company import CompanyFiles
from host import Host
from nas import NasError, decode_text, folder_for, match_key, scan_folder
from test_host import new_host

VIDEO = "Reels_橘白浪貓熱情「哈囉」打招呼　「超標準發音」可愛爆擊"
NOTE = "備註_Reels_橘白浪貓熱情_哈囉_打招呼_超標準發音_可愛爆擊"


def make_day(tmp_path, month=12, day=19, period="午間"):
    folder = tmp_path / f"{month}月" / f"{month:02d}{day:02d}{period}" / "網新自製純影" / "TO社群"
    folder.mkdir(parents=True)
    return folder


def test_folder_for_pads_day_and_month_code_but_not_month_folder(tmp_path):
    assert folder_for(str(tmp_path), 12, 19, "午間") == tmp_path / "12月" / "1219午間" / "網新自製純影" / "TO社群"
    assert folder_for(str(tmp_path) + "/", 1, 5, "晚間") == tmp_path / "1月" / "0105晚間" / "網新自製純影" / "TO社群"


@pytest.mark.parametrize("root,month,day,period", [
    ("relative/path", 12, 19, "午間"),
    ("", 12, 19, "午間"),
    (None, 12, 19, "午間"),
    ("/a/../b", 12, 19, "午間"),
    ("/a\x00b", 12, 19, "午間"),
    ("/" + "a" * 500, 12, 19, "午間"),
    ("/data", 13, 19, "午間"),
    ("/data", 12, 0, "午間"),
    ("/data", True, 19, "午間"),
    ("/data", 12, "19", "午間"),
    ("/data", 12, 19, "夜間"),
    ("/data", 12, 19, "../晚間"),
])
def test_folder_for_rejects_anything_the_page_could_use_to_walk_elsewhere(root, month, day, period):
    with pytest.raises(NasError) as err:
        folder_for(root, month, day, period)
    assert err.value.code == "bad_request"


def test_match_key_pairs_the_real_video_and_note_names():
    assert match_key(VIDEO + ".mp4") == match_key(NOTE + ".txt")
    assert match_key(NOTE + ".txt") == "reels_橘白浪貓熱情_哈囉_打招呼_超標準發音_可愛爆擊"
    assert match_key("A  B.MP4") == match_key("a_b.txt")
    assert match_key("備註_甲.txt") == match_key("甲.mp4")


def test_decode_text_prefers_utf8_drops_bom_and_collapses_lines():
    assert decode_text("影音授權：Threads／ronronnerhp".encode("utf-8")) == "影音授權：Threads／ronronnerhp"
    assert decode_text(b"\xef\xbb\xbf" + "授權".encode("utf-8")) == "授權"
    assert decode_text("甲\r\n\r\n 乙 \n丙\n".encode("utf-8")) == "甲 乙 丙"
    assert decode_text("影音授權：民眾".encode("big5")) == "影音授權：民眾"
    assert decode_text(b"   \r\n") == ""


def test_scan_pairs_each_video_with_its_own_note(tmp_path):
    folder = make_day(tmp_path)
    (folder / (VIDEO + ".mp4")).write_bytes(b"a" * 5)
    (folder / (NOTE + ".txt")).write_text("影音授權：Threads／ronronnerhp", encoding="utf-8")
    (folder / "第二支.MOV").write_bytes(b"b" * 7)
    (folder / "備註_第二支.txt").write_bytes("影音授權：民眾".encode("big5"))
    (folder / "沒有備註.mp4").write_bytes(b"c")
    (folder / "與影片無關.txt").write_text("不會出現", encoding="utf-8")
    (folder / "封面.jpg").write_bytes(b"x")
    (folder / "._隱藏.mp4").write_bytes(b"x")
    (folder / "資料夾.mp4").mkdir()

    result = scan_folder(CompanyFiles(), str(tmp_path), 12, 19, "午間")
    by_name = {item["name"]: item for item in result["items"]}

    assert result["folder"].endswith("TO社群")
    assert sorted(by_name) == sorted([VIDEO + ".mp4", "第二支.MOV", "沒有備註.mp4"])
    first = by_name[VIDEO + ".mp4"]
    assert (first["size"], first["license"], first["licenseFile"]) == (5, "影音授權：Threads／ronronnerhp", NOTE + ".txt")
    assert by_name["第二支.MOV"]["license"] == "影音授權：民眾"
    assert by_name["沒有備註.mp4"]["license"] is None and by_name["沒有備註.mp4"]["licenseNote"] is None
    assert all(len(item["ticket"]) == 32 and item["mtime"] > 0 for item in result["items"])


def test_scan_pairs_note_and_video_even_when_prefixes_differ(tmp_path):
    folder = make_day(tmp_path)
    (folder / "Reels_寶寶爬行比賽離終點差1步.mp4").write_bytes(b"1")
    (folder / "寶寶爬行比賽離終點差1步.txt").write_text("授權：甲", encoding="utf-8")        # txt 沒有 Reels_ 前綴
    (folder / "小朋友雨天騎車摔進水溝.mp4").write_bytes(b"2")
    (folder / "備註_Reels_小朋友雨天騎車摔進水溝.txt").write_text("授權：乙", encoding="utf-8")  # txt 前綴比影片多
    (folder / "Shorts_沈玉琳迎生日.mp4").write_bytes(b"3")
    (folder / "1224_沈玉琳迎生日.txt").write_text("授權：丙", encoding="utf-8")                  # 兩邊前綴完全不同
    (folder / "Reels_甲乙.mp4").write_bytes(b"4")
    (folder / "甲乙.txt").write_text("太短不配", encoding="utf-8")                              # 較短那段不到 4 字
    (folder / "寶寶爬行比賽.mp4").write_bytes(b"5")                                              # 只是前半段相同，不是尾段
    items = {item["name"]: item for item in scan_folder(CompanyFiles(), str(tmp_path), 12, 19, "午間")["items"]}

    assert items["Reels_寶寶爬行比賽離終點差1步.mp4"]["license"] == "授權：甲"
    assert items["Reels_寶寶爬行比賽離終點差1步.mp4"]["licenseFile"] == "寶寶爬行比賽離終點差1步.txt"
    assert items["小朋友雨天騎車摔進水溝.mp4"]["license"] == "授權：乙"
    assert items["Shorts_沈玉琳迎生日.mp4"]["license"] == "授權：丙"
    assert items["Reels_甲乙.mp4"]["license"] is None and items["Reels_甲乙.mp4"]["licenseNote"] is None
    assert items["寶寶爬行比賽.mp4"]["license"] is None and items["寶寶爬行比賽.mp4"]["licenseNote"] is None


def test_scan_prefers_exact_name_and_does_not_guess_when_one_note_fits_two_videos(tmp_path):
    folder = make_day(tmp_path)
    (folder / "Reels_同一支影片的名字.mp4").write_bytes(b"1")
    (folder / "同一支影片的名字.mov").write_bytes(b"2")           # 去掉前綴後同名：一個 txt 對到兩支
    (folder / "同一支影片的名字.txt").write_text("授權", encoding="utf-8")
    (folder / "另一支很長的影片名稱.mp4").write_bytes(b"3")
    (folder / "另一支很長的影片名稱.txt").write_text("精確", encoding="utf-8")
    (folder / "Reels_另一支很長的影片名稱.txt").write_text("前綴版", encoding="utf-8")   # 有精確同名時不再看前綴版
    items = {item["name"]: item for item in scan_folder(CompanyFiles(), str(tmp_path), 12, 19, "午間")["items"]}

    assert items["Reels_同一支影片的名字.mp4"]["licenseNote"] == "name_conflict"
    assert items["同一支影片的名字.mov"]["licenseNote"] == "name_conflict"
    assert items["另一支很長的影片名稱.mp4"]["license"] == "精確"


def test_scan_does_not_guess_when_pairing_is_ambiguous_or_unreadable(tmp_path):
    folder = make_day(tmp_path)
    (folder / "甲.mp4").write_bytes(b"1")
    (folder / "甲 .mov").write_bytes(b"2")           # 與「甲.mp4」比對鍵相同
    (folder / "備註_甲.txt").write_text("授權甲", encoding="utf-8")
    (folder / "乙.mp4").write_bytes(b"3")
    (folder / "乙.txt").write_text("授權一", encoding="utf-8")
    (folder / "備註_乙.txt").write_text("授權二", encoding="utf-8")  # 同一支影片對到兩個 txt
    (folder / "丙.mp4").write_bytes(b"4")
    (folder / "丙.txt").write_bytes(b"\xff\xfe\x00\x01" * 10)       # 兩種編碼都讀不通
    (folder / "丁.mp4").write_bytes(b"5")
    (folder / "丁.txt").write_text("x" * (64 * 1024 + 1), encoding="utf-8")

    items = {item["name"]: item for item in scan_folder(CompanyFiles(), str(tmp_path), 12, 19, "午間")["items"]}

    assert items["甲.mp4"]["license"] is None and items["甲.mp4"]["licenseNote"] == "name_conflict"
    assert items["甲 .mov"]["license"] is None and items["甲 .mov"]["licenseNote"] == "name_conflict"
    assert items["乙.mp4"]["license"] is None and items["乙.mp4"]["licenseNote"] == "many_notes"
    assert items["丙.mp4"]["license"] is None and items["丙.mp4"]["licenseNote"] == "unreadable"
    assert items["丁.mp4"]["license"] is None and items["丁.mp4"]["licenseNote"] == "unreadable"


def test_scan_reports_missing_folder_empty_folder_and_no_access(tmp_path, monkeypatch):
    with pytest.raises(NasError) as err:
        scan_folder(CompanyFiles(), str(tmp_path), 12, 19, "午間")
    assert err.value.code == "nas_folder_missing"

    make_day(tmp_path)
    assert scan_folder(CompanyFiles(), str(tmp_path), 12, 19, "午間")["items"] == []

    import nas
    monkeypatch.setattr(nas.os, "scandir", lambda _p: (_ for _ in ()).throw(PermissionError(13, "denied")))
    with pytest.raises(NasError) as err:
        scan_folder(CompanyFiles(), str(tmp_path), 12, 19, "午間")
    assert err.value.code == "nas_no_access"


def test_scan_caps_the_listing(tmp_path):
    folder = make_day(tmp_path)
    for i in range(60):
        (folder / f"v{i:02d}.mp4").write_bytes(b"x")
    result = scan_folder(CompanyFiles(), str(tmp_path), 12, 19, "午間")
    assert len(result["items"]) == 50 and result["truncated"] is True


def test_host_nas_list_hands_out_tickets_that_read_the_listed_video_only(tmp_path):
    h, events = new_host(tmp_path)
    folder = make_day(tmp_path / "nas")
    (folder / "片.mov").write_bytes(b"movie-bytes")
    (folder / "備註_片.txt").write_text("影音授權：測試", encoding="utf-8")
    (tmp_path / "secret.mp4").write_bytes(b"nope")

    h.handle({"type": "nas_list", "root": str(tmp_path / "nas"), "month": 12, "day": 19, "period": "午間", "reqId": 9})
    h.wait()
    reply = events[-1]
    assert reply["type"] == "nas_list_result" and reply["reqId"] == 9
    item = reply["items"][0]
    assert (item["name"], item["license"]) == ("片.mov", "影音授權：測試")

    h.handle({"type": "company_file_info", "ticket": item["ticket"]})
    assert events[-1] == {"type": "company_file_info_result", "name": "片.mov", "size": 11}
    h.handle({"type": "company_file_read", "ticket": item["ticket"], "offset": 6, "length": 5})
    import base64
    assert base64.b64decode(events[-1]["data"]) == b"bytes"


def test_host_nas_list_errors_carry_a_code_and_no_local_path(tmp_path):
    h, events = new_host(tmp_path)
    h.handle({"type": "nas_list", "root": str(tmp_path / "missing"), "month": 12, "day": 19, "period": "午間"})
    h.wait()
    assert events[-1]["type"] == "error" and events[-1]["code"] == "nas_folder_missing"
    assert str(tmp_path) not in events[-1]["message"]
    h.handle({"type": "nas_list", "root": "relative", "month": 12, "day": 19, "period": "午間"})
    h.wait()
    assert events[-1]["code"] == "bad_request"


# ---- 路徑大小寫不拘 ----
def test_scan_finds_folders_whatever_their_letter_case(tmp_path):
    folder = tmp_path / "12月" / "1219午間" / "網新自製純影" / "to社群"   # 小寫 to社群
    folder.mkdir(parents=True)
    (folder / "甲.mp4").write_bytes(b"1")
    result = scan_folder(CompanyFiles(), str(tmp_path), 12, 19, "午間")
    assert [item["name"] for item in result["items"]] == ["甲.mp4"]

    other = tmp_path / "1月" / "0105晚間" / "網新自製純影" / "TO社群"
    other.mkdir(parents=True)
    (tmp_path / "1月").rename(tmp_path / "1月_x")
    with pytest.raises(NasError) as err:
        scan_folder(CompanyFiles(), str(tmp_path), 1, 5, "晚間")
    assert err.value.code == "nas_folder_missing"


# ---- 上傳完成後搬到同一個 TO社群 資料夾裡的「已傳」 ----
def listed(tmp_path, **kw):
    folder = make_day(tmp_path)
    (folder / "甲.mp4").write_bytes(b"video-a")
    (folder / "備註_甲.txt").write_text("影音授權：甲", encoding="utf-8")
    (folder / "乙.mp4").write_bytes(b"video-b")
    (folder / "備註_乙.txt").write_text("影音授權：乙", encoding="utf-8")
    files = CompanyFiles()
    result = scan_folder(files, str(tmp_path), 12, 19, "午間")
    return folder, files, {item["name"]: item for item in result["items"]}


def test_archive_moves_the_video_and_its_note_into_a_new_sent_folder(tmp_path):
    from nas import archive_ticket
    folder, files, items = listed(tmp_path)
    out = archive_ticket(files, items["甲.mp4"]["ticket"])
    sent = folder / "已傳"          # 和影片同一層
    assert out["moved"] == ["甲.mp4", "備註_甲.txt"]
    assert sorted(p.name for p in sent.iterdir()) == sorted(["備註_甲.txt", "甲.mp4"])
    assert (sent / "甲.mp4").read_bytes() == b"video-a"
    assert sorted(p.name for p in folder.iterdir() if p.is_file()) == sorted(["備註_乙.txt", "乙.mp4"])   # 另一支不動
    with pytest.raises(NasError) as err:                                           # 票證用過就失效
        archive_ticket(files, items["甲.mp4"]["ticket"])
    assert err.value.code == "stale_ticket"


def test_archive_reuses_existing_folders_in_any_letter_case_and_moves_a_video_without_note(tmp_path):
    from nas import archive_ticket
    folder, files, items = listed(tmp_path)
    existing = folder / "已傳"        # 使用者的資料夾本來就有「已傳」
    existing.mkdir()
    (folder / "備註_乙.txt").unlink()
    archive_ticket(files, items["乙.mp4"]["ticket"])
    assert [p.name for p in existing.iterdir()] == ["乙.mp4"]
    assert [p.name for p in folder.iterdir() if p.is_dir()] == ["已傳"]   # 沒有另外建資料夾


def test_archive_never_overwrites_and_moves_nothing_when_a_name_is_taken(tmp_path):
    from nas import archive_ticket
    folder, files, items = listed(tmp_path)
    sent = folder / "已傳"
    sent.mkdir()
    (sent / "備註_甲.txt").write_text("舊的", encoding="utf-8")
    with pytest.raises(NasError) as err:
        archive_ticket(files, items["甲.mp4"]["ticket"])
    assert err.value.code == "nas_dest_exists"
    assert (folder / "甲.mp4").exists() and (folder / "備註_甲.txt").exists()
    assert (sent / "備註_甲.txt").read_text(encoding="utf-8") == "舊的"


def test_archive_refuses_a_changed_video_a_missing_ticket_and_tickets_from_other_places(tmp_path):
    from nas import archive_ticket
    folder, files, items = listed(tmp_path)
    (folder / "甲.mp4").write_bytes(b"edited after listing")
    with pytest.raises(NasError) as err:
        archive_ticket(files, items["甲.mp4"]["ticket"])
    assert err.value.code == "nas_changed"
    assert (folder / "甲.mp4").exists()
    with pytest.raises(NasError) as err:
        archive_ticket(files, "0" * 32)
    assert err.value.code == "stale_ticket"
    # 下載助手自己下載的影片（不是從 NAS 列出的）不能被搬
    elsewhere = tmp_path / "下載"
    elsewhere.mkdir()
    (elsewhere / "x.mp4").write_bytes(b"x")
    from company import completed_identity
    ticket = files.remember(elsewhere, "x.mp4", completed_identity(elsewhere, "x.mp4"))
    with pytest.raises(NasError) as err:
        archive_ticket(files, ticket)
    assert err.value.code == "stale_ticket"
    assert (elsewhere / "x.mp4").exists()


def test_host_nas_archive_replies_with_what_moved_and_no_local_path(tmp_path):
    h, events = new_host(tmp_path)
    folder = make_day(tmp_path / "nas")
    (folder / "片.mov").write_bytes(b"movie")
    (folder / "備註_片.txt").write_text("影音授權：測試", encoding="utf-8")
    h.handle({"type": "nas_list", "root": str(tmp_path / "nas"), "month": 12, "day": 19, "period": "午間"})
    h.wait()
    ticket = events[-1]["items"][0]["ticket"]
    h.handle({"type": "nas_archive", "ticket": ticket, "reqId": 3})
    h.wait()
    assert events[-1] == {"type": "nas_archive_result", "reqId": 3, "moved": ["片.mov", "備註_片.txt"], "to": "已傳"}
    h.handle({"type": "nas_archive", "ticket": ticket})
    h.wait()
    assert events[-1]["code"] == "stale_ticket" and str(tmp_path) not in events[-1]["message"]


def test_parse_duration_reads_ffmpegs_duration_line():
    from nas import parse_duration
    assert parse_duration("  Duration: 00:00:31.04, start: 0.0, bitrate: 2000 kb/s") == 31
    assert parse_duration("  Duration: 01:02:03.50, start") == 3724
    assert parse_duration("Duration: N/A") is None and parse_duration("") is None


def test_file_info_returns_duration_and_a_small_jpeg_and_skips_what_it_cannot_read(tmp_path):
    from types import SimpleNamespace
    from nas import file_info
    folder, files, items = listed(tmp_path)
    ticket = items["甲.mp4"]["ticket"]
    jpeg = b"\xff\xd8\xff\xe0frame"
    calls = []

    def fake(cmd, binary):
        calls.append(cmd)
        if "-frames:v" in cmd:
            return SimpleNamespace(returncode=0, stdout=jpeg, stderr=b"")
        return SimpleNamespace(returncode=1, stdout=b"", stderr="Duration: 00:00:31.04, start".encode())

    out = file_info(files, "ffmpeg", ticket, run=fake)
    assert out["duration"] == 31 and out["thumb"] == __import__("base64").b64encode(jpeg).decode()
    assert str(folder / "甲.mp4") in calls[0]
    # 沒有 ffmpeg：不報錯，只是沒有欄位
    def missing(cmd, binary):
        raise FileNotFoundError("ffmpeg")
    assert file_info(files, "ffmpeg", ticket, run=missing) == {}
    with pytest.raises(NasError) as err:
        file_info(files, "ffmpeg", "0" * 32, run=fake)
    assert err.value.code == "stale_ticket"
