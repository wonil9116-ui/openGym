// 유지선 자동 계산 (식단 탭): 인바디·체중·운동·식단 기록이 쌓일 때마다 다시 계산한다.
//
//   그날 유지선 = 생활 계수 k × 그날 기초대사량 + 그날 운동 소모
//
// 기초대사량: 기준 조건(오전·공복·운동 전) 인바디의 제지방으로 a + b × 제지방 (기준 탭 값, 기본은
//   Cunningham 1991의 370 + 21.6 × 제지방). 그날까지의 가장 최근 측정, 그 앞에 없으면 그 뒤 첫 측정.
//   인바디가 하나도 없으면 체중(kg)을 대신 쓰고, k는 체중 1kg당 kcal이 된다.
// 운동 소모: openGym 운동 기록마다 (MET 5 − 1) × 체중 × 운동 시간 (active-energy.js의 activeKcal과 같은 값).
//   시간이 없는 기록(다른 앱에서 가져온 기록 등)은 시간이 있는 최근 20회 길이의 중앙값으로 계산한다.
//   첫 보정 전에는 시작값의 '운동 1회 소모'를 쓴다: 시작 k가 그 값으로 구해졌으니 같은 값이어야 맞는다.
// k 시작값: 체중이 거의 그대로였던 기간의 하루 평균 섭취(관찰한 평균 유지선), 그때의 운동 1회 소모와 주당
//   횟수, 그 기간의 마지막 날로 k = (평균 유지선 − 1회 소모 × 주당 횟수 ÷ 7) ÷ 그날 기초대사량.
//   시작값을 넣지 않았으면 기준 탭의 예전 유지선(쉬는 날 값, 운동일 − 쉬는 날 = 1회 소모)으로 시작한다.
// 보정: 오늘을 뺀 최근 28일 중 식단을 다 기록한 날이 21일 이상이고 체중 기록이 4번 이상이면 그 기간으로
//   k를 다시 구한다. 관찰 유지선 = 섭취 평균 − 몸에 쌓인 에너지(하루, 빠지면 음수),
//   k = (관찰 유지선 − 기간 운동 소모 평균) ÷ 기간 기초대사량 평균. 그 기간에 실제로 한 운동의 소모를
//   빼고 구하니, 운동 소모는 운동일과 쉬는 날 사이에 나누는 일만 하고 평균은 관찰값 그대로다(이중계산 없음).
//   조건이 안 되면 조건이 됐던 가장 최근 28일의 값, 그것도 없으면 시작값을 쓴다.
// 몸에 쌓인 에너지: 기간 체중 회귀 기울기를 체지방·제지방으로 나눠 kg당 9,440·1,816kcal (Hall 2008:
//   39.5·7.6 MJ/kg). 나누는 비율은 기준 조건 인바디 제지방의 추세(56일 넘게 떨어진 측정 2번 이상, 회귀)로
//   제지방 속도를 정하고 나머지를 체지방으로. 그런 인바디가 없으면 Forbes 식: 제지방 몫 =
//   10.4 ÷ (10.4 + 체지방량). 체지방량은 인바디, 없으면 BMI·나이·성별로 Deurenberg 1991 식.
// 범위(±)는 체중 회귀 기울기의 표준오차만 반영한다 (식단 기록 오차, 인바디 오차는 빠져 있다).
//
// 모든 날을 지금 추정한 k로 계산한다: 보정이 바뀌면 지난 날의 유지선도 새 추정으로 다시 계산된다.
// state.js와 서로 가져다 쓰지만(summarizeDay ↔ 이 파일), 둘 다 함수 안에서만 쓰니 불러오는 순서와 상관없다.
import * as C from './calc.js'
import { nutriOf, weightPoints } from './state.js'
import { workoutDay } from '../history.js'
import { activeKcal, MET, MAX_HOURS } from '../active-energy.js'
import { hasCompletedWork } from '../workout-model.js'
import { todayISO } from '../format.js'

