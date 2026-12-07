// 통계 화면과 식단 탭에 더한 것들의 계산 (views/Stats.jsx, views/Nutrition.jsx).
// 화면 없이 테스트할 수 있게 여기 둔다: 3대 운동과 합계, 날짜별 강도·시간(달력), 인바디 체성분
// 추이, 운동량과 섭취 칼로리. 새 추정은 만들지 않는다: 1RM은 openGym의 추정(lib/onerm.js),
// 강도는 openGym의 세트 강도(lib/effort.js, lib/recovery.js), 유지선은 사용자가 정한 값.

import { EXIDX } from '../exercises.js'
import { workoutDay, workoutDuration, sessionVolume } from '../history.js'
import { isWarmupRow, modeForSet } from '../workout-model.js'
import { best1RM } from '../onerm.js'
import { exView } from '../ex-unit.js'
import { weekDayOffset, isoOf } from '../format.js'
import { nutriOf, summarizeDay, dayWorkouts } from './state.js'

/* ---------------- 3대 운동 ---------------- */

// 종목마다 그 종목으로 치는 목록 운동 (lib/strength-level.js의 squat·deadlift·bench와 같고,
// 벤치에는 인클라인 바벨 벤치프레스를 더한다). 순서는 스쿼트, 데드리프트, 벤치.
export const BIG3 = [
  { key: 'squat', ids: ['0043', '3593'] },
  { key: 'deadlift', ids: ['0032', '0117'] },
  { key: 'bench', ids: ['0025', '0047'] },
]

const doneCount = S => {
  const n = new Map()
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    for (const e of Array.isArray(w?.entries) ? w.entries : []) {
      if ((e.sets || []).some(s => s && s.done && !isWarmupRow(s))) n.set(e.id, (n.get(e.id) || 0) + 1)
    }
  }
  return n
}

/** 기록이 있는 3대 운동의 id: 종목 순서대로, 한 종목에 둘 이상이면 많이 한 쪽부터 */
export function big3Ids(S) {
  const n = doneCount(S)
  return BIG3.flatMap(l => l.ids.filter(id => n.has(id) && EXIDX[id]).sort((a, b) => n.get(b) - n.get(a)))
}

/**
 * 3대 합계: 종목마다 가장 높은 추정 1RM(그 운동의 단위로 읽은 기록, best1RM)과 그 합.
 * 세 종목이 다 있어야 합계가 있다. parts: [{ key, id, est, w, r, d }] (기록 없는 종목은 key만)
 */
export function big3Total(S) {
  const parts = BIG3.map(l => {
    let best = null
    for (const id of l.ids) {
      if (!EXIDX[id]) continue
      const b = best1RM(exView(S, id), id)
      if (b && b.est > 0 && (!best || b.est > best.est)) best = { ...b, id }
    }
    return { key: l.key, ...(best || {}) }
  })
  const have = parts.filter(p => p.est > 0)
  return { parts, total: have.length === BIG3.length ? have.reduce((n, p) => n + p.est, 0) : null }
}

/** 그날 이 운동의 총운동량: 세트마다 무게 × 횟수를 더한 값 (openGym의 볼륨 계산 그대로, 워밍업 규칙 포함) */
export const exerciseVolume = (w, id, S) =>
  sessionVolume({ ...w, entries: (Array.isArray(w?.entries) ? w.entries : []).filter(e => e && e.id === id) }, S)

/* ---------------- 날짜별 강도·시간 (달력) ---------------- */

const normRir = r => (r == null ? null : typeof r === 'number' ? { rir: r, estimated: false }
  : { rir: r.rir, estimated: r.source ? r.source !== 'logged' : !!r.estimated })

/**
 * 날짜마다 운동한 것: { 'YYYY-MM-DD': { n, min, vol, sets, rated, est, rir } }.
 * rir은 그날 끝낸 본세트의 평균 RIR (resolve: 세트 → RIR, Stats의 강도 카드와 같은 읽기), 없으면 null.
 * min은 기록된 운동 시간(시작~끝)의 합이라, 시간이 없는 기록(가져온 기록 등)은 0.
 */
export function trainingByDay(S, resolve) {
  const out = {}
  for (const w of Array.isArray(S?.workouts) ? S.workouts : []) {
    const day = workoutDay(w)
    if (!day) continue
    const a = out[day] || (out[day] = { n: 0, min: 0, vol: 0, sets: 0, rated: 0, est: 0, sum: 0, rir: null })
    a.n++
    a.min += Math.max(0, Math.round((workoutDuration(w) || 0) / 60000))
    a.vol += sessionVolume(w, S)
    for (const e of Array.isArray(w.entries) ? w.entries : []) {
      for (const s of Array.isArray(e?.sets) ? e.sets : []) {
        if (!s || !s.done || isWarmupRow(s) || modeForSet(s, e.target) === 'cardio') continue
        a.sets++
        const r = resolve ? normRir(resolve(s, w, e)) : null
        if (!r || r.rir == null) continue
        if (r.estimated) a.est++
        else a.rated++
        a.sum += r.rir
      }
    }
  }
  for (const a of Object.values(out)) {
    const k = a.rated + a.est
    a.rir = k ? a.sum / k : null
    delete a.sum
  }
  return out
}

