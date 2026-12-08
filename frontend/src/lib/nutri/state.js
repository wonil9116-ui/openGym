// 식단 탭의 데이터: S.nutri 하나에 모아 두고, 운동과 체중은 openGym 것을 그대로 읽는다.
//
//   S.nutri = { v, settings, foods, notes, days: { 'YYYY-MM-DD': { date, type?, partial?, items } },
//               inbody: [ { date, cond, std, base?, note, v: {...} } ],
//               wflags: { 'YYYY-MM-DD': { trend: false } }, chat: { date: { msgs } }, usage: { 'YYYY-MM': {...} } }
//
// S 안에 있으니 openGym의 저장(폰 파일 사본 포함)·자동 백업·내보내기에 그대로 실려 간다.
// 운동일 여부는 정해 두지 않으면 그날 openGym 운동 기록 → 계획된 루틴 → 날짜로 자동으로 정한다.
// 체중은 S.bodyweight(openGym 체중 기록)에 넣고 읽는다. 인바디에서 온 체중은 src 'inbody'.
import * as C from './calc.js'
import { workoutDay, sessionVolume, effectiveRoutines } from '../history.js'
import { hasCompletedWork, isWarmupRow } from '../workout-model.js'
import { addWeighIn, readingsOf, removeWeighIn } from '../weigh-ins.js'
import { exOr } from '../exercises.js'
import { exerciseNameFor } from '../i18n.js'
import { todayISO, uid } from '../format.js'
// energy.js도 이 파일을 쓴다: 서로 함수 안에서만 부르니 불러오는 순서와 상관없다
import { energyModel, maintOn } from './energy.js'

export const NUTRI_V = 1
export const MEALS = ['아침', '점심', '저녁', '간식', '야식', '기본']
export const MEAL_ORDER = ['아침', '점심', '저녁', '간식', '야식', '기타', '기본']
export const TYPE_KO = { workout: '운동일', rest: '쉬는 날' }
export const SYM = { ok: '✅', warn: '⚠️', bad: '❌' }
// 화면에서는 이모지 대신 openGym 아이콘(Glyph)으로: [아이콘, 설정 → 아이콘 → 이모지일 때의 이모지]
export const MARK = { ok: ['checkCircle', '✅'], warn: ['warning', '⚠️'], bad: ['xmark', '❌'] }
const LB = 0.45359237

export const emptyNutri = () => ({ v: NUTRI_V, settings: null, foods: [], notes: {}, days: {}, inbody: [], wflags: {}, chat: {}, usage: {} })
const EMPTY = Object.freeze(emptyNutri())
export const nutriOf = S => (S && S.nutri && typeof S.nutri === 'object' && !Array.isArray(S.nutri)) ? { ...EMPTY, ...S.nutri } : EMPTY
export const hasNutri = S => !!nutriOf(S).settings

/** Inside store.update(): S.nutri with every part present, ready to change. */
export function draftNutri(s) {
  if (!s.nutri || typeof s.nutri !== 'object' || Array.isArray(s.nutri)) s.nutri = emptyNutri()
  const N = s.nutri
  for (const [k, v] of Object.entries(emptyNutri())) if (N[k] == null) N[k] = v
  return N
}

export const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null
export const foodsOf = S => nutriOf(S).foods || []
export const fmapOf = S => C.foodMap(foodsOf(S))
export const baselineOf = S => C.baseline(nutriOf(S).inbody)
export function derivedOf(S) {
  const N = nutriOf(S)
  return N.settings ? C.derive(N.settings, C.baseline(N.inbody), C.foodMap(N.foods)) : null
}

/* ---------------- openGym 운동 ---------------- */

export const workoutsOn = (S, date) => (Array.isArray(S?.workouts) ? S.workouts : []).filter(w => workoutDay(w) === date)
const exName = id => { try { return exerciseNameFor(exOr(id)) || String(id) } catch { return String(id) } }
const workSets = e => (Array.isArray(e?.sets) ? e.sets : []).filter(s => hasCompletedWork(s) && !isWarmupRow(s))
const kgOf = (S, x) => (S?.unit === 'lb' ? x * LB : x)
const unitOf = (S, kg) => (S?.unit === 'lb' ? kg / LB : kg)