export const RHO_FAT = 9440       // kcal/kg 체지방 (Hall 2008, 39.5 MJ/kg)
export const RHO_LEAN = 1816      // kcal/kg 제지방 (Hall 2008, 7.6 MJ/kg)
export const FORBES_C = 10.4      // Forbes: Δ제지방/Δ체중 = 10.4 ÷ (10.4 + 체지방량)
export const BMR_DEFAULT = { a: 370, b: 21.6 }   // Cunningham 1991
export const STRENGTH_MET = MET.strength_training
/** 자동 보정 조건: 오늘을 뺀 최근 days일 중 식단 diet일, 체중 weigh번 */
export const CAL = { days: 28, diet: 21, weigh: 4 }
/** 인바디 제지방 추세를 쓰는 조건: 측정 사이가 span일 넘게, 기간 끝 back일 앞부터 ahead일 뒤까지의 측정 */
export const LEAN = { span: 56, back: 180, ahead: 30 }
const RECENT_TIMED = 20      // 시간 중앙값은 시간이 있는 최근 20회로
const MIN_TIMED_MIN = 10     // 10분이 안 되는 기록은 시간을 모르는 것으로 (기록만 남긴 세션)
const SCAN_DAYS = 365        // 조건이 됐던 28일을 1년 앞까지 찾는다
// 기록 실수(체중 오타 등)로 나온 값을 걸러 내는 넓은 울타리. 이 밖이면 그 기간은 보정에 쓰지 않고 이유를 보여 준다.
export const K_FENCE = { bmr: [0.8, 2.5], weight: [15, 75] }

const DAY_MS = 86400000
const dateOf = x => new Date(x * DAY_MS).toISOString().slice(0, 10)
const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
const median = xs => { const a = [...xs].sort((p, q) => p - q), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2 }

/** 날짜 순 [{ x }]에서 x 이하의 마지막 것, 없으면 첫 것 */
function nearest(list, x) {
  if (!list.length) return null
  let lo = 0, hi = list.length - 1, at = -1
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid].x <= x) { at = mid; lo = mid + 1 } else hi = mid - 1 }
  return list[at >= 0 ? at : 0]
}

/** 최소제곱 직선 [{x, y}] → { slope, icpt, se, n } (기울기 표준오차는 점이 3개 이상일 때) */
export function fitLine(pts) {
  const n = pts.length
  if (n < 2) return null
  let mx = 0, my = 0
  for (const p of pts) { mx += p.x; my += p.y }
  mx /= n; my /= n
  let sxy = 0, sxx = 0
  for (const p of pts) { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2 }
  if (!sxx) return null
  const slope = sxy / sxx, icpt = my - slope * mx
  let ssr = 0
  for (const p of pts) ssr += (p.y - (icpt + slope * p.x)) ** 2
  return { slope, icpt, n, se: n > 2 ? Math.sqrt(ssr / (n - 2) / sxx) : null }
}

/**
 * 그날 식단을 보정에 쓸 수 있는지: { k } 또는 { why }.
 * why: none(기록 없음) · partial('일부만 기록' 표시) · empty(매일 기본 포함만 있음) · unknown(칼로리 모르는 항목)
 */
export function intakeOf(day) {
  if (!day || !Array.isArray(day.items)) return { why: 'none' }
  if (day.partial) return { why: 'partial' }
  if (!day.items.some(it => it && it.meal !== '기본')) return { why: 'empty' }
  if (day.items.some(it => it && (it.k === null || it.k === undefined || it.k === '' || isNaN(+it.k)))) return { why: 'unknown' }
  return { k: day.items.reduce((n, it) => n + (+(it && it.k) || 0), 0) }
}

/** Deurenberg 1991: 체지방률 = 1.2 × BMI + 0.23 × 나이 − 10.8 × 성별(남 1, 여 0) − 5.4 */
export function deurenbergFat(kg, heightCm, age, sex) {
  if (!(kg > 0) || !(heightCm > 0) || !(age > 0) || (sex !== 'male' && sex !== 'female')) return null
  const bmi = kg / (heightCm / 100) ** 2
  const pct = 1.2 * bmi + 0.23 * age - 10.8 * (sex === 'male' ? 1 : 0) - 5.4
  return pct > 0 ? kg * pct / 100 : null
}

const hoursOf = w => {
  const s = Number(w && w.start), e = Number(w && w.end)
  if (!(s > 0) || !(e > s)) return null
  const h = (e - s) / 3600e3
  return h * 60 >= MIN_TIMED_MIN ? Math.min(MAX_HOURS, h) : null
}
const didWork = w => !!w && (Array.isArray(w.entries) ? w.entries : []).some(e => (Array.isArray(e && e.sets) ? e.sets : []).some(hasCompletedWork))

/* ---------------- 자료 모으기 ---------------- */

