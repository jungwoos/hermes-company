// Auto Company: org chart · running slots · projects · needs attention · today's timeline.
// Data comes from this package's dashboard/plugin_api.py (GET /overview). Approve and Details only when a project has a coordinator.
import { createElement as h, Fragment, useLayoutEffect, useRef, useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  ErrorState,
  Input,
  Loader,
  MessageTextContent,
  ROUTES_AREA,
  SIDEBAR_NAV_AREA,
  STATUSBAR_AREAS,
  host,
  queryClient,
  useQuery
} from '@hermes/plugin-sdk'

const PATH = '/company'
const KEY = ['company', 'overview']
// Fixed, theme-independent hues (blue, purple, green, amber, pink, orange, teal, slate, lime) so no two workers share or nearly share a color
const PALETTE = ['#3b82f6', '#a855f7', '#22c55e', '#eab308', '#ec4899', '#f97316', '#14b8a6', '#64748b', '#84cc16']
// Timeline color per worker, by its place in the workers list
const runColor = (d, who) => { const i = d.workers.findIndex(w => w.name === who); return i < 0 ? 'var(--ui-text-quaternary)' : PALETTE[i % PALETTE.length] }
const stage = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '')
const nodeKey = p => 'p:' + p.slug
const FAIL = new Set(['crashed', 'failed', 'timed_out', 'error', 'gave_up'])

let rest = null
const useOverview = () =>
  useQuery({ queryKey: KEY, queryFn: () => rest('/overview'), refetchInterval: 30000, retry: 1 })

// 'claude-opus-5-5[1m]' → 'Opus 5.5', 'sonnet' → 'Sonnet'
function modelName(m) {
  if (!m) return 'No model set'
  const x = m.replace(/^claude-/, '').replace(/\[.*\]$/, '')
  const [fam, ...v] = x.split('-')
  return fam.charAt(0).toUpperCase() + fam.slice(1) + (v.length ? ' ' + v.join('.') : '')
}
const hhmm = t => (t ? new Date(t * 1000).toTimeString().slice(0, 5) : '—')
// Adds the date when not today: '12/1 14:00'
const stamp = (t, day0) => (t < day0 ? `${new Date(t * 1000).getMonth() + 1}/${new Date(t * 1000).getDate()} ` : '') + hhmm(t)
const mins = s => Math.max(0, Math.round(s / 60))
const dur = s => (s >= 3600 ? `${Math.floor(s / 3600)}h${s % 3600 >= 60 ? ` ${mins(s % 3600)}m` : ''}` : `${mins(s)}m`)

function openKanban(board) {
  // shortcut: the Kanban page takes no board in its URL, so we only name the board. Switch once it does.
  host.navigate('/kanban')
  if (board) host.notify({ kind: 'info', message: `Pick the '${board}' board in Kanban` })
}