/** 하나의 운동: 이름, 볼륨(kg), 세트 수, 종목별 세트. */
export function workoutBrief(w, S) {
  const ex = (Array.isArray(w?.entries) ? w.entries : []).map(e => ({ name: exName(e.id), sets: workSets(e).map(s => `${C.r1(kgOf(S, Number(s.w) || 0))}×${Number(s.r) || 0}`) })).filter(e => e.sets.length)
  return { date: workoutDay(w), name: w?.name || '', vol: Math.round(kgOf(S, sessionVolume(w, S))), sets: ex.reduce((n, e) => n + e.sets.length, 0), ex, note: w?.note || '' }
}
export function dayWorkouts(S, date) { return workoutsOn(S, date).map(w => workoutBrief(w, S)) }

function plannedOn(S, date) {
  try { return effectiveRoutines(S, date).filter(r => Array.isArray(r?.ex) && r.ex.length) } catch { return [] }
}
const activeOn = (S, date) => {
  const a = S?.active
  if (!a || a.editingWorkoutId || a.backfill || !(a.start > 0)) return false
  return (a.d || todayISO()) === date
}

/**
 * 운동일인지: 직접 정한 것 > 그날 openGym 운동 기록(진행 중 포함) > 오늘·앞날의 계획된 루틴 > 쉬는 날.
 * how: 'set' | 'logged' | 'active' | 'planned' | 'none' | 'past'
 */
export function dayTypeInfo(S, date, today = todayISO()) {
  const day = nutriOf(S).days[date]
  if (day && (day.type === 'workout' || day.type === 'rest')) return { type: day.type, how: 'set' }
  const ws = workoutsOn(S, date)
  if (ws.length) return { type: 'workout', how: 'logged' }
  if (activeOn(S, date)) return { type: 'workout', how: 'active' }
  if (date >= today) {
    const r = plannedOn(S, date)
    if (r.length) return { type: 'workout', how: 'planned', routines: r.map(x => x.name).filter(Boolean) }
    return { type: 'rest', how: 'none' }
  }
  return { type: 'rest', how: 'past' }
}
export const HOW_KO = { set: '직접 정함', logged: '자동 · 그날 운동 기록 있음', active: '자동 · 운동 중', planned: '자동 · 계획된 루틴', none: '자동 · 운동 기록·계획 없음', past: '자동 · 운동 기록 없음' }

/* ---------------- 하루 기록 ---------------- */

export function newDay(S, date) {
  const N = nutriOf(S), map = C.foodMap(N.foods)
  // 기본 포함 항목의 id는 고정: 저장 전 하루의 줄을 눌러 고쳐도 같은 줄을 찾는다
  const items = ((N.settings && N.settings.defaults) || []).filter(d => map[d.food]).map((d, i) => C.makeItem(map[d.food], d.qty, '기본', 'd' + i))
  return { date, items }
}
export const clone = x => JSON.parse(JSON.stringify(x))
export const getDay = (S, date) => nutriOf(S).days[date] ? clone(nutriOf(S).days[date]) : newDay(S, date)

/** 판정에 쓰는 하루: 기록 + 운동일 여부(직접 정한 것이 없으면 자동). */
export function dayView(S, date, today = todayISO()) {
  const day = nutriOf(S).days[date] || newDay(S, date)
  const info = dayTypeInfo(S, date, today)
  return { day: { ...day, type: info.type }, info, saved: !!nutriOf(S).days[date] }
}
/**
 * 하루 합계·판정. m은 그날 유지선(lib/nutri/energy.js: 생활 계수 × 기초대사량 + 그날 운동 소모),
 * 계산할 자료가 없으면 null이고 판정은 기준의 운동일·쉬는 날 유지선으로 한다.
 */
export function summarizeDay(S, date, today = todayISO()) {
  const { day, info, saved } = dayView(S, date, today)
  const N = nutriOf(S)
  const m = N.settings ? maintOn(energyModel(S, today), date, day.type) : null
  const s = C.summarize(day, N.settings, derivedOf(S), m ? m.total : null)
  return { ...s, info, saved, m, partial: !!(N.days[date] && N.days[date].partial) }
}

/**
 * 손으로든 Claude 도구로든 하루를 고치는 한 가지 방법. S는 읽기만 하고, 바뀐 하루를 돌려준다.
 * input: { date, day_type, add: [{ food_id, qty, meal, custom }], remove: [item_id], change: [{ item_id, qty, meal, set }] }
 * set: 목록에 없는 항목의 값 { name, p, c, f, k, na, cost, est, note } (목록 음식은 못 바꿈)
 */