function prep(S, today) {
  const N = nutriOf(S), St = N.settings
  if (!St) return null
  const bmr = { a: C.num(St.bmr && St.bmr.a) ?? BMR_DEFAULT.a, b: C.num(St.bmr && St.bmr.b) ?? BMR_DEFAULT.b }
  const off = C.num(St.scaleOffset) ?? 0
  // 체중: 추세 계산과 같은 값(집 체중계는 보정값을 뺀 것). 추세 제외 표시한 날은 회귀에서 빠진다.
  const w = weightPoints(S).map(p => ({ x: C.dIndex(p.date), date: p.date, v: p.device === 'home' ? C.r2(p.kg - off) : p.kg, skip: p.trend === false }))
  const wUse = w.filter(p => !p.skip)
  const wBody = wUse.length ? wUse : w
  const ib = (Array.isArray(N.inbody) ? N.inbody : []).filter(e => e && e.v && validDate(e.date))
    .map(e => ({ x: C.dIndex(e.date), date: e.date, std: !!e.std, ffm: C.num(e.v.ffm), fat: C.num(e.v.fat) })).sort((p, q) => p.x - q.x)
  // 기준 조건 측정이 있으면 그것만, 없으면 있는 것 모두
  const pick = k => { const has = ib.filter(e => e[k] != null), std = has.filter(e => e.std); return (std.length ? std : has).map(e => ({ x: e.x, date: e.date, v: e[k], std: e.std })) }
  const ffm = pick('ffm'), fat = pick('fat')
  const lean = ib.filter(e => e.std && e.ffm != null)
  const byDay = new Map(), timed = []
  for (const wk of Array.isArray(S && S.workouts) ? S.workouts : []) {
    if (!didWork(wk)) continue
    const d = workoutDay(wk)
    if (!d) continue
    if (!byDay.has(d)) byDay.set(d, [])
    byDay.get(d).push(wk)
    const h = hoursOf(wk)
    if (h != null) timed.push({ t: Number(wk.start), h })
  }
  timed.sort((p, q) => p.t - q.t)
  const recent = timed.slice(-RECENT_TIMED).map(t => t.h)
  const base = C.baseline(N.inbody)
  const P = {
    S, N, St, today, bmr, w, wUse, ffm, fat, lean, byDay,
    medianH: recent.length ? median(recent) : null, timedN: timed.length, recentN: recent.length,
    basis: ffm.length ? 'bmr' : wBody.length ? 'weight' : null,
    baseDate: base ? base.date : null,
    eMet: new Map(),
  }
  P.kgOn = x => { const p = nearest(wBody, x); return p ? p.v : null }
  P.basisOn = x => {
    if (P.basis === 'bmr') { const f = nearest(ffm, x); return { basis: 'bmr', B: bmr.a + bmr.b * f.v, ffm: f.v, date: f.date } }
    if (P.basis === 'weight') { const p = nearest(wBody, x); return { basis: 'weight', B: p.v, kg: p.v, date: p.date } }
    return null
  }
  P.fmOn = x => {
    const f = nearest(fat, x)
    if (f) return { v: f.v, how: 'inbody', date: f.date }
    const kg = P.kgOn(x), year = Math.round(Number(S && S.birthYear))
    const age = year > 1900 ? Number(dateOf(x).slice(0, 4)) - year : null
    const v = deurenbergFat(kg, C.num(St.height), age, S && S.sex)
    return v != null ? { v, how: 'bmi' } : null
  }
  return P
}

/** 운동 하나의 소모: 시간이 있으면 그 시간, 없으면 최근 운동 시간의 중앙값. 체중을 모르면 null */
function burnOf(P, w, date) {
  const kg = P.kgOn(C.dIndex(date))
  if (!(kg > 0)) return null
  if (hoursOf(w) != null) { const k = activeKcal(w, kg); if (k != null) return k }
  return P.medianH != null ? Math.round((STRENGTH_MET - 1) * kg * P.medianH) : null
}
/** 운동 기록 없이 계획만 있는 날에 한 번 하는 것으로 본 소모 */
function plannedBurn(P, date) {
  const kg = P.kgOn(C.dIndex(date))
  return P.medianH != null && kg > 0 ? Math.round((STRENGTH_MET - 1) * kg * P.medianH) : null
}

