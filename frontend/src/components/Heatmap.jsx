import { useEffect, useRef, useState } from 'react'
import { fmtVol, fmtDate, isoOf, todayISO, MONTHS, weekStartOf, weekDayOffset } from '../lib/format.js'
import { workoutDay, workoutDuration, sessionVolume } from '../lib/history.js'
import { t, tn, dateLocale } from '../lib/i18n.js'
import { tappable } from '../lib/use-sheet-keyboard.js'
import { Segmented } from './ui.jsx'
import Icon from './Icon.jsx'
import { dayNoteOf, dayNoteLine } from '../lib/day-notes.js'
import { monthsSpan, monthGrid } from '../lib/nutri/stats-extra.js'

const normalizeMetric = value => value === 'vol' ? 'vol' : 'time'

// GitHub-style activity heatmap, shaded by the selected time or volume metric per day.
// With `counts` ({ 'YYYY-MM-DD': n }) it draws those instead, with no Time/Volume switch: the
// progress-photo gallery's chart of the days that have photos (#949). `legend` is then the
// [fewer, more] words at the ends of the scale and `countLabel(n)` a day's tooltip.
// With `calendar` (fork, the Stats activity card) the same days and shades are a month calendar
// instead: one month at a time, swiped sideways like the effort calendar, each day with its time or volume.
export default function Heatmap({ S, onDay, metric: selectedMetric, onMetricChange, counts, legend, countLabel, calendar }) {
  const wrapRef = useRef(null)
  const [localMetric, setLocalMetric] = useState(() => normalizeMetric(selectedMetric ?? S?.heatmapMetric))
  // Scrolled to today on the next frame, not inside the mount: reading scrollWidth there forced a
  // layout while the rest of Stats was still mounting (review 1.4.6).
  useEffect(() => {
    const id = requestAnimationFrame(() => { if (wrapRef.current) wrapRef.current.scrollLeft = wrapRef.current.scrollWidth })
    return () => cancelAnimationFrame(id)
  }, [])

  const metric = normalizeMetric(selectedMetric ?? localMetric)
  const metricValue = counts ? 'n' : metric === 'vol' ? 'vol' : 'min'
  const changeMetric = value => {
    const next = normalizeMetric(value)
    if (selectedMetric == null) setLocalMetric(next)
    onMetricChange?.(next)
  }

  const agg = {}
  if (counts) {
    for (const [day, n] of Object.entries(counts)) if (n > 0) agg[day] = { n }
  } else (S.workouts || []).forEach(w => {
    const day = workoutDay(w)
    if (!day) return
    const a = agg[day] = agg[day] || { n: 0, vol: 0, min: 0 }
    a.n++
    // Recounted from the sets (sessionVolume), so units, per-side and the warm-up switch apply.
    a.vol += sessionVolume(w, S)
    a.min += Math.max(0, Math.round(workoutDuration(w) / 60000))
  })
  const values = Object.values(agg).map(a => a[metricValue]).filter(v => v > 0).sort((a, b) => a - b)
  const q = p => (values.length ? values[Math.min(values.length - 1, Math.floor(p * values.length))] : 0)
  const t1 = q(0.25), t2 = q(0.5), t3 = q(0.75)
  const level = a => !a ? 0 : !a[metricValue] ? 1 : a[metricValue] >= t3 ? 4 : a[metricValue] >= t2 ? 3 : a[metricValue] >= t1 ? 2 : 1

  if (calendar && !counts) return <>
    <Segmented value={metric} onChange={changeMetric}
      options={[{ value: 'time', label: t('Time') }, { value: 'vol', label: t('Volume') }]} />
    <MonthCalendar S={S} agg={agg} level={level} metric={metric} onDay={onDay} />
  </>

  const today = new Date(); today.setHours(12, 0, 0, 0)
  const ws = weekStartOf(S)
  const end = new Date(today); end.setDate(today.getDate() - weekDayOffset(today.getDay(), ws))
  const start = new Date(end); start.setDate(end.getDate() - 52 * 7)

  const dayLabels = Array(7).fill(null)
  dayLabels[weekDayOffset(1, ws)] = 'Mon'
  dayLabels[weekDayOffset(3, ws)] = 'Wed'
  dayLabels[weekDayOffset(5, ws)] = 'Fri'

  const months = [], cols = []
  let lastMonth = -1
  for (let wk = 0; wk <= 52; wk++) {
    const colStart = new Date(start); colStart.setDate(start.getDate() + wk * 7)
    const mo = colStart.getMonth()
    const showM = mo !== lastMonth && colStart.getDate() <= 7 && wk < 51
    months.push(<span key={wk}>{showM ? t(MONTHS[mo]) : ''}</span>)
    if (colStart.getDate() <= 7) lastMonth = mo
    const cells = []
    for (let d = 0; d < 7; d++) {
      const day = new Date(colStart); day.setDate(colStart.getDate() + d)
      const key = isoOf(day)
      const a = agg[key]
      // A day off with a note (#261): outlined, its note in the tooltip, and tappable like a
      // trained day so the note can be read (and changed) on a phone too.
      const note = !counts && !a && dayNoteOf(S, key)
      const cls = 'hm-c l' + level(a) + (note ? ' noted' : '') + (key === todayISO() ? ' today' : '') + (day > today ? ' future' : '')
      cells.push(<div key={d} className={cls}
        title={key + (a && counts ? ` · ${countLabel ? countLabel(a.n) : a.n}` : a ? ` · ${tn('{0} workout', '{0} workouts', a.n)} · ${t('{0} min', a.min)} · ${fmtVol(a.vol, S.unit)}` : note ? ` · ${dayNoteLine(note, t)}` : '')}
        {...tappable(a || note ? () => onDay?.(key) : undefined)} />)
    }
    cols.push(<div key={wk} className="hm-col">{cells}</div>)
  }

  const [less, more] = counts ? (legend || ['', '']) : [t(metric === 'vol' ? 'Less volume' : 'Less time'), t(metric === 'vol' ? 'More volume' : 'More time')]
  return <>
    {!counts && <Segmented value={metric} onChange={changeMetric}
      options={[{ value: 'time', label: t('Time') }, { value: 'vol', label: t('Volume') }]} />}
    <div className="hm-wrap" ref={wrapRef}>
      <div className="hm-months" style={{ marginInlineStart: 30 }}>{months}</div>
      <div className="hm-body">
        <div className="hm-days">{dayLabels.map((lbl, i) => <span key={i}>{lbl ? t(lbl) : ''}</span>)}</div>
        <div className="hm-grid">{cols}</div>
      </div>
    </div>
    <div className="hm-legend">{less} <div className="hm-c l0" /><div className="hm-c l1" /><div className="hm-c l2" /><div className="hm-c l3" /><div className="hm-c l4" /> {more}</div>
  </>
}