export function applyDayEdit(S, input, curDate) {
  const date = validDate(input.date) || curDate
  const day = getDay(S, date), map = fmapOf(S), log = []
  if (input.day_type === 'workout' || input.day_type === 'rest') { day.type = input.day_type; log.push(TYPE_KO[day.type]) }
  if (input.day_type === 'auto') { delete day.type; log.push('운동일 자동') }
  // 일부만 기록한 날: 유지선 보정과 평균에서 빠진다 (lib/nutri/energy.js intakeOf)
  if (input.partial === true && !day.partial) { day.partial = true; log.push('일부만 기록') }
  if (input.partial === false && day.partial) { delete day.partial; log.push('다 기록함') }
  for (const id of input.remove || []) { const it = day.items.find(i => i.id === String(id)); if (it) { day.items = day.items.filter(i => i !== it); log.push('− ' + it.name) } }
  for (const c of input.change || []) {
    const i = day.items.findIndex(x => x.id === String(c.item_id)); if (i < 0) throw new Error('없는 item_id: ' + c.item_id)
    const it = day.items[i], qty = C.num(c.qty), meal = c.meal || it.meal
    if (qty != null && it.food && map[it.food]) day.items[i] = C.makeItem(map[it.food], qty, meal, it.id)
    else if (qty != null) {
      const m = qty / (it.qty || 1)
      for (const k of ['p', 'c', 'f', 'k']) if (it[k] != null) it[k] = C.r1(it[k] * m)
      for (const k of ['na', 'cost']) if (it[k] != null) it[k] = Math.round(it[k] * m)
      it.qty = qty; it.meal = meal
    } else it.meal = meal
    // 목록에 없는 항목(custom)의 값 채우기·고치기: 모르던 값(?)을 검색으로 찾았을 때 등
    if (c.set && typeof c.set === 'object') {
      const cur = day.items[i], s = c.set
      if (cur.food) throw new Error(`목록 음식(${cur.name})은 값을 직접 바꿀 수 없어요. 식품 값은 food update로 고쳐요`)
      if (s.name) cur.name = String(s.name).slice(0, 60)
      for (const k of ['p', 'c', 'f', 'k']) if (k in s) { const v = C.num(s[k]); cur[k] = v == null ? null : C.r1(v) }
      for (const k of ['na', 'cost']) if (k in s) { const v = C.num(s[k]); cur[k] = v == null ? null : Math.round(v) }
      if ('est' in s) cur.est = s.est ? ['p', 'c', 'f', 'k', 'na'] : []
      if (s.note != null) cur.note = String(s.note).slice(0, 200)
    }
    log.push('수정 ' + day.items[i].name)
  }
  for (const a of input.add || []) {
    const meal = MEALS.includes(a.meal) ? a.meal : '점심'
    if (a.food_id) {
      const f = map[String(a.food_id)]; if (!f) throw new Error('목록에 없는 food_id: ' + a.food_id + ' — custom으로 넣거나 정보를 물어보세요')
      const qty = C.num(a.qty) ?? f.dq ?? f.per
      day.items.push(C.makeItem(f, qty, meal, 'i' + uid())); log.push('+ ' + (f.short || f.name))
    } else if (a.custom && a.custom.name) {
      const c = a.custom, n = C.num
      day.items.push({ id: 'i' + uid(), meal, food: null, name: String(c.name).slice(0, 60), qty: n(a.qty) ?? 1, unit: String(c.unit || ''), p: n(c.p), c: n(c.c), f: n(c.f), k: n(c.k), na: n(c.na), cost: n(c.cost), est: c.est ? ['p', 'c', 'f', 'k', 'na'] : [], gift: false, note: String(c.note || '').slice(0, 200) })
      log.push('+ ' + c.name)
    } else throw new Error('add 항목에 food_id나 custom.name이 필요해요')
  }
  day.updated = Date.now()
  return { day, log }
}

/** 바뀐 하루를 저장 (store.update 안에서). */
export function putDay(s, day) { const N = draftNutri(s); N.days[day.date] = day }

/* ---------------- 체중 (openGym 체중 기록) ---------------- */