/**
 * 그날 운동 소모. mode 'seed'(첫 보정 전: 1회 소모 × 횟수) | 'met'(시간으로).
 * planned면 기록이 없을 때 한 번 하는 것으로 본다(오늘·앞날의 운동일, 직접 정한 운동일).
 * → { kcal, how: 'logged'|'planned'|'none', n, by: 'seed'|'time'|'median'|'mixed' }
 */
function exerciseOn(P, date, mode, planned) {
  const ws = P.byDay.get(date) || []
  const per = P.seed.perSession
  if (!ws.length) {
    if (!planned) return { kcal: 0, how: 'none', n: 0 }
    const g = mode === 'met' ? plannedBurn(P, date) : null
    return { kcal: g ?? per, how: 'planned', n: 0, by: g == null ? 'seed' : 'median' }
  }
  if (mode === 'seed') return { kcal: ws.length * per, how: 'logged', n: ws.length, by: 'seed' }
  if (P.eMet.has(date)) return P.eMet.get(date)
  let kcal = 0, timedN = 0, seedN = 0
  for (const w of ws) {
    const b = burnOf(P, w, date)
    if (b == null) { kcal += per; seedN++ } else { kcal += b; if (hoursOf(w) != null) timedN++ }
  }
  const out = { kcal, how: 'logged', n: ws.length, by: seedN === ws.length ? 'seed' : timedN === ws.length ? 'time' : !timedN && !seedN ? 'median' : 'mixed' }
  P.eMet.set(date, out)
  return out
}

/* ---------------- 시작값 ---------------- */

/** 기준 탭의 시작값(St.energy.seed). 넣지 않았으면 예전 유지선(쉬는 날, 운동일 − 쉬는 날)으로. */
export function seedInput(St) {
  const e = St && St.energy && St.energy.seed && typeof St.energy.seed === 'object' ? St.energy.seed : null
  const m = (St && St.maint) || {}
  const mw = C.num(m.workout), mr = C.num(m.rest)
  return {
    kcal: C.num(e && e.kcal) ?? mr,
    perSession: C.num(e && e.perSession) ?? (mw != null && mr != null && mw > mr ? mw - mr : 0),
    perWeek: C.num(e && e.perWeek) ?? 0,
    end: e && validDate(e.end) ? e.end : null,
    explicit: !!e,
  }
}

function seedOf(P) {
  const s = seedInput(P.St)
  const end = s.end || P.baseDate || P.today
  const out = { ...s, end }
  const b = P.basisOn(C.dIndex(end))
  if (s.kcal == null || !b || !(b.B > 0)) return { ...out, k: null }
  const ex = s.perSession * s.perWeek / 7
  return { ...out, exMean: ex, B: b.B, ffm: b.ffm, ffmDate: b.date, k: (s.kcal - ex) / b.B }
}

/* ---------------- 보정 ---------------- */

/** 기간의 체중 변화를 체지방·제지방으로 나눠 몸에 쌓인 에너지(kcal/일)로. 나눌 근거가 없으면 null */
function splitOf(P, xb, slope) {
  const lean = P.lean.filter(e => e.x >= xb - LEAN.back && e.x <= xb + LEAN.ahead)
  if (lean.length >= 2 && lean[lean.length - 1].x - lean[0].x >= LEAN.span) {
    const f = fitLine(lean.map(e => ({ x: e.x, y: e.ffm })))
    if (f) return { how: 'inbody', lean: f.slope, n: lean.length, from: lean[0].date, to: lean[lean.length - 1].date,
      rate: (slope - f.slope) * RHO_FAT + f.slope * RHO_LEAN, dRate: RHO_FAT }
  }
  const fm = P.fmOn(xb)
  if (!fm || !(fm.v > 0)) return null
  const p = FORBES_C / (FORBES_C + fm.v)
  const rho = p * RHO_LEAN + (1 - p) * RHO_FAT
  return { how: 'forbes', fm: fm.v, fmHow: fm.how, fmDate: fm.date || null, leanShare: p, rho, rate: slope * rho, dRate: rho }
}

/**
 * xb(날짜 번호)로 끝나는 28일. ok면 보정 값까지.
 * { from, to, diet, weigh, skip: { partial, empty, unknown }, ok, why?, intake, slope, slopeSE, split, store, tdee, tdeeSE, eMean, bMean, k, kSE }
 * why: short(기록 모자람) · fat(체성분을 나눌 근거 없음) · odd(값이 울타리 밖)
 */