const CSS = `
.co{padding:24px 28px 40px;color:var(--ui-text-primary);font-size:13px;max-width:1280px}
.co *{box-sizing:border-box}
.co-head{display:flex;align-items:center;gap:16px}
.co-head h1{font-size:22px;font-weight:700;margin:0}
.co-sub{color:var(--ui-text-tertiary);font-size:12px}
.co-sp{flex:1}
.co-sec{border-top:1px solid var(--ui-stroke-secondary);margin-top:20px;padding-top:16px}
.co-label{color:var(--ui-text-tertiary);font-size:12px;margin-bottom:10px}
.co-sum{display:flex;gap:0;margin-top:20px}
.co-sum>div{padding:0 28px;border-left:1px solid var(--ui-stroke-secondary)}
.co-sum>div:first-child{padding-left:0;border-left:0;display:flex;gap:28px;align-items:flex-start}
.co-big{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums;margin-top:6px}
.co-warm{color:var(--ui-warm)}
.co-slot{min-width:176px}
.co-slot b{font-weight:500}
.co-bar{height:3px;background:var(--ui-stroke-secondary);margin-top:6px;border-radius:2px;overflow:hidden}
.co-bar>i{display:block;height:100%;background:var(--ui-accent)}
.co-bar.over>i{background:var(--ui-red)}
.co-grid{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:0}
.co-grid>:last-child{border-left:1px solid var(--ui-stroke-secondary);padding-left:20px;margin-left:20px}
.co-org{position:relative;padding-bottom:4px}
.co-org svg{position:absolute;inset:0;pointer-events:none;overflow:visible}
.co-row{display:flex;justify-content:center;gap:12px;position:relative;z-index:1}
.co-row+.co-row{margin-top:30px}
.co-row.coords,.co-row.workers{justify-content:space-between;flex-wrap:wrap;row-gap:12px}
.co-row.workers{margin-top:56px;gap:10px}
.co-pool{position:absolute;left:0;right:0;border-top:1px dashed var(--ui-stroke-primary);z-index:0}
.co-pool span{position:absolute;right:0;top:-9px;background:var(--background);padding-left:8px;font-size:11px;color:var(--ui-text-tertiary)}
.co-node{all:unset;box-sizing:border-box;cursor:pointer;position:relative;background:var(--color-popover);border:1px solid var(--ui-stroke-primary);border-radius:3px;padding:8px 10px;min-width:0;line-height:1.45}
.co-node:hover{border-color:var(--ui-text-quaternary)}
.co-node.owner{border:1.5px solid var(--ui-text-primary);width:218px}
.co-node.head{width:218px}
.co-node.coord{flex:1 1 0;min-width:120px;max-width:184px}
.co-node.worker{flex:1 1 0;min-width:84px;max-width:104px;padding:6px 8px}
.co-node.live{border-color:var(--ui-accent)}
.co-node.need{background:color-mix(in srgb,var(--ui-warm) 12%,var(--color-popover));border-color:var(--ui-warm)}
.co-node.sel{outline:2px solid color-mix(in srgb,var(--ui-accent) 45%,transparent);outline-offset:2px}
.co-node .t{font-weight:600;font-size:13px;display:flex;align-items:center;gap:6px;white-space:nowrap}
.co-node .l{font-size:11px;color:var(--ui-text-tertiary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.co-node .badge{position:absolute;top:-1px;right:-1px;background:var(--ui-warm);color:var(--background);font-size:10px;font-weight:600;padding:1px 7px;border-radius:0 3px 0 3px}
.co-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--ui-text-quaternary)}
.co-dot.live{background:var(--ui-accent)}.co-dot.need{background:var(--ui-warm)}.co-dot.bad{background:var(--ui-red)}.co-dot.ink{background:var(--ui-text-primary)}.co-dot.stale{background:var(--ui-yellow)}
.co-det h2{font-size:17px;font-weight:700;margin:2px 0 2px}
.co-dl{display:grid;grid-template-columns:76px 1fr;gap:10px 8px;margin:16px 0 18px;font-size:12px}
.co-dl dt{color:var(--ui-text-tertiary)}.co-dl dd{margin:0;line-height:1.5}
.co-btns{display:flex;gap:8px}
.co-hint{color:var(--ui-text-quaternary);font-size:11px;margin-top:14px}
.co-tbl{width:100%;border-collapse:collapse}
.co-tbl th{font-weight:400;color:var(--ui-text-tertiary);font-size:12px;text-align:left;padding:0 8px 8px}
.co-tbl th.n,.co-tbl td.n{text-align:center;width:64px;font-variant-numeric:tabular-nums}
.co-tbl td{border-top:1px solid var(--ui-stroke-tertiary);padding:8px;vertical-align:top;cursor:pointer}
.co-tbl tr.sel td{background:var(--ui-row-active-background)}
.co-tbl tr:hover td{background:var(--ui-row-hover-background)}
.co-tbl td.n{font-size:15px;font-weight:600}
.co-zero{color:var(--ui-text-quaternary);font-weight:400!important}
.co-tbl .small{font-size:11px;color:var(--ui-text-tertiary);margin-top:2px}
.co-att{list-style:none;margin:0;padding:0}
.co-att li{display:flex;gap:8px;align-items:baseline;padding:6px 0;font-size:12px;line-height:1.45}
.co-att .co-dot{transform:translateY(-1px)}
.co-tl{position:relative}
.co-tl-legend{display:flex;gap:16px;font-size:11px;color:var(--ui-text-secondary);align-items:center}
.co-tl-legend i{display:inline-block;width:12px;height:7px;border-radius:2px;margin-right:5px;vertical-align:middle}
.co-tl-row{display:flex;align-items:center;height:24px}
.co-tl-row>span{width:128px;flex:none;font-size:12px;color:var(--ui-text-secondary)}
.co-tl-track{position:relative;flex:1;height:100%;border-bottom:1px solid var(--ui-stroke-tertiary)}
.co-tl-bar{position:absolute;top:6px;height:11px;border-radius:2px;min-width:3px}
.co-tl-tick{position:absolute;top:3px;height:17px;width:1.5px;background:var(--ui-text-secondary)}
.co-tl-fail{position:absolute;top:6px;width:11px;height:11px;border-radius:50%;background:var(--ui-red);margin-left:-5px}
.co-tl-axis{position:relative;height:18px;margin-left:128px;font-size:11px;color:var(--ui-text-quaternary)}
.co-tl-axis span{position:absolute;transform:translateX(-50%);white-space:nowrap}
.co-tl-now{position:absolute;top:-4px;bottom:18px;width:1.5px;background:var(--ui-warm);z-index:2}
.co-tl-now span{position:absolute;left:5px;top:-4px;font-size:11px;color:var(--ui-warm);white-space:nowrap}
.co-chip{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:6px;height:100%;padding:0 8px;font-size:11px;color:var(--ui-text-tertiary);font-variant-numeric:tabular-nums}
.co-chip:hover{color:var(--ui-text-primary);background:var(--ui-control-hover-background)}
.co-ap{display:flex;flex-direction:column;gap:6px}
.co-ap-item{display:flex;flex-direction:column;gap:5px}
.co-ap-form{display:flex;gap:6px;align-items:center}
.co-ap-form input{flex:1;min-width:0;height:26px;font-size:12px}
.co-sent{font-size:11px;color:var(--ui-text-tertiary)}
.co-ap-btns{display:flex;gap:6px;align-items:center}
.co-detail{max-height:68vh;overflow:auto;padding-right:6px;font-size:13px}
.co-detail-foot{display:flex;gap:8px;justify-content:flex-end;padding-top:12px;border-top:1px solid var(--ui-stroke-secondary);margin-top:8px}
.co-att .co-ap-item{flex:1}
`

