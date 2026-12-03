"""Fill a throwaway Hermes home with made-up projects for the README screenshots.

Run: HERMES_HOME=<empty dir> python3 docs/demo/make_demo_home.py (needs `hermes` on PATH)
Times are relative to now, so the page looks the same whenever you run it.
"""
import json
import os
import shutil
import sqlite3
import subprocess
import time
from datetime import datetime
from pathlib import Path

HOME = Path(os.environ["HERMES_HOME"])
NOW = int(time.time())
DAY0 = int(datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
H = 3600


def ago(sec):
    return max(DAY0 + 60, NOW - sec)  # keep everything inside today


def profile(name, model):
    d = HOME / "profiles" / name
    (d / "workspace").mkdir(parents=True, exist_ok=True)
    (d / "config.yaml").write_text(f"model:\n  default: {model}\n")
    return d


def coordinator(name, status, needs="", approvals=""):
    d = profile(name, "claude-sonnet-5-5")
    (d / "workspace" / "STATUS_LINE.md").write_text(status + "\n")
    if needs:
        (d / "workspace" / "NEEDS.md").write_text(needs)
    if approvals:
        (d / "workspace" / "APPROVALS.md").write_text(approvals)
    (d / "cron").mkdir(exist_ok=True)
    (d / "cron" / "jobs.json").write_text(json.dumps({"jobs": [{
        "id": f"{name}-wake", "name": "Run the project", "enabled": True, "state": "scheduled",
        "schedule": {"display": "every 2h"}, "last_status": "ok",
        "last_run_at": datetime.fromtimestamp(NOW - 50 * 60).astimezone().isoformat(),
        "next_run_at": datetime.fromtimestamp(NOW + 70 * 60).astimezone().isoformat()}]}))


def board(slug, name, tasks):
    """tasks: (id, title, status, assignee, [runs]); a run is (start_ago, minutes, outcome or None if running)."""
    subprocess.run([shutil.which("hermes") or "hermes", "kanban", "boards", "create", slug, "--name", name], check=True, capture_output=True)
    db = HOME / "kanban" / "boards" / slug / "kanban.db"
    with sqlite3.connect(db) as c:
        for tid, title, status, who, runs, *extra in tasks:
            fails = extra[0] if extra else 0
            c.execute("insert into tasks (id, title, status, assignee, created_at, consecutive_failures) values (?,?,?,?,?,?)",
                      (tid, title, status, who, ago(9 * H), fails))
            for start, mins, outcome in runs:
                s = ago(start)
                cur = c.execute(
                    "insert into task_runs (task_id, profile, status, started_at, ended_at, outcome, max_runtime_seconds) values (?,?,?,?,?,?,?)",
                    (tid, who, "running" if outcome is None else "done", s, None if outcome is None else s + mins * 60, outcome, 2 * H))
                if outcome is None:
                    c.execute("update tasks set current_run_id=?, started_at=?, last_heartbeat_at=?, max_runtime_seconds=? where id=?",
                              (cur.lastrowid, s, NOW - 60, 2 * H, tid))
            if status == "done":
                c.execute("update tasks set completed_at=? where id=?", (ago(runs[-1][0] - runs[-1][1] * 60) if runs else ago(H), tid))


profile("builder", "claude-sonnet-5-5")
profile("reviewer", "claude-opus-5-5")
profile("designer", "claude-sonnet-5-5")
profile("researcher", "claude-haiku-5-5")
profile("tester", "claude-haiku-5-5")

coordinator(
    "shop-lead",
    "2026-12-03 09:10 | development | checkout flow done, reviewing | next: release | "
    "Needs approval: Deploy v1.2 to production, Renew shop.example domain (me)",
    needs="## Deploy v1.2 to production\n\nCheckout and order history passed review (`t_shop0003`). "
          "Production gets the new payment page; rollback is one command.\n\n"
          "- Cost: none\n- Risk: payment page change, tested on staging\n",
)
coordinator(
    "blog-lead",
    "2026-12-03 09:40 | review | comments migration blocked on schema | next: fix migration | Needs approval: none",
)
coordinator(
    "mobile-lead",
    "2026-12-03 08:55 | design | map screen drafts ready | next: build map | Needs approval: Use paid map tiles",
    approvals="# Approvals sent from the Company page.\n"
              f"- [ ] {datetime.fromtimestamp(NOW - 25 * 60):%Y-%m-%d %H:%M} | approve | Use paid map tiles | note: under $20 a month\n",
)

board("shop", "Shop app", [
    ("t_shop0001", "Cart badge count", "done", "builder", [(8 * H, 40, "completed")]),
    ("t_shop0002", "Order history page", "done", "builder", [(7 * H, 55, "completed"), (5.8 * H, 20, "completed")]),
    ("t_shop0003", "Review checkout flow", "done", "reviewer", [(6.5 * H, 25, "changes_requested"), (4 * H, 30, "completed")]),
    ("t_shop0004", "Checkout flow", "running", "builder", [(6 * H, 45, "changes_requested"), (3.5 * H, 40, "changes_requested"), (40 * 60, 0, None)]),
    ("t_shop0005", "Coupon codes", "ready", "builder", []),
    ("t_shop0006", "Test refunds", "ready", "tester", []),
])
board("blog", "Blog engine", [
    ("t_blog0001", "RSS feed", "done", "builder", [(5 * H, 30, "completed")]),
    ("t_blog0002", "Migrate comments to new schema", "blocked", "tester", [(4.5 * H, 25, "failed"), (3 * H, 15, "failed")], 2),
    ("t_blog0003", "Tag pages", "ready", "builder", []),
])
board("mobile", "Mobile app", [
    ("t_mob00001", "Onboarding screens", "done", "designer", [(7.5 * H, 60, "completed")]),
    ("t_mob00002", "Map screen drafts", "running", "designer", [(55 * 60, 0, None)]),
    ("t_mob00003", "Push notification copy", "ready", "researcher", []),
])
board("research", "Market research", [
    ("t_res00001", "Competitor pricing", "done", "researcher", [(6 * H, 50, "completed")]),
    ("t_res00002", "User interviews summary", "running", "researcher", [(25 * 60, 0, None)]),
])

(HOME / "projects.yaml").write_text("""projects:
  - {slug: shop, name: Shop app, coordinator: shop-lead, stage: development, remote: none}
  - {slug: blog, name: Blog engine, coordinator: blog-lead, stage: review, remote: none}
  - {slug: mobile, name: Mobile app, coordinator: mobile-lead, stage: design, remote: none}
  - {slug: research, name: Market research, stage: research}
""")
print(HOME)