/** 달력의 진하기 (0 운동 없음 · 1~4): RIR이 낮을수록(실패에 가까울수록) 진하다. 강도를 모르면 1 */
export const effortLevel = a => (!a ? 0 : a.rir == null ? 1 : a.rir <= 1 ? 4 : a.rir <= 2 ? 3 : a.rir <= 3 ? 2 : 1)

/** 달력에 보일 달: 첫 운동이 있는 달부터 이번 달까지, 'YYYY-MM' (최대 months개) */
export function monthsSpan(days, today, months = 36) {
  const first = Object.keys(days || {}).sort()[0] || today
  const out = []
  let y = +today.slice(0, 4), m = +today.slice(5, 7)
  const stop = first.slice(0, 7)
  for (let i = 0; i < months; i++) {
    const k = `${y}-${String(m).padStart(2, '0')}`
    out.unshift(k)
    if (k <= stop) break
    if (--m === 0) { m = 12; y-- }
  }
  return out
}

/** 한 달의 칸: 주마다 7칸 ['YYYY-MM-DD' | null], 주의 첫날은 ws (0 일요일, 1 월요일, 6 토요일) */
export function monthGrid(ym, ws = 1) {
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7)
  const first = new Date(y, m - 1, 1, 12)
  const lead = weekDayOffset(first.getDay(), ws)
  const n = new Date(y, m, 0, 12).getDate()
  const cells = Array(lead).fill(null)
  for (let d = 1; d <= n; d++) cells.push(isoOf(new Date(y, m - 1, d, 12)))
  while (cells.length % 7) cells.push(null)
  const weeks = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

/** 한 달의 합: 운동 횟수, 시간(분), 볼륨, 평균 RIR (세트 수로 가중) */
export function monthSum(days, ym) {
  let n = 0, min = 0, vol = 0, k = 0, sum = 0, est = 0, rated = 0
  for (const [d, a] of Object.entries(days || {})) {
    if (!d.startsWith(ym)) continue
    n += a.n; min += a.min; vol += a.vol
    const c = a.rated + a.est
    if (a.rir != null && c) { sum += a.rir * c; k += c; est += a.est; rated += a.rated }
  }
  return { n, min, vol, rir: k ? sum / k : null, est, rated }
}

/* ---------------- 인바디 체성분 ---------------- */

/**
 * 인바디 기록 한 값의 추이 (field: 'pbf' 체지방률, 'smm' 골격근량 …). 식단 기록의 판단 규칙대로
 * 기준 조건(오전·공복·운동 전, std) 측정만 잇는다: 조건이 다르면 체성분은 비교하지 않는다.
 * { points: [{ t, y, d, note }], left: 빠진 측정 수 }
 */
export function inbodySeries(S, field) {
  const list = (nutriOf(S).inbody || []).filter(e => e && e.v && e.v[field] != null && /^\d{4}-\d{2}-\d{2}$/.test(e.date || ''))
  const std = list.filter(e => e.std).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return {
    points: std.map(e => ({ t: new Date(e.date + 'T09:00:00').getTime(), y: Number(e.v[field]), d: e.date, note: e.cond || undefined })),
    left: list.length - std.length,
  }
}

/* ---------------- 운동량과 섭취 칼로리 ---------------- */

/**
 * 날짜마다: 먹은 칼로리와 그날 유지선(energy.js: 생활 계수 × 기초대사량 + 그날 운동 소모, 계산할 자료가
 * 없으면 기준의 운동일·쉬는 날 값)의 차이, 그날 운동 소모와 볼륨. 식단 기록이 없는 날은 칼로리 칸이
 * 비어 있다(eaten null). 일부만 기록한 날은 partial. 최근 날짜가 먼저.
 * [{ date, type, eaten, maint, diff, ex, partial, vol, sets, n }]
 */
export function kcalVsTraining(S, days, today) {
  const out = []
  const N = nutriOf(S)
  for (let i = 0; i < days; i++) {
    const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() - i)
    const date = isoOf(d)
    const ws = dayWorkouts(S, date)
    const has = !!(N.days[date] && (N.days[date].items || []).length)
    const s = summarizeDay(S, date, today)
    const maint = s.m ? s.m.total : N.settings && N.settings.maint ? N.settings.maint[s.type] : null
    const eaten = has ? s.tot.k : null
    out.push({
      date, type: s.type, eaten, maint: maint ?? null,
      diff: eaten != null && maint != null ? eaten - maint : null,
      ex: s.m ? s.m.ex : null, partial: !!s.partial,
      vol: ws.reduce((n, w) => n + w.vol, 0), sets: ws.reduce((n, w) => n + w.sets, 0), n: ws.length,
    })
  }
  return out
}

/** 위 줄들의 평균: 운동일·쉬는 날 칼로리 차이(일부만 기록한 날은 빼고), 운동한 날 볼륨 */
export function kcalVsTrainingSum(rows) {
  const avg = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null)
  const by = t => rows.filter(r => r.type === t && r.diff != null && !r.partial).map(r => r.diff)
  const trained = rows.filter(r => r.vol > 0)
  return {
    workout: avg(by('workout')), rest: avg(by('rest')),
    workoutDays: by('workout').length, restDays: by('rest').length,
    vol: avg(trained.map(r => r.vol)), volDays: trained.length,
  }
}