/** 추세 계산용 체중: 그날 인바디 측정이 있으면 그것, 없으면 그날 값(집 체중계). */
export function weightPoints(S) {
  const flags = nutriOf(S).wflags || {}
  return (Array.isArray(S?.bodyweight) ? S.bodyweight : []).filter(b => b && validDate(b.d) && Number(b.w) > 0).map(b => {
    const ib = readingsOf(b).find(r => r && r.src === 'inbody' && Number(r.w) > 0)
    const f = flags[b.d] || {}
    return { date: b.d, kg: C.r2(kgOf(S, Number(ib ? ib.w : b.w))), device: ib ? 'inbody' : 'home', ...(f.trend === false ? { trend: false } : {}) }
  }).sort((a, b) => a.date < b.date ? -1 : 1)
}
export function trendOf(S, today = todayISO()) {
  const N = nutriOf(S)
  return N.settings ? C.weightTrend(weightPoints(S), N.settings, today) : { pts: [], n: 0 }
}

/** 체중 하나 기록 (S 변경). device 'inbody'면 인바디 측정으로 표시. */
export function addWeight(s, { date, kg, device = 'home', at = null }) {
  const w = C.r1(unitOf(s, kg))
  return addWeighIn(s, { d: date, at, w, t: Date.now(), src: device === 'inbody' ? 'inbody' : null })
}
/** 그날 체중을 모두 지움 (S 변경). */
export function removeWeightDay(s, date) {
  const day = (s.bodyweight || []).find(b => b && b.d === date)
  if (!day) return false
  for (const id of readingsOf(day).map(r => r.id)) removeWeighIn(s, date, id)
  return true
}
export function setTrendSkip(s, date, skip) {
  const N = draftNutri(s)
  if (skip) N.wflags[date] = { ...(N.wflags[date] || {}), trend: false }
  else if (N.wflags[date]) { delete N.wflags[date].trend; if (!Object.keys(N.wflags[date]).length) delete N.wflags[date] }
}

/* ---------------- 인바디 ---------------- */

export const IB_FIELDS = [['weight', '체중', 'kg'], ['smm', '골격근량', 'kg'], ['pbf', '체지방률', '%'], ['fat', '체지방량', 'kg'], ['ffm', '제지방량', 'kg'], ['water', '체수분', 'L'], ['protein', '단백질(체성분)', 'kg'], ['mineral', '무기질', 'kg'], ['bmr', '기초대사량', 'kcal'], ['whr', '복부지방률', ''], ['smi', '골격근지수', ''], ['visceral', '내장지방레벨', ''], ['score', '인바디 점수', '']]

/** 인바디 값 정리: 빈 값 빼고, 체지방·제지방은 서로에게서 채움. */
export function cleanInbodyValues(values) {
  const v = {}
  for (const [k] of IB_FIELDS) { const x = C.num(values?.[k]); if (x != null) v[k] = x }
  if (v.weight == null) throw new Error('체중(weight)이 필요해요')
  if (v.fat == null && v.pbf != null) v.fat = C.r1(v.weight * v.pbf / 100)
  if (v.ffm == null && v.fat != null) v.ffm = C.r1(v.weight - v.fat)
  if (v.pbf == null && v.fat != null) v.pbf = C.r1(v.fat / v.weight * 100)
  return v
}
/** 화면에서 넣은 인바디 값: 제지방량·체지방률은 입력이 아니라 계산값이라 빼고 넘긴다 (체중·체지방량으로 다시 계산). */
export function inbodyInputs(v) { const o = { ...(v || {}) }; delete o.ffm; delete o.pbf; return o }