// The month calendar of the Stats activity card (fork): the heatmap's days and shades, a month at a time.
// Swiped sideways (a transform track, as the effort calendar in Stats.jsx), arrows for the same.
const compactVol = v => {
  if (!(v > 0)) return ''
  if (v < 1000) return String(Math.round(v))
  const k = v / 1000
  return (k >= 100 ? Math.round(k) : Math.round(k * 10) / 10) + 'k'
}
function MonthCalendar({ S, agg, level, metric, onDay }) {
  const today = todayISO()
  const noteDays = {}
  for (const k of Object.keys((S && S.dayNotes) || {})) if (dayNoteOf(S, k)) noteDays[k] = true
  const months = monthsSpan({ ...noteDays, ...agg }, today)
  const [at, setAt] = useState(months.length - 1)
  useEffect(() => { setAt(months.length - 1) }, [months.length])
  const [dx, setDx] = useState(0)
  const drag = useRef(null)
  const moved = useRef(false)
  const cur = Math.min(Math.max(0, at), months.length - 1)
  const go = i => setAt(Math.max(0, Math.min(months.length - 1, i)))
  const onDown = e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    drag.current = { x: e.clientX, y: e.clientY, dx: 0, dir: null }
    moved.current = false
  }
  const onMove = e => {
    const d = drag.current
    if (!d) return
    const mx = e.clientX - d.x, my = e.clientY - d.y
    if (!d.dir) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return
      d.dir = Math.abs(mx) > Math.abs(my) ? 'x' : 'y'
      if (d.dir === 'x') { moved.current = true; try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* not ours */ } }
    }
    if (d.dir !== 'x') return
    const edge = (cur === 0 && mx > 0) || (cur === months.length - 1 && mx < 0)
    d.dx = edge ? mx / 3 : mx
    setDx(d.dx)
  }
  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (d && d.dir === 'x' && Math.abs(d.dx) > 50) go(cur + (d.dx < 0 ? 1 : -1))
    setDx(0)
  }
  const loc = dateLocale()
  const monthName = ym => new Intl.DateTimeFormat(loc, { year: 'numeric', month: 'long' }).format(new Date(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 15))
  const ws = weekStartOf(S)
  const heads = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(loc, { weekday: 'narrow' }).format(new Date(2026, 1, 1 + ((ws + i) % 7), 12)))
  const timeText = m => (m >= 60 ? t('{0} h', Math.floor(m / 60)) + (m % 60 ? ' ' + t('{0} min', m % 60) : '') : t('{0} min', m))
  const ym = months[cur]
  let n = 0, min = 0, vol = 0
  for (const [d, a] of Object.entries(agg)) if (d.startsWith(ym)) { n += a.n; min += a.min; vol += a.vol }
  const [less, more] = [t(metric === 'vol' ? 'Less volume' : 'Less time'), t(metric === 'vol' ? 'More volume' : 'More time')]
  return <div className="ecal acal" data-activity-calendar>
    <div className="row between ecal-head">
      <button type="button" className="iconbtn" onClick={() => go(cur - 1)} disabled={cur <= 0} aria-label={t('Previous month')}><Icon name="chevronLeft" /></button>
      <b className="ecal-month" aria-live="polite">{monthName(ym)}</b>
      <button type="button" className="iconbtn" onClick={() => go(cur + 1)} disabled={cur >= months.length - 1} aria-label={t('Next month')}><Icon name="chevronRight" /></button>
    </div>
    <div className="ecal-strip" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
      <div className={'ecal-track' + (dx ? ' dragging' : '')} style={{ transform: `translateX(calc(${-cur * 100}% + ${Math.round(dx)}px))` }}>
      {months.map((m, mi) => <div key={m} className="ecal-month-p" aria-label={monthName(m)} aria-hidden={mi === cur ? undefined : 'true'}>
        <div className="ecal-wd">{heads.map((h, i) => <span key={i}>{h}</span>)}</div>
        {monthGrid(m, ws).map((wk, i) => <div key={i} className="ecal-wk">{wk.map((d, j) => {
          if (!d) return <span key={j} className="ecal-d off" />
          const a = agg[d]
          const note = !a && noteDays[d] ? dayNoteOf(S, d) : null
          const cls = 'ecal-d l' + level(a) + (note ? ' noted' : '') + (d === today ? ' today' : '') + (d > today ? ' future' : '')
          const say = a ? [fmtDate(d, true), tn('{0} workout', '{0} workouts', a.n), a.min ? timeText(a.min) : '', a.vol > 0 ? fmtVol(a.vol, S.unit) : ''].filter(Boolean).join(' · ')
            : note ? fmtDate(d, true) + ' · ' + dayNoteLine(note, t) : undefined
          const val = a ? (metric === 'vol' ? compactVol(a.vol) : a.min ? a.min + '′' : '') : ''
          return <button key={j} type="button" className={cls} disabled={!a && !note} aria-label={say} title={say}
            tabIndex={mi === cur ? undefined : -1}
            onClick={a || note ? () => { if (!moved.current) onDay?.(d) } : undefined}>
            <span className="ecal-n">{+d.slice(8)}</span>
            {a && <span className="ecal-t">{val || '•'}</span>}
          </button>
        })}</div>)}
      </div>)}
      </div>
    </div>
    <div className="ecal-legend small dim">{less} <i className="ecal-d l1" /><i className="ecal-d l2" /><i className="ecal-d l3" /><i className="ecal-d l4" /> {more}</div>
    <div className="ecal-sum" data-acal-sum>{n
      ? [tn('{0} workout', '{0} workouts', n), min ? timeText(min) : t('No time saved'), vol > 0 ? fmtVol(vol, S.unit) : ''].filter(Boolean).join(' · ')
      : t('No workouts this month')}</div>
    <div className="small dim ecal-note">{t('Swipe sideways for other months.')}</div>
  </div>
}
