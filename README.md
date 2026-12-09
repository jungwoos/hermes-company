# Auto Company

See your Hermes agents as a team on one Desktop page: who is running what, which project is stuck, what needs you, and how today went.

![Company page](docs/screenshots/company-light.png)

- **Team chart**: you → Head (default profile) → projects → shared worker profiles. A blue dashed line joins a worker to the project whose card it is running.
- **Summary**: running slots against `kanban.max_in_progress`, blocked cards, the next coordinator wake.
- **Projects**: queued, running, blocked and done-today counts per board.
- **Needs attention**: blocked cards, cards sent back twice in review, repeated failures, silent or overrunning runs.
- **Today**: every card run per project on one timeline, with failures marked.
- **Status bar chip** with the same numbers.

Works with no setup: each non-archived kanban board is a project, and every profile that has cards is a worker.

## Install

```bash
hermes plugins install jungwoos/hermes-company
hermes plugins enable company
```

Then turn on the Desktop half in **Capabilities → Plugins**. The page is at **Company** in the sidebar.

## Settings

**Settings → Plugins → Company**, or `hermes plugins config company`. Stored under `plugins.entries.company.settings`.

| Key | Default | What it does |
|---|---|---|
| `projects_file` | empty | YAML file listing projects (below). Empty = one project per board. |
| `workers` | empty | Worker profiles to show, in order. Empty = every profile with cards. |
| `head_label` | `Hermes` | Name on the default-profile box. |
| `owner_label` | `You` | Name on the top box. |
| `coordinator_job` | empty | Part of the cron job name Approve runs. Empty = the coordinator's first job. |
| `approval_words` | English | Words of the approval protocol, see below. |

### Projects file

```yaml
projects:
  - slug: shop
    name: Shop app
    board: shop             # kanban board (default: slug)
    coordinator: shop-lead  # optional profile that runs the project on a cron job
    path: ~/src/shop        # repo; Details opens docs and PRs from here
    stage: development
    remote: me/shop         # `none` to skip PR lookups
    docs: [README.md, PLAN.md]
```

## Approvals (optional)

A project with a `coordinator` gets **Approve**, **Done** and **Details** buttons. The coordinator profile and this page talk through three files in `<coordinator profile>/workspace/`:

- `STATUS_LINE.md`: the coordinator writes its state as the last line.
  `2026-12-03 09:00 | development | building login | next: review | Needs approval: deploy to prod, renew domain (me)`
  Items after `Needs approval:` show up as waiting on you. An item containing `(me)` is something you do yourself, so it gets **Done** instead of **Approve**.
- `APPROVALS.md`: Approve appends `- [ ] 2026-12-03 09:05 | approve | deploy to prod | note: after 6pm` and runs the coordinator's cron job once. Done appends a `done` line and waits for the next wake. The coordinator should handle each `- [ ]` line and mark it `- [x] … → result`.
- `NEEDS.md` (optional): a `## <exact item text>` section explaining the decision. **Details** shows it with the PRs (`PR #12`), cards (`t_1a2b3c4d`) and `.md` files in backticks that it names.

Put these rules in the coordinator's cron prompt. To use other words (for example another language), set `approval_words`:

```yaml
approval_words: {needs: "Needs approval", none: [none, "-"], waiting: "awaiting approval",
                 approve: approve, done: done, self: "(me)", note: note}
```

`waiting` covers four-field lines whose state contains that phrase.

## API

Mounted by the dashboard at `/api/plugins/company/` (cookie session), so other clients can use it too:

- `GET overview`: everything the page draws. `features.approvals` says whether any project has a coordinator.
- `GET detail?project=<slug>&item=<text>`: Markdown for one approval item.
- `POST approve` `{project, item, kind: "approve"|"done", note}`: 409 when the item is no longer waiting.

## What it touches

- Reads `config.yaml`, kanban databases (read-only), profile cron files, and the coordinator workspace files above.
- Writes only `APPROVALS.md` (and `approval-run.log` next to it) when you press Approve or Done.
- Approve runs `hermes -p <coordinator> cron run <job>` once.
- Details runs `gh pr view` in the project's path when the item names a PR and `remote` is set.
- No network calls of its own, no telemetry.

## Test

```bash
PYTHONPATH=~/.hermes/hermes-agent ~/.hermes/hermes-agent/venv/bin/python dashboard/test_plugin_api.py
```

Screenshots come from a made-up home: `docs/demo/make_demo_home.py` fills an empty `HERMES_HOME` with four projects, five workers and today's runs.

## License

MIT