/** 인바디 하나 기록 (S 변경): 같은 날 것은 바꾸고, 체중 기록에도 인바디 체중으로 넣는다. */
export function putInbody(s, { date, values, condition, standard, note }) {
  const N = draftNutri(s)
  const v = cleanInbodyValues(values)
  const old = N.inbody.find(e => e.date === date)
  const e = { date, cond: String(condition || '조건 미확인').slice(0, 60), std: standard === true, note: String(note || '').slice(0, 300), v }
  if (old && old.base) e.base = old.base
  N.inbody = N.inbody.filter(i => i.date !== date).concat([e]).sort((a, b) => a.date < b.date ? -1 : 1)
  // 체중 기록: 그날 인바디 측정값 하나만 (같은 날 다시 넣으면 바꿈)
  const day = (s.bodyweight || []).find(b => b && b.d === date)
  const prev = day ? readingsOf(day).find(r => r && r.src === 'inbody') : null
  addWeighIn(s, { d: date, at: null, w: C.r1(unitOf(s, v.weight)), t: Date.now(), src: 'inbody', id: prev ? prev.id : null })
  return e
}
export function removeInbody(s, date) {
  const N = draftNutri(s)
  N.inbody = N.inbody.filter(i => i.date !== date)
  const day = (s.bodyweight || []).find(b => b && b.d === date)
  const r = day ? readingsOf(day).find(x => x && x.src === 'inbody') : null
  if (r) removeWeighIn(s, date, r.id)
}
/** 그 인바디를 새 기준으로: 다른 기준은 지난 기준(past)으로. */
export function setBaseline(s, date) {
  const N = draftNutri(s)
  const e = N.inbody.find(i => i.date === date)
  if (!e) throw new Error(date + ' 인바디가 없어요')
  if (!e.v || e.v.ffm == null || e.v.fat == null) throw new Error('제지방·체지방 값이 있어야 기준으로 삼을 수 있어요')
  for (const i of N.inbody) if (i.base === 'current' && i.date !== date) i.base = 'past'
  e.base = 'current'
  return e
}
export function inbodyAnalysis(S, date) {
  const N = nutriOf(S), e = N.inbody.find(i => i.date === date)
  return e && N.settings ? C.analyzeInbody(e, N.inbody, N.settings, C.foodMap(N.foods)) : null
}

/* ---------------- Claude에 주는 짧은 요약 ---------------- */

export function compactDay(S, date) {
  const s = summarizeDay(S, date)
  const ws = dayWorkouts(S, date)
  return {
    date, type: TYPE_KO[s.type] + ` (${HOW_KO[s.info.how]})`,
    items: s.items.map(i => `${i.id}|${i.meal}|${i.name}|${i.qty}${i.unit}|단백질${i.p ?? '?'} ${i.k ?? '?'}kcal`),
    total: `단백질 ${s.tot.p}g · 탄수 ${s.tot.c}g · ${s.tot.k}kcal · 지방 ${s.tot.f}g · 나트륨 ${s.tot.na}mg${s.unk.na ? ' + ?' : ''} · ${s.tot.cost}원`,
    judge: s.J ? Object.entries(s.J).map(([k, v]) => `${{ kcal: '칼로리', protein: '단백질', fat: '지방', sodium: '나트륨' }[k]} ${SYM[v.s]}`).join(' · ') : '판정 없음(기준 인바디 없음)',
    maint: s.m ? `유지선 ${s.m.total} (기본 ${s.m.base}${s.m.ex ? ` + 운동 ${s.m.ex}${s.m.exHow === 'planned' ? ' 예정' : s.m.exHow === 'assumed' ? ', 운동 기록 없이 1회로' : ''}` : ''}) · 먹은 것과 차이 ${C.sg(s.tot.k - s.m.total)}${s.partial ? ' · 일부만 기록한 날' : ''}` : null,
    workout: ws.length ? ws.map(w => `${w.name || '운동'} 볼륨 ${w.vol}kg ${w.sets}세트: ` + w.ex.map(e => e.name + ' ' + e.sets.join(',')).join(' / ')).join(' | ') : null,
  }
}
export function daySnapshot(S, date) {
  const s = summarizeDay(S, date)
  return { kind: 'day', date, type: s.type, how: s.info.how, rows: s.items.map(i => ({ meal: i.meal, name: i.name, qty: i.qty, unit: i.unit, p: i.p, c: i.c, k: i.k, f: i.f, na: i.na, cost: i.cost, gift: i.gift, est: i.est })), tot: s.tot, unk: s.unk, est: s.est, J: s.J, X: s.X }
}

/* ---------------- 대화 기록 ---------------- */

const CHAT_DAYS = 45, CARD_DAYS = 10, CHAT_MSGS = 60
/** 대화는 최근 45일, 카드(표)는 최근 10일 것만 남긴다. S가 커지지 않게. */
export function trimChat(chat, today = todayISO()) {
  const out = {}
  for (const date of Object.keys(chat || {}).sort().slice(-CHAT_DAYS)) {
    const old = C.dIndex(today) - C.dIndex(date) > CARD_DAYS
    const msgs = (chat[date]?.msgs || []).slice(-CHAT_MSGS).map(m => old && m.cards && m.cards.length ? { ...m, cards: [] } : m)
    out[date] = { msgs }
  }
  return out
}