function windowAt(P, xb) {
  const xa = xb - CAL.days + 1
  let diet = 0, sum = 0, eSum = 0, bSum = 0, bN = 0
  const skip = { partial: 0, empty: 0, unknown: 0 }
  for (let x = xa; x <= xb; x++) {
    const date = dateOf(x)
    const r = intakeOf(P.N.days[date])
    if (r.k != null) { diet++; sum += r.k } else if (r.why !== 'none') skip[r.why]++
  }
  const pts = P.wUse.filter(p => p.x >= xa && p.x <= xb)
  const out = { from: dateOf(xa), to: dateOf(xb), diet, weigh: pts.length, skip }
  if (diet < CAL.diet || pts.length < CAL.weigh) return { ...out, ok: false, why: 'short' }
  const fit = fitLine(pts.map(p => ({ x: p.x, y: p.v })))
  if (!fit) return { ...out, ok: false, why: 'short' }
  const split = splitOf(P, xb, fit.slope)
  if (!split) return { ...out, ok: false, why: 'fat' }
  for (let x = xa; x <= xb; x++) {
    // 직접 운동일로 정한 날은 운동 기록이 없어도 한 번 한 것으로: 그날 유지선(maintOn)과 같은 규칙
    // (운동을 openGym에 남기기 전의 기간도 소모가 빠지지 않게)
    const day = P.N.days[dateOf(x)]
    eSum += exerciseOn(P, dateOf(x), 'met', !!(day && day.type === 'workout')).kcal
    const b = P.basisOn(x)
    if (b) { bSum += b.B; bN++ }
  }
  const intake = sum / diet, store = split.rate, tdee = intake - store
  const tdeeSE = fit.se != null ? fit.se * split.dRate : null
  const eMean = eSum / CAL.days, bMean = bSum / bN
  const k = (tdee - eMean) / bMean
  const cal = { ...out, intake, slope: fit.slope, slopeSE: fit.se, split, store, tdee, tdeeSE, eMean, bMean, k, kSE: tdeeSE != null ? tdeeSE / bMean : null }
  const [lo, hi] = K_FENCE[P.basis]
  return k >= lo && k <= hi ? { ...cal, ok: true } : { ...cal, ok: false, why: 'odd' }
}

/* ---------------- 모델 ---------------- */

/**
 * 지금의 유지선 모델 (메모해 둔다: 같은 기록이면 다시 계산하지 않음). 식단 기준이 없으면 null.
 * { basis: 'bmr'|'weight'|null, k, kSE, source: 'calibrated'|'seed'|null, mode: 'met'|'seed',
 *   seed, cal(보정에 쓴 28일), now(어제로 끝나는 28일: 보정까지 남은 것), medianMin, timedN, today }
 */
let memo = null
/** 메모 비우기: 테스트처럼 기록을 제자리에서 바꾼 뒤에 (앱의 store는 바뀔 때마다 새 객체라 필요 없다) */
export function forgetEnergy() { memo = null }
export function energyModel(S, today = todayISO()) {
  const key = [S && S.nutri, S && S.bodyweight, S && S.workouts, S && S.unit, S && S.sex, S && S.birthYear, today]
  if (memo && memo.key.length === key.length && memo.key.every((v, i) => v === key[i])) return memo.M
  const M = buildModel(S, today)
  memo = { key, M }
  return M
}

/** 메모 없이 새로 계산 (시작값 시트의 미리 보기 등) */
export function buildModel(S, today = todayISO()) {
  const P = prep(S, today)
  if (!P) return null
  P.seed = seedOf(P)
  const xy = C.dIndex(today) - 1
  let cal = null, now = null
  if (P.basis) {
    now = windowAt(P, xy)
    if (now.ok) cal = now
    else {
      const days = Object.keys(P.N.days || {}).filter(validDate).sort()
      const first = days.length ? C.dIndex(days[0]) : null
      if (first != null) for (let xb = xy - 1; xb >= Math.max(first + CAL.diet - 1, xy - SCAN_DAYS); xb--) {
        const w = windowAt(P, xb)
        if (w.ok) { cal = w; break }
      }
    }
  }
  const k = cal ? cal.k : P.seed.k
  return {
    P, basis: P.basis, k: k ?? null, kSE: cal ? cal.kSE : null,
    source: cal ? 'calibrated' : P.seed.k != null ? 'seed' : null,
    mode: cal ? 'met' : 'seed', seed: P.seed, cal, now, today,
    medianMin: P.medianH != null ? Math.round(P.medianH * 60) : null, timedN: P.timedN, recentN: P.recentN,
  }
}