// ── state ─────────────────────────────────────────
function projState(p, d) {
  const live = d.slots.running.some(r => r.project === p.slug)
  const need = p.status.approvals?.length > 0
  return { live, need, text: live ? 'Working' : need ? 'Needs you' : 'Idle' }
}
const actionFor = (d, project, item) =>
  d.attention.find(a => a.kind === 'approval' && a.project === project && a.text === item)?.action || 'approve'

// ── org chart ─────────────────────────────────────
function Node({ k, cls, sel, onSel, dot, title, lines, badge, refs }) {
  return h(
    'button',
    { type: 'button', className: `co-node ${cls}${sel === k ? ' sel' : ''}`, onClick: () => onSel(k), ref: el => (refs.current[k] = el) },
    badge ? h('span', { className: 'badge' }, badge) : null,
    h('div', { className: 't' }, h('span', { className: `co-dot ${dot}` }), title),
    lines.map((l, i) => h('div', { key: i, className: 'l' }, l))
  )
}

function Org({ d, sel, onSel }) {
  const box = useRef(null)
  const refs = useRef({})
  const [wires, setWires] = useState({ paths: [], pool: 0 })

  useLayoutEffect(() => {
    const draw = () => {
      const root = box.current
      if (!root) return
      const o = root.getBoundingClientRect()
      const r = k => {
        const b = refs.current[k]?.getBoundingClientRect()
        return b && { l: b.left - o.left, r: b.right - o.left, t: b.top - o.top, b: b.bottom - o.top, x: b.left - o.left + b.width / 2 }
      }
      const paths = []
      const own = r('owner'), head = r('head')
      if (own && head) paths.push({ d: `M${own.x},${own.b} V${head.t}`, k: 'tree' })
      // Only the first wrapped row of projects hangs off the bus.
      const all = d.projects.map(p => r(nodeKey(p))).filter(Boolean)
      const cs = all.filter(c => Math.abs(c.t - all[0].t) < 2)
      if (head && cs.length) {
        const y = head.b + (cs[0].t - head.b) / 2
        paths.push({ d: `M${head.x},${head.b} V${y} M${cs[0].x},${y} H${cs[cs.length - 1].x}`, k: 'tree' })
        cs.forEach(c => paths.push({ d: `M${c.x},${y} V${c.t}`, k: 'tree' }))
      }
      for (const run of d.slots.running) {
        const p = d.projects.find(x => x.slug === run.project)
        const w = r('w:' + run.assignee), c = p && r(nodeKey(p))
        if (!w || !c) continue
        const my = (c.b + w.t) / 2
        paths.push({ d: `M${w.x},${w.t} C${w.x},${my} ${c.x},${my} ${c.x},${c.b}`, k: 'live' })
      }
      const firstW = r('w:' + d.workers[0]?.name)
      const lastC = all.reduce((m, c) => (c.b > m ? c.b : m), 0)
      setWires({ paths, pool: firstW && all.length ? (lastC + firstW.t) / 2 + 6 : 0 })
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [d])

  const busy = new Set(d.slots.running.map(r => r.assignee))
  const needN = d.projects.reduce((n, p) => n + (p.status.approvals?.length || 0), 0)
  const common = { sel, onSel, refs }
  return h(
    'div',
    { className: 'co-org', ref: box },
    h(
      'svg',
      { width: '100%', height: '100%' },
      wires.paths.map((p, i) =>
        h('path', {
          key: i, d: p.d, fill: 'none',
          stroke: p.k === 'live' ? 'var(--ui-accent)' : 'var(--ui-stroke-primary)',
          strokeWidth: p.k === 'live' ? 2 : 1.25,
          strokeDasharray: p.k === 'live' ? '5 4' : '4 4'
        })
      )
    ),
    wires.pool ? h('div', { className: 'co-pool', style: { top: wires.pool } }, h('span', null, `Shared workers · ${d.slots.max ?? '?'} at once`)) : null,
    h('div', { className: 'co-row' },
      h(Node, { ...common, k: 'owner', cls: 'owner', dot: 'ink', title: d.owner?.label || 'You',
        lines: [d.features?.approvals ? (needN ? `Human · ${needN} waiting on you` : 'Human · nothing waiting') : 'Human'] })),
    h('div', { className: 'co-row' },
      h(Node, { ...common, k: 'head', cls: 'head', dot: '', title: `Head · ${d.head.name}`,
        lines: ['default profile', modelName(d.head.model)] })),
    h('div', { className: 'co-row coords' },
      d.projects.map(p => {
        const s = projState(p, d)
        const n = p.status.approvals?.length || 0
        return h(Node, {
          ...common, key: p.slug, k: nodeKey(p),
          cls: `coord${s.need ? ' need' : s.live ? ' live' : ''}`,
          dot: s.need ? 'need' : s.live ? 'live' : '', title: p.coordinator || p.name,
          badge: n ? `${n} for you` : null,
          lines: [p.coordinator ? [p.name, stage(p.stage)].filter(Boolean).join(' · ') : stage(p.stage) || `board ${p.board}`,
            `${s.text} · Q:${p.counts.ready}`, p.coordinator ? modelName(p.model) : null].filter(Boolean)
        })
      })),
    h('div', { className: 'co-row workers' },
      d.workers.map(w =>
        h(Node, {
          ...common, key: w.name, k: 'w:' + w.name,
          cls: `worker${busy.has(w.name) ? ' live' : ''}`, dot: busy.has(w.name) ? 'live' : '', title: w.name,
          lines: [`${busy.has(w.name) ? 'Running' : 'Idle'} · Q:${w.ready}`, modelName(w.model)]
        })
      ))
  )
}

// ── selection detail ──────────────────────────────
function Detail({ d, sel }) {
  const rows = []
  let title = '', sub = '', board = null
  if (sel.startsWith('p:')) {
    const p = d.projects.find(x => nodeKey(x) === sel)
    if (p) {
      const st = p.status, c = p.cron
      title = p.coordinator || p.name
      sub = [p.coordinator ? p.name : `board ${p.board}`, stage(p.stage), p.coordinator ? modelName(p.model) : null].filter(Boolean).join(' · ')
      board = p.board
      if (p.coordinator) {
        rows.push(['Status', st.raw ? [st.state, st.next].filter(Boolean).join(' · ') : 'No STATUS_LINE yet'])
        rows.push(['Needs you', st.approvals?.length
          ? h('div', { className: 'co-ap' }, st.approvals.map(a => h(ApproveItem, { key: a, project: p.slug, item: a, action: actionFor(d, p.slug, a), sent: p.sent?.find(x => x.item === a) })))
          : 'Nothing'])
      }
      rows.push(['Cards', `Queued ${p.counts.ready} · Running ${p.counts.running} · Blocked ${p.counts.blocked} · Done today ${p.counts.done_today}`])
      if (c.id) {
        const lastWake = c.wakes?.[c.wakes.length - 1]
        const lastTxt = c.last
          ? `${hhmm(c.last)} ${c.last_status === 'ok' ? 'ok' : c.last_status || ''}${lastWake?.end && lastWake?.at ? ` (${dur(lastWake.end - lastWake.at)})` : ''}`
          : 'not yet'
        rows.push(['Wakes', c.enabled ? `${lastTxt} → next ${hhmm(c.next)}` : `off (${c.state || 'no job'})`])
      }
      if (p.docs?.length) rows.push(['Docs', p.docs.join(' · ')])
      if (p.blocked.length) rows.push(['Blocked', p.blocked.map(b => `${b.title} (${b.assignee})`).join(', ')])
      if (st.mtime) rows.push(['Updated', `STATUS_LINE ${stamp(st.mtime, d.day0)}`])
    }
  } else if (sel.startsWith('w:')) {
    const w = d.workers.find(x => 'w:' + x.name === sel)
    if (w) {
      const today = d.runs.filter(r => r.profile === w.name)
      const failed = today.filter(r => FAIL.has(r.outcome)).length
      title = w.name
      sub = `worker · shared by all projects · ${modelName(w.model)}`
      rows.push(['Now', w.running.length
        ? w.running.map(r => `${r.project} · ${r.title} (${dur(d.now - r.started_at)})`).join('\n')
        : 'Idle'])
      rows.push(['Queued', `${w.ready} cards`])
      rows.push(['Runs today', `${today.length}${failed ? ` · ${failed} failed` : ''}`])
    }
  } else if (sel === 'head') {
    title = `Head · ${d.head.name}`
    sub = `default profile · ${modelName(d.head.model)}`
    rows.push(['Projects', String(d.projects.length)])
    rows.push(['Workers', String(d.workers.length)])
  } else {
    const ap = d.attention.filter(a => a.kind === 'approval')
    title = d.owner?.label || 'You'
    sub = 'Human · final say'
    rows.push(['Needs you', ap.length
      ? h('div', { className: 'co-ap' }, ap.map(a => h(ApproveItem, { key: a.project + a.text, project: a.project, item: a.text, action: a.action, label: `${a.project}: ${a.text}`, sent: a.sent })))
      : d.features?.approvals ? 'Nothing' : 'Approvals need a coordinator (see README)'])
  }
  return h(
    'div',
    { className: 'co-det' },
    h('div', { className: 'co-label' }, 'Selected'),
    h('h2', null, title),
    h('div', { className: 'co-sub' }, sub),
    h('dl', { className: 'co-dl' }, rows.map(([k, v]) => h(Fragment, { key: k }, h('dt', null, k), h('dd', { style: { whiteSpace: 'pre-line' } }, v)))),
    h('div', { className: 'co-btns' }, h(Button, { size: 'sm', onClick: () => openKanban(board) }, board ? 'Open board' : 'Open Kanban')),
    h('div', { className: 'co-hint' }, 'Click a box or a project row to see it here')
  )
}

// ── approvals ─────────────────────────────────────
// Approve = one line in the coordinator's APPROVALS.md + one coordinator run now. Done = the owner did it by hand.
function ApproveItem({ project, item, label, sent, plain, action }) {
  const self = action === 'done'
  const verb = self ? 'Done' : 'Approve'
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [more, setMore] = useState(false)
  const text = h('span', { className: plain ? '' : 'co-warm' }, label || item)
  const moreBtn = h(Button, { size: 'xs', variant: 'ghost', onClick: () => setMore(true) }, 'Details')
  const dialog = more
    ? h(DetailDialog, { project, item, title: label || item, canApprove: !sent, verb, self,
        onClose: () => setMore(false), onApprove: () => { setMore(false); setOpen(true) } })
    : null
  if (sent)
    return h('div', { className: 'co-ap-item' }, text,
      h('div', { className: 'co-ap-btns' },
        h('span', { className: 'co-sent' }, `${sent.kind === 'done' ? 'Marked done' : 'Approved'} ${sent.at.slice(11)} · ${sent.kind === 'done' ? 'tidied at next wake' : 'coordinator on it'}${sent.note ? ` · note: ${sent.note}` : ''}`),
        moreBtn),
      dialog)
  const send = async () => {
    if (busy) return
    setBusy(true)
    try {
      const r = await rest('/approve', { method: 'POST', body: { project, item, kind: self ? 'done' : 'approve', note } })
      host.notify({ kind: 'info', message: r.woke ? 'Approved. The coordinator is on it now' : self ? 'Marked done' : 'Approved. The coordinator picks it up at its next wake' })
      setOpen(false)
      queryClient.invalidateQueries({ queryKey: KEY })
    } catch (e) {
      host.notifyError(e, 'Could not send')
    } finally {
      setBusy(false)
    }
  }
  return h('div', { className: 'co-ap-item' }, text,
    open
      ? h('div', { className: 'co-ap-form' },
          h(Input, {
            value: note, autoFocus: true, placeholder: self ? 'Note (optional)' : 'Conditions or scope (optional)',
            onChange: e => setNote(e.target.value),
            onKeyDown: e => { if (e.key === 'Enter') send(); if (e.key === 'Escape') setOpen(false) }
          }),
          h(Button, { size: 'xs', disabled: busy, onClick: send }, busy ? 'Sending' : 'Send'),
          h(Button, { size: 'xs', variant: 'ghost', onClick: () => setOpen(false) }, 'Cancel'))
      : h('div', { className: 'co-ap-btns' }, h(Button, { size: 'xs', variant: self ? 'secondary' : 'default', onClick: () => setOpen(true) }, verb), moreBtn),
    dialog)
}

// What to check: the coordinator's NEEDS.md section + the files, PRs and cards it names (backend /detail)
function DetailDialog({ project, item, title, canApprove, verb, self, onClose, onApprove }) {
  const q = useQuery({
    queryKey: ['company', 'detail', project, item],
    queryFn: () => rest(`/detail?project=${encodeURIComponent(project)}&item=${encodeURIComponent(item)}`),
    staleTime: 60000
  })
  return h(Dialog, { open: true, onOpenChange: v => { if (!v) onClose() } },
    h(DialogContent, { style: { width: 'min(880px, 92vw)', maxWidth: 'min(880px, 92vw)' } },
      h(DialogHeader, null,
        h(DialogTitle, null, title),
        h(DialogDescription, null, 'What to check and the documents behind it. Approve and the coordinator goes ahead right away.')),
      h('div', { className: 'co-detail' },
        q.isLoading ? h(Loader, null)
          : q.data ? h(MessageTextContent, { media: false, text: q.data.text })
          : h('div', { className: 'co-sub' }, 'Could not load the details')),
      h('div', { className: 'co-detail-foot' },
        h(Button, { size: 'sm', variant: 'ghost', onClick: onClose }, 'Close'),
        canApprove ? h(Button, { size: 'sm', variant: self ? 'secondary' : 'default', onClick: onApprove }, verb) : null)))
}

// ── projects table · needs attention ──────────────
const num = (n, tone) => h('td', { className: 'n' }, h('span', { className: n ? tone || '' : 'co-zero', style: n && tone === 'live' ? { color: 'var(--ui-accent)' } : n && tone === 'bad' ? { color: 'var(--ui-red)' } : null }, n))

function Projects({ d, sel, onSel }) {
  return h(
    'table',
    { className: 'co-tbl' },
    h('thead', null, h('tr', null, h('th', null, 'Project'), h('th', null, ''), ['Queued', 'Running', 'Blocked', 'Done today'].map(t => h('th', { key: t, className: 'n' }, t)))),
    h('tbody', null,
      d.projects.map(p => {
        const st = p.status
        const run = d.slots.running.find(r => r.project === p.slug)
        const line = run ? `${run.title} · ${run.assignee} working` : [st.state, st.next].filter(Boolean).join(' · ') || (p.coordinator ? 'No STATUS_LINE yet' : '')
        return h('tr', { key: p.slug, className: sel === nodeKey(p) ? 'sel' : '', onClick: () => onSel(nodeKey(p)) },
          h('td', { style: { width: 150 } }, h('div', { style: { fontWeight: 600 } }, p.name), h('div', { className: 'small' }, stage(p.stage))),
          h('td', null, h('div', null, line),
            st.approvals?.length
              ? h('div', { className: 'small co-warm' }, `Needs you: ${st.approvals.join(', ')}`)
              : h('div', { className: 'small' }, st.mtime ? `STATUS_LINE ${stamp(st.mtime, d.day0)}` : '')),
          num(p.counts.ready), num(p.counts.running, 'live'), num(p.counts.blocked, 'bad'), num(p.counts.done_today))
      }))
  )
}

const ATT_DOT = { approval: 'need', rejected: 'need', blocked: 'need', cron: 'bad', overrun: 'bad', stale: 'stale' }
function Attention({ d }) {
  const name = s => d.projects.find(p => p.slug === s)?.name || s
  if (!d.attention.length) return h('div', { className: 'co-sub' }, 'All clear')
  return h('ul', { className: 'co-att' },
    d.attention.map((a, i) => h('li', { key: i }, h('span', { className: `co-dot ${ATT_DOT[a.kind] || ''}` }),
      a.kind === 'approval'
        ? h(ApproveItem, { project: a.project, item: a.text, action: a.action, label: `${name(a.project)}: ${a.text}`, sent: a.sent, plain: true })
        : h('span', null, `${name(a.project)}: ${a.text}`))))
}

// ── today's timeline ──────────────────────────────
function Timeline({ d }) {
  const firstRun = Math.min(...d.runs.map(r => r.started_at), ...d.projects.flatMap(p => (p.cron.wakes || []).map(w => w.at || Infinity)))
  const startH = Math.max(0, Math.min(8, Math.floor((firstRun - d.day0) / 3600)))
  const t0 = d.day0 + startH * 3600, span = (24 - startH) * 3600
  const pct = t => `${Math.max(0, Math.min(100, ((t - t0) / span) * 100))}%`
  const hours = []
  for (let x = startH; x <= 24; x += 2) hours.push(x)
  const ran = d.workers.filter(w => d.runs.some(r => r.profile === w.name))
  const coords = d.projects.some(p => p.cron.id)
  return h(
    'div',
    { className: 'co-tl' },
    h('div', { style: { display: 'flex', alignItems: 'center', marginBottom: 10 } },
      h('div', { className: 'co-label', style: { margin: 0 } }, `Today ${String(startH).padStart(2, '0')}:00–24:00`),
      h('div', { className: 'co-sp' }),
      h('div', { className: 'co-tl-legend' },
        ran.map(w => h('span', { key: w.name }, h('i', { style: { background: runColor(d, w.name) } }), w.name)),
        coords ? h('span', null, h('i', { style: { width: 1.5, height: 11, background: 'var(--ui-text-secondary)' } }), 'coordinator wake') : null,
        h('span', null, h('i', { style: { width: 9, height: 9, borderRadius: '50%', background: 'var(--ui-red)' } }), 'failed'))),
    h('div', { style: { position: 'relative' } },
      d.now >= t0
        ? h('div', { style: { position: 'absolute', left: 128, right: 0, top: 0, bottom: 0 } },
            h('div', { className: 'co-tl-now', style: { left: pct(d.now) } }, h('span', null, 'now')))
        : null,
      d.projects.map(p =>
        h('div', { key: p.slug, className: 'co-tl-row' },
          h('span', null, p.name),
          h('div', { className: 'co-tl-track' },
            d.runs.filter(r => r.project === p.slug).map((r, i) => {
              const end = r.ended_at || d.now
              return h(Fragment, { key: i },
                h('div', {
                  className: 'co-tl-bar', title: `${r.profile} · ${r.title || r.task_id} · ${hhmm(r.started_at)}–${r.ended_at ? hhmm(r.ended_at) : 'running'}`,
                  style: { left: pct(r.started_at), width: `calc(${pct(end)} - ${pct(r.started_at)})`, background: runColor(d, r.profile), opacity: r.ended_at ? 1 : 0.75 }
                }),
                FAIL.has(r.outcome) ? h('div', { className: 'co-tl-fail', style: { left: pct(end) } }) : null)
            }),
            (p.cron.wakes || []).filter(w => w.at).map((w, i) =>
              h('div', { key: 'w' + i, className: 'co-tl-tick', title: `Wake ${hhmm(w.at)} · ${w.status}`, style: { left: pct(w.at), background: w.status === 'failed' ? 'var(--ui-red)' : undefined } })),
            p.cron.enabled && p.cron.next && p.cron.next < d.day0 + 86400
              ? h('div', { className: 'co-tl-tick', title: `Next wake ${hhmm(p.cron.next)}`, style: { left: pct(p.cron.next), opacity: 0.35 } })
              : null)))),
    h('div', { className: 'co-tl-axis' }, hours.map(x => h('span', { key: x, style: { left: pct(d.day0 + x * 3600) } }, `${x}:00`)))
  )
}

// ── page ──────────────────────────────────────────
function Summary({ d }) {
  const ap = d.attention.filter(a => a.kind === 'approval').length
  const bl = d.projects.reduce((n, p) => n + p.counts.blocked, 0)
  const nw = d.next_wake
  return h('div', { className: 'co-sum' },
    h('div', null,
      h('div', null, h('div', { className: 'co-label', style: { margin: 0 } }, 'Running'), h('div', { className: 'co-big' }, `${d.slots.running.length} / ${d.slots.max ?? '?'}`)),
      d.slots.running.length
        ? d.slots.running.map(r => {
            const el = d.now - (r.started_at || d.now), max = r.max_runtime || 7200
            return h('div', { key: r.id, className: 'co-slot' },
              h('div', null, h('b', null, `${r.project} · ${r.assignee}`)),
              h('div', { className: 'co-sub', style: { marginTop: 4 } }, `${dur(el)} / ${dur(max)}`),
              h('div', { className: `co-bar${el > max ? ' over' : ''}` }, h('i', { style: { width: `${Math.min(100, (el / max) * 100)}%` } })))
          })
        : h('div', { className: 'co-sub', style: { paddingTop: 22 } }, 'No cards running')),
    d.features?.approvals
      ? h('div', null, h('div', { className: 'co-label', style: { margin: 0 } }, 'Needs you'), h('div', { className: `co-big${ap ? ' co-warm' : ''}` }, ap))
      : null,
    h('div', null, h('div', { className: 'co-label', style: { margin: 0 } }, 'Blocked'), h('div', { className: `co-big${bl ? ' co-warm' : ''}` }, bl)),
    nw
      ? h('div', null, h('div', { className: 'co-label', style: { margin: 0 } }, 'Next wake'),
          h('div', { className: 'co-big' }, hhmm(nw[0]), h('span', { className: 'co-sub', style: { fontWeight: 400, marginLeft: 12 } }, nw[1])))
      : null
  )
}

function Page() {
  const q = useOverview()
  const d = q.data
  const [pick, setPick] = useState(null)
  if (q.isLoading) return h('div', { className: 'co' }, h(Loader, null))
  if (!d)
    return h('div', { className: 'co' },
      h(ErrorState, {
        title: 'Could not load Auto Company',
        description: 'Check that company is enabled (plugins.enabled in config.yaml) and the gateway is running.'
      }, h(Button, { variant: 'secondary', size: 'sm', onClick: () => q.refetch() }, 'Retry')))
  const first = d.projects.find(p => p.status.approvals?.length) || d.projects[0]
  const sel = pick || (first ? nodeKey(first) : 'owner')
  return h('div', { className: 'co' },
    h('style', null, CSS),
    h('div', { className: 'co-head' },
      h('h1', null, 'Auto Company'),
      h('span', { className: 'co-sub' }, `${d.projects.length} projects · ${d.workers.length} workers`),
      h('div', { className: 'co-sp' }),
      h('span', { className: 'co-sub' }, `Updated ${hhmm(d.now)} · every 30s`),
      h(Button, { variant: 'secondary', size: 'sm', onClick: () => openKanban(null) }, 'Open Kanban')),
    h(Summary, { d }),
    h('div', { className: 'co-sec co-grid' },
      h('div', null,
        h('div', { style: { display: 'flex' } }, h('div', { className: 'co-label' }, 'Team'), h('div', { className: 'co-sp' }), h('div', { className: 'co-label' }, 'Blue line = worker running a card for that project')),
        h(Org, { d, sel, onSel: setPick })),
      h(Detail, { d, sel })),
    h('div', { className: 'co-sec co-grid' },
      h('div', null, h('div', { className: 'co-label' }, 'Projects'), h(Projects, { d, sel, onSel: setPick })),
      h('div', null, h('div', { className: 'co-label' }, 'Needs attention'), h(Attention, { d }))),
    h('div', { className: 'co-sec' }, h(Timeline, { d }))
  )
}

function StatusChip() {
  const { data: d } = useOverview()
  if (!d) return null
  const ap = d.attention.filter(a => a.kind === 'approval').length
  const bl = d.projects.reduce((n, p) => n + p.counts.blocked, 0)
  const live = d.slots.running.length > 0
  const rest = [d.features?.approvals ? `${ap} for you` : null, `${bl} blocked`, d.next_wake ? `next ${hhmm(d.next_wake[0])}` : null].filter(Boolean)
  return h('button', { type: 'button', className: 'co-chip', onClick: () => host.navigate(PATH), title: 'Auto Company' },
    h('style', null, CSS),
    h('span', { className: `co-dot ${live ? 'live' : ''}` }), `Running ${d.slots.running.length}/${d.slots.max ?? '?'}`,
    h('span', { className: `co-dot ${ap ? 'need' : ''}` }), rest.join(' · '))
}

export default {
  id: 'company',
  name: 'Auto Company',
  description: 'Your Hermes agents as a team: org chart, running slots, projects, approvals, today’s timeline',
  register(ctx) {
    rest = ctx.rest
    ctx.registerMany([
      { id: 'page', area: ROUTES_AREA, data: { path: PATH }, render: () => h(Page) },
      { id: 'nav', area: SIDEBAR_NAV_AREA, data: { path: PATH, label: 'Auto Company', codicon: 'organization' } },
      { id: 'chip', area: STATUSBAR_AREAS.right, order: 110, render: () => h(StatusChip) }
    ])
  }
}