/* ---------------- 가져오기 · 내보내기 ---------------- */

export const EXPORT_KIND = 'opengym-nutri'

/** 기록 파일(이 앱이 내보낸 것, 또는 Claude 채팅에서 받은 것)을 합친다 (S 변경). 같은 날짜·id는 파일 쪽이 이긴다. */
export function importNutri(s, data) {
  if (!data || typeof data !== 'object') throw new Error('파일을 읽지 못했어요')
  if (data.kind && data.kind !== EXPORT_KIND) throw new Error('식단 기록 파일이 아니에요')
  const N = draftNutri(s), n = { foods: 0, days: 0, inbody: 0, weights: 0 }
  if (data.settings && typeof data.settings === 'object') N.settings = clone(data.settings)
  if (Array.isArray(data.foods)) {
    const byId = new Map(N.foods.map(f => [f.id, f]))
    for (const f of data.foods) if (f && f.id) { byId.set(f.id, clone(f)); n.foods++ }
    N.foods = [...byId.values()]
  }
  if (data.notes && typeof data.notes === 'object') N.notes = clone(data.notes)
  const days = Array.isArray(data.days) ? data.days : Object.values(data.days || {})
  for (const d of days) {
    if (!d || !validDate(d.date) || !Array.isArray(d.items)) continue
    const dd = clone(d)
    // 내보낼 때 붙인 자동 운동일 여부는 정한 것이 아니니 다시 자동으로
    if (dd.typeHow && dd.typeHow !== 'set') delete dd.type
    delete dd.typeHow
    N.days[dd.date] = dd; n.days++
  }
  if (Array.isArray(data.inbody)) {
    for (const e of data.inbody) {
      if (!e || !validDate(e.date) || !e.v) continue
      if (e.id) continue   // 같은 날 두 번째 측정(운동 후 등)은 참고용이라 가져오지 않음
      N.inbody = N.inbody.filter(i => i.date !== e.date).concat([{ date: e.date, cond: e.cond || '', std: !!e.std, note: e.note || '', v: clone(e.v), ...(e.base ? { base: e.base } : {}) }])
      n.inbody++
    }
    N.inbody.sort((a, b) => a.date < b.date ? -1 : 1)
  }
  if (Array.isArray(data.weights)) {
    for (const w of data.weights) {
      if (!w || !validDate(w.date) || C.num(w.kg) == null) continue
      const day = (s.bodyweight || []).find(b => b && b.d === w.date)
      const dev = w.device === 'inbody' ? 'inbody' : 'home'
      const same = day && readingsOf(day).some(r => r && Math.abs(kgOf(s, Number(r.w)) - w.kg) < 0.05 && (dev === 'inbody') === (r.src === 'inbody'))
      if (!same) { addWeight(s, { date: w.date, kg: +w.kg, device: dev }); n.weights++ }
      if (w.trend === false) N.wflags[w.date] = { ...(N.wflags[w.date] || {}), trend: false }
    }
  }
  if (data.chat && typeof data.chat === 'object') N.chat = trimChat({ ...N.chat, ...clone(data.chat) })
  return n
}

/** 내보내기: 식단 기록 전부 + 체중 + openGym 운동 요약(최근 120일) — Claude 채팅에 올려 함께 보기 좋게. */
export function exportNutri(S, today = todayISO()) {
  const N = nutriOf(S)
  const from = C.addDays(today, -120)
  const workouts = (Array.isArray(S?.workouts) ? S.workouts : []).filter(w => (workoutDay(w) || '') >= from).map(w => workoutBrief(w, S)).sort((a, b) => a.date < b.date ? -1 : 1)
  return {
    kind: EXPORT_KIND, v: NUTRI_V, exportedAt: new Date().toISOString(),
    settings: N.settings, foods: N.foods, notes: N.notes,
    days: Object.values(N.days).sort((a, b) => a.date < b.date ? -1 : 1).map(d => ({ ...d, type: dayTypeInfo(S, d.date, today).type, typeHow: dayTypeInfo(S, d.date, today).how })),
    inbody: N.inbody, weights: weightPoints(S), workouts, chat: N.chat,
  }
}
