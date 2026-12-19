"""上傳完成後清掉助手自己下載的影片與封面。"""
import pytest

from company import CleanupError, CompanyFiles, cleanup_download, completed_identity
from covers import save_cover
from test_host import new_host

VID = "abcdefghijk"
JPEG = b"\xff\xd8\xff\xe0cover"


def downloaded(tmp_path, meta=True, name="影片.mp4"):
    out = tmp_path / "dl"
    out.mkdir()
    (out / name).write_bytes(b"video")
    files = CompanyFiles()
    ticket = files.remember(out, name, completed_identity(out, name), meta={"download": VID} if meta else None)
    return out, files, ticket


def test_cleanup_deletes_the_download_and_its_cover_and_nothing_else(tmp_path):
    out, files, ticket = downloaded(tmp_path)
    cover = save_cover(out, VID, "標題很長的影片", JPEG)
    (out / "別支.mp4").write_bytes(b"other")
    other = save_cover(out, "zzzzzzzzzzz", "別支標題", JPEG)
    result = cleanup_download(files, ticket)
    assert result["removed"] == ["影片.mp4", cover.name]
    assert not (out / "影片.mp4").exists() and not cover.exists()
    assert (out / "別支.mp4").exists() and other.exists()
    with pytest.raises(CleanupError) as err:        # 票證用過就失效，不會再刪
        cleanup_download(files, ticket)
    assert err.value.code == "stale_ticket"


def test_cleanup_without_a_cover_only_removes_the_video(tmp_path):
    out, files, ticket = downloaded(tmp_path)
    assert cleanup_download(files, ticket)["removed"] == ["影片.mp4"]


def test_cleanup_refuses_tickets_that_are_not_our_downloads(tmp_path):
    out, files, ticket = downloaded(tmp_path, meta=False)      # 例如 NAS 列出的影片
    with pytest.raises(CleanupError) as err:
        cleanup_download(files, ticket)
    assert err.value.code == "bad_request"
    assert (out / "影片.mp4").exists()
    with pytest.raises(CleanupError) as err:
        cleanup_download(files, "0" * 32)
    assert err.value.code == "stale_ticket"


def test_cleanup_leaves_a_file_that_changed_since_the_download(tmp_path):
    out, files, ticket = downloaded(tmp_path)
    (out / "影片.mp4").write_bytes(b"edited by someone, longer")
    with pytest.raises(CleanupError) as err:
        cleanup_download(files, ticket)
    assert err.value.code == "download_changed"
    assert (out / "影片.mp4").read_bytes() == b"edited by someone, longer"


def test_cleanup_ignores_a_registry_name_that_points_outside_the_folder(tmp_path):
    out, files, ticket = downloaded(tmp_path)
    outside = tmp_path / "keep.jpg"
    outside.write_bytes(JPEG)
    (out / ".ytdl-covers.json").write_text('{"%s": "../keep.jpg"}' % VID, encoding="utf-8")
    assert cleanup_download(files, ticket)["removed"] == ["影片.mp4"]
    assert outside.exists()


def test_host_company_cleanup_replies_with_names_only(tmp_path):
    h, events = new_host(tmp_path)
    out, files, ticket = downloaded(tmp_path)
    h.runner.company_files = files
    h.handle({"type": "company_cleanup", "ticket": ticket, "reqId": 5})
    h.wait()
    assert events[-1] == {"type": "company_cleanup_result", "reqId": 5, "removed": ["影片.mp4"]}
    h.handle({"type": "company_cleanup", "ticket": ticket})
    h.wait()
    assert events[-1]["code"] == "stale_ticket" and str(tmp_path) not in events[-1]["message"]
