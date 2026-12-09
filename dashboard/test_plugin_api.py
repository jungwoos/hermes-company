"""Self-check for the approval protocol parsing. Run: python dashboard/test_plugin_api.py (Hermes venv)."""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import plugin_api as a  # noqa: E402

KO = {**a.DEFAULT_WORDS, "needs": "승인 필요", "none": ["없음", "-"], "waiting": "승인 대기",
      "approve": "승인", "done": "했어요", "self": "(나)", "note": "메모"}

with tempfile.TemporaryDirectory() as tmp:
    a._home = lambda: Path(tmp)
    ws = Path(tmp) / "profiles" / "co" / "workspace"
    ws.mkdir(parents=True)
    sl = ws / "STATUS_LINE.md"

    sl.write_text("t | dev | busy | next | Needs approval: ship it, pay (me)\n")
    assert a._status_line("co", a.DEFAULT_WORDS)["approvals"] == ["ship it", "pay (me)"]
    sl.write_text("t | dev | busy | next | Needs approval: none\n")
    assert a._status_line("co", a.DEFAULT_WORDS)["approvals"] == []
    sl.write_text("t | dev | 막힘: main 병합 승인 대기 | 다음\n")  # legacy 4-field line
    assert a._status_line("co", KO)["approvals"] == ["main 병합 승인 대기"]
    sl.write_text("t | dev | 진행 | 다음 | 승인 필요: 없음\n")
    assert a._status_line("co", KO)["approvals"] == []
    assert a._status_line(None, KO)["approvals"] == []

    (ws / "APPROVALS.md").write_text(
        "# header\n"
        "- [ ] 2026-12-03 07:38 | approve | ship it | note: only staging\n"
        "- [x] 2026-12-03 07:39 | done | pay (me) → ok\n"
        "- [ ] 2026-12-03 07:40 | 했어요 | 업로드(나)\n")
    assert a._sent("co", a.DEFAULT_WORDS) == [{"at": "2026-12-03 07:38", "kind": "approve", "item": "ship it", "note": "only staging"}]
    assert a._sent("co", KO) == [{"at": "2026-12-03 07:40", "kind": "done", "item": "업로드(나)", "note": ""}]
print("ok")


def test_split_items_keeps_parenthesised_commas_together():
    import importlib.util, pathlib
    spec = importlib.util.spec_from_file_location("pa_split", pathlib.Path(__file__).with_name("plugin_api.py"))
    pa = importlib.util.module_from_spec(spec); spec.loader.exec_module(pa)
    assert pa._split_items("A(1-2, Vercel Pro), B; C(x, y); D") == ["A(1-2, Vercel Pro)", "B", "C(x, y)", "D"]
