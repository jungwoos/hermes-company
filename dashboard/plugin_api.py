"""Company backend: GET /overview, GET /detail, POST /approve (under /api/plugins/company/).

overview (read-only) gathers kanban boards, worker profiles, coordinator STATUS_LINEs and cron history
into one JSON the Desktop page and other clients draw.

Projects come from the `projects_file` setting (YAML list with slug/name/board/coordinator/path),
or, when it is empty, from every non-archived kanban board. A project with a `coordinator` profile
gets the optional approval flow:
  - the coordinator writes `<profile>/workspace/STATUS_LINE.md`, last line
    `time | stage | state | next | <needs> a, b` (words set by `approval_words`);
  - approve appends `- [ ] time | <approve|done> | item | <note>: ...` to `workspace/APPROVALS.md`
    and runs the coordinator's cron job once; the coordinator marks the line `- [x]` when handled;
  - detail shows the `## <item>` section of `workspace/NEEDS.md` plus the PRs, cards and docs it names.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import subprocess
import time
from contextlib import closing
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter, HTTPException
from ruamel.yaml import YAML  # what Hermes itself parses YAML with; the gateway has no PyYAML

router = APIRouter()

PLUGIN_ID = "company"
DEFAULT_WORDS = {
    "needs": "Needs approval",   # 5th STATUS_LINE field prefix
    "none": ["none", "-"],       # 5th field values meaning "nothing"
    "waiting": "awaiting approval",  # 4-field lines: state containing this is one approval item
    "approve": "approve",
    "done": "done",              # for items the owner does by hand
    "self": "(me)",              # items containing this get "done" instead of "approve"
    "note": "note",
}
FAIL = ("crashed", "failed", "timed_out", "error", "gave_up")


def _home() -> Path:
    try:
        from hermes_constants import get_default_hermes_root
        return Path(get_default_hermes_root())
    except Exception:  # older Hermes
        return Path(os.environ.get("HERMES_HOME") or Path.home() / ".hermes")


def _yaml(path: Path) -> dict:
    try:
        return YAML(typ="safe").load(path.read_text(encoding="utf-8")) or {}
    except Exception:  # missing file or broken YAML reads as empty
        return {}


def _settings() -> dict:
    cfg = _yaml(_home() / "config.yaml")
    s = ((((cfg.get("plugins") or {}).get("entries") or {}).get(PLUGIN_ID) or {}).get("settings")) or {}
    words = {**DEFAULT_WORDS, **(s.get("approval_words") or {})}
    return {
        "projects_file": str(s.get("projects_file") or ""),
        "workers": [str(w) for w in (s.get("workers") or [])],
        "head_label": str(s.get("head_label") or "Hermes"),
        "owner_label": str(s.get("owner_label") or "You"),
        "coordinator_job": str(s.get("coordinator_job") or ""),
        "words": words,
        "max_slots": int((cfg.get("kanban") or {}).get("max_in_progress") or 0) or None,
    }


def _profile_dir(profile: str) -> Path:
    return _home() if profile == "default" else _home() / "profiles" / profile


def _model(profile: str) -> str:
    m = _yaml(_profile_dir(profile) / "config.yaml").get("model")
    return (m.get("default") if isinstance(m, dict) else m) or ""


def _board_db(board: str) -> Path:
    return _home() / "kanban.db" if board == "default" else _home() / "kanban" / "boards" / board / "kanban.db"


def _projects(st: dict) -> list[dict]:
    """[{slug, name, board, coordinator?, path?, stage?, remote?, docs[]}]"""
    if st["projects_file"]:
        raw = _yaml(Path(st["projects_file"]).expanduser()).get("projects") or []
        return [{**p, "board": p.get("board") or p["slug"]} for p in raw if isinstance(p, dict) and p.get("slug")]
    out = []
    if _board_db("default").exists():
        out.append({"slug": "default", "name": "Default", "board": "default"})
    for d in sorted((_home() / "kanban" / "boards").glob("*/")):
        meta = {}
        try:
            meta = json.loads((d / "board.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        if meta.get("archived") or d.name.startswith("_") or not (d / "kanban.db").exists():
            continue
        out.append({"slug": d.name, "name": meta.get("name") or d.name, "board": d.name,
                    "path": meta.get("default_workdir") or ""})
    return out


def _project(slug) -> dict | None:
    return next((p for p in _projects(_settings()) if p.get("slug") == slug), None)


def _workspace(coordinator: str) -> Path:
    return _profile_dir(coordinator) / "workspace"


def _split_items(field: str) -> list[str]:
    """Split on , or ; outside parentheses, so '(1-2, Vercel Pro)' stays one item."""
    items, depth, buf = [], 0, []
    for ch in field:
        if ch in "([":
            depth += 1
        elif ch in ")]":
            depth = max(0, depth - 1)
        if ch in ",;" and depth == 0:
            items.append("".join(buf).strip()); buf = []
        else:
            buf.append(ch)
    items.append("".join(buf).strip())
    return [i for i in items if i]


def _status_line(coordinator: str | None, words: dict) -> dict:
    if not coordinator:
        return {"raw": "", "mtime": None, "approvals": []}
    p = _workspace(coordinator) / "STATUS_LINE.md"
    try:
        raw = p.read_text(encoding="utf-8").strip().splitlines()
        mtime = p.stat().st_mtime
    except OSError:
        return {"raw": "", "mtime": None, "approvals": []}
    line = raw[-1] if raw else ""
    parts = [s.strip() for s in line.split("|")]
    field = parts[4] if len(parts) > 4 else ""
    if field.lower().startswith(words["needs"].lower()) and ":" in field:
        field = field.split(":", 1)[1].strip()
    approvals = [a for a in _split_items(field) if a.lower() not in [n.lower() for n in words["none"]]]
    if not approvals and len(parts) == 4 and words["waiting"] and words["waiting"] in parts[2]:
        approvals = [parts[2].split(":", 1)[-1].strip()]
    return {
        "raw": line, "mtime": mtime,
        "at": parts[0] if parts else "", "stage": parts[1] if len(parts) > 1 else "",
        "state": parts[2] if len(parts) > 2 else "", "next": parts[3] if len(parts) > 3 else "",
        "approvals": approvals,
    }


def _rows(db: Path, sql: str, args=()) -> list[dict]:
    if not db.exists():
        return []
    try:
        with closing(sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=2)) as c:
            c.row_factory = sqlite3.Row
            return [dict(r) for r in c.execute(sql, args)]
    except sqlite3.Error:
        return []


def _iso(ts: str | None) -> float | None:
    try:
        return datetime.fromisoformat(ts).timestamp() if ts else None
    except ValueError:
        return None


def _cron(coordinator: str | None, day0: float, match: str) -> dict:
    if not coordinator:
        return {}
    d = _profile_dir(coordinator) / "cron"
    try:
        jobs = json.loads((d / "jobs.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        jobs = []
    jobs = jobs.get("jobs", []) if isinstance(jobs, dict) else jobs
    job = next((j for j in jobs if match and match in (j.get("name") or "")), jobs[0] if jobs else None)
    if not job:
        return {}
    wakes = _rows(d / "executions.db",
                  "select status, started_at, finished_at from executions where job_id=? and claimed_at>=? order by claimed_at",
                  (job["id"], datetime.fromtimestamp(day0).astimezone().isoformat()))
    return {
        "id": job.get("id"), "name": job.get("name"), "expr": (job.get("schedule") or {}).get("display"),
        "enabled": bool(job.get("enabled")), "state": job.get("state"),
        "next": _iso(job.get("next_run_at")), "last": _iso(job.get("last_run_at")),
        "last_status": job.get("last_status"),
        "wakes": [{"at": _iso(w["started_at"]), "end": _iso(w["finished_at"]), "status": w["status"]} for w in wakes],
    }


def _sent_re(words: dict) -> re.Pattern:
    kinds = "|".join(re.escape(words[k]) for k in ("approve", "done"))
    return re.compile(rf"^- \[ \] (\d{{4}}-\d\d-\d\d \d\d:\d\d) \| ({kinds}) \| (.+?)(?: \| {re.escape(words['note'])}: (.*))?$")


def _sent(coordinator: str | None, words: dict) -> list[dict]:
    """Lines in APPROVALS.md the coordinator has not handled yet (- [ ])."""
    if not coordinator:
        return []
    try:
        lines = (_workspace(coordinator) / "APPROVALS.md").read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    rx, out = _sent_re(words), []
    for ln in lines:
        m = rx.match(ln.strip())
        if m:
            out.append({"at": m[1], "kind": "done" if m[2] == words["done"] else "approve", "item": m[3], "note": m[4] or ""})
    return out


def _one_line(v, limit: int) -> str:
    return " ".join(str(v or "").split())[:limit].replace("|", "/")


def _needs_section(coordinator: str, item: str) -> str:
    """Body of the NEEDS.md '## ' section titled like the item."""
    try:
        text = (_workspace(coordinator) / "NEEDS.md").read_text(encoding="utf-8")
    except OSError:
        return ""
    for part in re.split(r"(?m)^## ", text)[1:]:
        title, _, body = part.partition("\n")
        t = title.strip()
        if t == item or item.startswith(t) or t.startswith(item):
            return body.strip()
    return ""


def _file_block(path: Path, roots: list[Path]) -> str | None:
    """Never reads outside roots or big files (the request string picks the path)."""
    try:
        rp = path.expanduser().resolve()
        if not any(rp.is_relative_to(r) for r in roots) or not rp.is_file() or rp.stat().st_size > 400_000:
            return None
        text = rp.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return None
    cut = len(text) > 20000
    text = text[:20000]
    shown = str(rp).replace(str(Path.home()), "~")
    body = text if rp.suffix in (".md", ".markdown") else f"```\n{text}\n```"
    return f"### File `{shown}`\n\n{body}" + ("\n\n…(truncated)" if cut else "")


def _pr_block(num: int, cwd: Path) -> str | None:
    gh = shutil.which("gh")
    if not gh or not cwd.is_dir():
        return None
    try:
        r = subprocess.run([gh, "pr", "view", str(num), "--json", "title,url,state,isDraft,mergeable,body,files,additions,deletions"],
                           cwd=cwd, capture_output=True, text=True, timeout=20)
        d = json.loads(r.stdout) if r.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired, ValueError):
        d = None
    if not d:
        return None
    files = "\n".join(f"- `{f['path']}` +{f.get('additions', 0)} −{f.get('deletions', 0)}" for f in d.get("files", [])[:40])
    state = f"{d['state']}{' · draft' if d.get('isDraft') else ''} · {d.get('mergeable', '')}"
    return (f"### PR #{num} {d['title']}\n\n[{d['url']}]({d['url']}) · {state} · +{d.get('additions')} −{d.get('deletions')}"
            f"\n\n**Changed files**\n{files}\n\n{(d.get('body') or '')[:6000]}")


def _card_block(db: Path, tid: str) -> str | None:
    t = _rows(db, "select id, title, status, assignee, body, result from tasks where id=?", (tid,))
    if not t:
        return None
    t = t[0]
    run = _rows(db, "select profile, outcome, summary from task_runs where task_id=? order by id desc limit 1", (tid,))
    out = f"### Card {t['id']} · {t['title']}\n\n{t['status']} · {t['assignee'] or '-'}"
    if t.get("body"):
        out += f"\n\n{t['body'][:4000]}"
    if run and run[0].get("summary"):
        out += f"\n\n**Last run ({run[0]['profile']} · {run[0]['outcome']})**\n\n{run[0]['summary'][:4000]}"
    return out


def build() -> dict:
    st = _settings()
    words = st["words"]
    now = time.time()
    day0 = datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    projects, running, runs, attention = [], [], [], []
    ready_by: dict[str, int] = {}
    seen: set[str] = set()

    plist = _projects(st)
    coordinators = {p.get("coordinator") for p in plist if p.get("coordinator")}
    for p in plist:
        coord = p.get("coordinator") or None
        db = _board_db(p["board"])
        counts = {r["status"]: r["n"] for r in _rows(db, "select status, count(*) n from tasks group by status")}
        done_today = _rows(db, "select count(*) n from tasks where status='done' and completed_at>=?", (day0,))
        for r in _rows(db, "select assignee, count(*) n from tasks where status='ready' group by assignee"):
            if r["assignee"]:
                ready_by[r["assignee"]] = ready_by.get(r["assignee"], 0) + r["n"]
        for r in _rows(db, "select distinct assignee from tasks where assignee is not null and status not in ('archived')"):
            seen.add(r["assignee"])
        for r in _rows(db, """select t.id, t.title, t.assignee, coalesce(r.started_at, t.started_at) started_at,
                                     coalesce(r.max_runtime_seconds, t.max_runtime_seconds) max_runtime
                              from tasks t left join task_runs r on r.id = t.current_run_id
                              where t.status='running'"""):
            running.append({**r, "project": p["slug"], "board": p["board"]})
        for r in _rows(db, """select r.task_id, r.profile, r.started_at, r.ended_at, r.outcome, t.title
                              from task_runs r left join tasks t on t.id = r.task_id
                              where coalesce(r.ended_at, r.started_at) >= ? order by r.started_at""", (day0,)):
            runs.append({**r, "project": p["slug"]})
        blocked = _rows(db, "select id, title, assignee from tasks where status='blocked' order by created_at")
        open_ = "t.status not in ('done','archived')"
        rejected = _rows(db, f"""select t.id, t.title, count(*) n from task_runs r join tasks t on t.id = r.task_id
                                 where r.outcome='changes_requested' and {open_} group by t.id having n >= 2""")
        failing = _rows(db, f"select t.id, t.title, t.consecutive_failures n from tasks t where t.consecutive_failures >= 2 and {open_}")
        silent = _rows(db, "select id, title, assignee from tasks where status='running' and last_heartbeat_at < ?", (now - 1800,))

        sl = _status_line(coord, words)
        sent = _sent(coord, words)
        cron = _cron(coord, day0, st["coordinator_job"])
        projects.append({
            "slug": p["slug"], "name": p.get("name") or p["slug"], "stage": p.get("stage"),
            "board": p["board"], "coordinator": coord, "model": _model(coord) if coord else "",
            "remote": p.get("remote"), "docs": [str(x) for x in (p.get("docs") or [])],
            "status": sl, "sent": sent, "cron": cron,
            "counts": {"ready": counts.get("ready", 0) + counts.get("todo", 0), "running": counts.get("running", 0),
                       "blocked": counts.get("blocked", 0), "done_today": done_today[0]["n"] if done_today else 0},
            "blocked": blocked,
        })

        for a in sl["approvals"]:
            hit = next((x for x in sent if x["item"] == a), None)
            attention.append({"kind": "approval", "project": p["slug"], "text": a, "sent": hit,
                              "action": "done" if words["self"] and words["self"] in a else "approve"})
        for b in blocked:
            attention.append({"kind": "blocked", "project": p["slug"], "text": b["title"], "task": b["id"], "who": b["assignee"]})
        for t in rejected:
            attention.append({"kind": "rejected", "project": p["slug"], "text": f"Sent back {t['n']}× in review: {t['title']}", "task": t["id"]})
        for t in failing:
            attention.append({"kind": "cron", "project": p["slug"], "text": f"Failed {t['n']}× in a row: {t['title']}", "task": t["id"]})
        for t in silent:
            attention.append({"kind": "overrun", "project": p["slug"], "text": f"{t['assignee']} silent for 30+ min: {t['title']}", "task": t["id"]})
        if cron.get("last") and sl.get("raw") and (sl.get("mtime") or 0) < cron["last"] - 60:
            attention.append({"kind": "stale", "project": p["slug"], "text": "STATUS_LINE not updated after the last wake"})
        if cron.get("last_status") not in (None, "ok"):
            attention.append({"kind": "cron", "project": p["slug"], "text": f"Coordinator run failed: {cron['last_status']}"})

    for r in running:
        if r.get("max_runtime") and r.get("started_at") and now - r["started_at"] > 0.8 * r["max_runtime"]:
            over = now - r["started_at"] > r["max_runtime"]
            attention.append({"kind": "overrun", "project": r["project"], "task": r["id"],
                              "text": f"{r['assignee']} {'over time limit' if over else 'past 80% of time limit'}: {r['title']}"})

    names = st["workers"] or sorted(seen - coordinators - {"default"})
    workers = [{"name": w, "model": _model(w), "ready": ready_by.get(w, 0),
                "running": [r for r in running if r["assignee"] == w]} for w in names]
    nexts = [(p["cron"]["next"], p["slug"]) for p in projects if p["cron"].get("enabled") and p["cron"].get("next")]
    return {
        "now": now, "day0": day0,
        "owner": {"label": st["owner_label"]},
        "head": {"name": st["head_label"], "profile": "default", "model": _model("default")},
        "features": {"approvals": bool(coordinators)},
        "slots": {"max": st["max_slots"], "running": running},
        "next_wake": min(nexts) if nexts else None,
        "projects": projects, "workers": workers, "attention": attention, "runs": runs,
    }


@router.get("/overview")
def overview():
    return build()


@router.get("/detail")
def detail(project: str, item: str):
    proj = _project(project)
    if not proj or not proj.get("coordinator"):
        raise HTTPException(404, "Unknown project or no coordinator")
    words = _settings()["words"]
    coord = proj["coordinator"]
    sl = _status_line(coord, words)
    path = Path(str(proj.get("path") or "")).expanduser()
    roots = [r.resolve() for r in (path, _workspace(coord)) if str(r) not in ("", ".") and r.exists()]
    db = _board_db(proj["board"])
    section = _needs_section(coord, item)
    hay = f"{item}\n{section}"
    blocks = []
    if proj.get("remote") not in (None, "none") and roots:
        for n in dict.fromkeys(int(x) for x in re.findall(r"PR ?#(\d+)", hay)):
            blocks.append(_pr_block(n, path))
    for tid in dict.fromkeys(re.findall(r"\bt_[0-9a-f]{8}\b", hay)):
        blocks.append(_card_block(db, tid))
    paths = re.findall(r"`([^`\s]+\.(?:md|txt))`", section)  # docs only; code files stay names
    if not section:  # no write-up: open doc names seen in the item itself
        paths = re.findall(r"[\w./-]+\.md", item)
    for rel in list(dict.fromkeys(paths))[:3]:
        pp = Path(rel).expanduser()
        blocks.append(_file_block(pp if pp.is_absolute() else path / pp, roots))
    blocks = [b for b in blocks if b]
    head = section or f"_The coordinator has not written this item up yet (`{coord}/workspace/NEEDS.md`). Below is what was found automatically._"
    status = f"**Current STATUS_LINE** · {sl.get('raw') or 'none'}"
    return {"project": project, "item": item, "text": "\n\n---\n\n".join([head, status, *blocks])}


@router.post("/approve")
def approve(body: dict):
    """body: {project, item, kind: 'approve'|'done', note?}. item must be in the current STATUS_LINE approvals."""
    st = _settings()
    words = st["words"]
    proj = _project(body.get("project"))
    if not proj or not proj.get("coordinator"):
        raise HTTPException(404, "Unknown project or no coordinator")
    coord = proj["coordinator"]
    item = str(body.get("item") or "")
    if item not in _status_line(coord, words)["approvals"]:
        raise HTTPException(409, "Already handled or not an approval item. Refresh")
    done = body.get("kind") in ("done", words["done"])  # legacy clients send the configured word
    note = _one_line(body.get("note"), 500)
    line = (f"- [ ] {datetime.now():%Y-%m-%d %H:%M} | {words['done'] if done else words['approve']} | {_one_line(item, 300)}"
            + (f" | {words['note']}: {note}" if note else ""))
    f = _workspace(coord) / "APPROVALS.md"
    f.parent.mkdir(parents=True, exist_ok=True)
    head = "" if f.exists() else "# Approvals sent from the Company page. Handle each `- [ ]` line, then mark it `- [x] … → result`.\n\n"
    with f.open("a", encoding="utf-8") as fh:
        fh.write(head + line + "\n")

    # Only an approval wakes the coordinator now; a "done" mark is tidied at its next wake.
    job = None if done else _cron(coord, time.time(), st["coordinator_job"]).get("id")
    cli = shutil.which("hermes") or str(Path.home() / ".local" / "bin" / "hermes")
    if job and Path(cli).exists():
        env = {k: v for k, v in os.environ.items() if k not in ("HERMES_HOME", "HERMES_SESSION_KEY")}
        log = (f.parent / "approval-run.log").open("ab")
        subprocess.Popen([cli, "-p", coord, "cron", "run", job], stdout=log, stderr=log,
                         stdin=subprocess.DEVNULL, env=env, cwd=str(Path.home()), start_new_session=True)
    else:
        job = None
    return {"ok": True, "line": line, "woke": bool(job)}


if __name__ == "__main__":
    print(json.dumps(build(), ensure_ascii=False, indent=1))