/**
 * 그날 유지선. type은 그날 운동일 여부(workout|rest): 운동 기록이 없는 운동일은 한 번 하는 것으로 본다.
 * → { total, base, ex, exHow: 'logged'|'planned'|'assumed'|'none', exBy, n, B, basis, k, ffm?, from } 또는 null(계산할 자료가 없을 때)
 */
export function maintOn(M, date, type) {
  if (!M || M.k == null || !validDate(date)) return null
  const b = M.P.basisOn(C.dIndex(date))
  if (!b) return null
  const ex = exerciseOn(M.P, date, M.mode, type === 'workout')
  const base = M.k * b.B
  // 기록 없는 운동일: 오늘·앞날은 '예정', 지난날은 '기록 없음'(직접 운동일로 정한 날)
  const exHow = ex.how === 'planned' && date < M.today ? 'assumed' : ex.how
  return { total: Math.round(base + ex.kcal), base: Math.round(base), ex: Math.round(ex.kcal), exHow, exBy: ex.by || null, n: ex.n,
    B: Math.round(b.B), basis: b.basis, k: M.k, ffm: b.ffm ?? null, from: b.date }
}

/** 운동 1회 소모의 지금 값(그날 체중으로): 보정 뒤에는 시간 중앙값, 아니면 시작값 */
export function sessionBurn(M, date) {
  if (!M) return null
  if (M.mode === 'met') { const g = plannedBurn(M.P, date); if (g != null) return { kcal: g, by: 'median' } }
  return { kcal: M.seed.perSession, by: 'seed' }
}

const rd = (x, d = 0) => (x == null || !isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d)

/**
 * 읽을 수 있는 요약 (Claude 문맥, 기준 탭 카드): 오늘의 쉬는 날·운동일 유지선, 기초대사량, k와 그 근거,
 * 보정에 쓴 28일, 다음 보정까지 남은 것. 계산할 자료가 없으면 null.
 */
export function modelSummary(M, today = M && M.today) {
  if (!M || M.k == null) return null
  const rest = maintOn(M, today, 'rest')
  if (!rest) return null
  const sb = sessionBurn(M, today)
  const c = M.cal, w = M.now
  return {
    source: M.source, basis: M.basis, k: rd(M.k, M.basis === 'weight' ? 1 : 3), kSE: rd(M.kSE, M.basis === 'weight' ? 1 : 3),
    bmr: rest.B, ffm: rest.ffm, ffmFrom: rest.from,
    rest: rest.total, session: sb.kcal, sessionBy: sb.by, workout: rest.total + sb.kcal,
    medianMin: M.medianMin, timedN: M.timedN,
    seed: { kcal: M.seed.kcal, perSession: M.seed.perSession, perWeek: M.seed.perWeek, end: M.seed.end, explicit: M.seed.explicit, bmr: rd(M.seed.B), k: rd(M.seed.k, 3) },
    cal: c ? {
      from: c.from, to: c.to, diet: c.diet, weigh: c.weigh, intake: rd(c.intake), tdee: rd(c.tdee), tdeeSE: rd(c.tdeeSE),
      weekKg: rd(c.slope * 7, 2), store: rd(c.store), eMean: rd(c.eMean), bMean: rd(c.bMean),
      split: c.split.how === 'inbody'
        ? { how: 'inbody', leanWeekKg: rd(c.split.lean * 7, 2), from: c.split.from, to: c.split.to, n: c.split.n }
        : { how: 'forbes', fm: rd(c.split.fm, 1), fmHow: c.split.fmHow, leanShare: rd(c.split.leanShare, 2) },
    } : null,
    next: w && !w.ok ? { from: w.from, to: w.to, diet: w.diet, weigh: w.weigh, needDiet: CAL.diet, needWeigh: CAL.weigh, why: w.why, skip: w.skip } : null,
  }
}

/** 시작값을 바꾸면 어떻게 되는지 (시트 미리 보기) */
export function previewSeed(S, seed, today = todayISO()) {
  const N = nutriOf(S)
  if (!N.settings) return null
  const St = { ...N.settings, energy: { ...(N.settings.energy || {}), seed } }
  const M = buildModel({ ...S, nutri: { ...N, settings: St } }, today)
  return M ? { M, seed: M.seed, rest: maintOn(M, today, 'rest'), workout: maintOn(M, today, 'workout') } : null
}
