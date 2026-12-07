import { describe, it, expect, beforeEach } from 'vitest'
import * as NS from './state.js'
import * as C from './calc.js'
import * as EN from './energy.js'
import { activeKcal } from '../active-energy.js'
import { kcalVsTraining, kcalVsTrainingSum } from './stats-extra.js'

// 지어낸 예시: 숫자는 계산이 맞는지만 본다.
const settings = {
  height: 170, kcal: { workout: 1450, rest: 1250 }, maint: { workout: 1700, rest: 1500 },
  protein: { mult: 2.3, top: 125, upperMult: 3.1, estErr: 0.1 }, fat: { target: 32, floorMult: 0.5, estErr: 0.1 },
  sodium: { max: 2000, unknownWarn: 500, caution: 670 }, kcalTol: 50, deficitPerKgFat: 48, kcalPerKgFat: 7000,
  bmr: { a: 370, b: 21.6 }, lossRate: [0.19, 0.23], scaleOffset: 0, trend: { days: 28, low: 0.2, high: 0.4 },
  volumeRef: 8000, labelTol: 0.1, defaults: [], aliases: [], goals: [],
}
const at = (d, hm) => new Date(`${d}T${hm}:00`).getTime()
const lift = (id, d, mins) => ({ id, d, start: at(d, '18:00'), end: mins ? at(d, '18:00') + mins * 60000 : at(d, '18:00'), entries: [{ id: '0043', sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 8, done: true }] }] })
const meal = (date, k, x = {}) => ({ date, items: [{ id: 'm' + date, meal: '점심', food: null, name: '밥', qty: 1, unit: '개', p: 50, c: 100, f: 20, k, na: 500, cost: 0, est: [] }], ...x })
const days = (from, n) => Array.from({ length: n }, (_, i) => C.addDays(from, i))

function state({ seed, inbody = [], weights = [], diet = [], workouts = [], sex, birthYear } = {}) {
  const S = { unit: 'kg', bodyweight: [], workouts, routines: [], week: {}, dayPlan: {}, queue: { ids: [] }, ...(sex ? { sex } : {}), ...(birthYear ? { birthYear } : {}) }
  NS.importNutri(S, { kind: 'opengym-nutri', v: 1, settings: { ...settings, ...(seed ? { energy: { seed } } : {}) }, foods: [], days: diet, inbody, weights })
  return S
}
const ib = (date, ffm, fat, std = true) => ({ date, cond: std ? '오전·공복·운동 전' : '운동 후', std, v: { weight: C.r1(ffm + fat), fat, ffm } })
// 3/1부터 하루 0.1kg씩 빠지는 체중 (체중 기록은 0.1kg 단위)
const losing = (from, n, start = 60, per = 0.1) => days(from, n).map((d, i) => ({ date: d, kg: C.r2(start - per * i), device: 'inbody' }))

beforeEach(() => EN.forgetEnergy())

describe('small pieces', () => {
  it('fits a line with the standard error of its slope', () => {
    const f = EN.fitLine([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }])
    expect(f.slope).toBeCloseTo(2, 10)
    expect(f.se).toBeCloseTo(0, 10)
    const g = EN.fitLine([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }, { x: 3, y: 1 }])
    expect(g.slope).toBeCloseTo(0.2, 10)
    expect(g.se).toBeGreaterThan(0)
    expect(EN.fitLine([{ x: 1, y: 1 }, { x: 1, y: 2 }])).toBeNull()
  })
  it('counts only days logged in full', () => {
    expect(EN.intakeOf(undefined)).toEqual({ why: 'none' })
    expect(EN.intakeOf(meal('2026-03-01', 1500, { partial: true }))).toEqual({ why: 'partial' })
    expect(EN.intakeOf({ items: [{ meal: '기본', k: 210 }] })).toEqual({ why: 'empty' })
    expect(EN.intakeOf({ items: [{ meal: '기본', k: 210 }, { meal: '점심', k: null }] })).toEqual({ why: 'unknown' })
    expect(EN.intakeOf({ items: [{ meal: '기본', k: 210 }, { meal: '점심', k: 600 }] })).toEqual({ k: 810 })
  })
  it('estimates fat mass from BMI, age and sex (Deurenberg 1991)', () => {
    // 체중 72kg, 키 180cm → BMI 22.22, 30세 남자 → 체지방률 1.2×22.22 + 0.23×30 − 10.8 − 5.4 = 17.37%
    expect(EN.deurenbergFat(72, 180, 30, 'male')).toBeCloseTo(72 * (1.2 * 72 / 3.24 + 6.9 - 16.2) / 100, 6)
    expect(EN.deurenbergFat(72, 180, 30, null)).toBeNull()
  })
})

describe('starting point', () => {
  it('takes k from the observed average, the exercise then, and the lean mass on its last day', () => {
    const S = state({
      seed: { kcal: 1800, perSession: 210, perWeek: 4, end: '2026-01-10' },
      inbody: [ib('2026-01-10', 46, 14), ib('2026-03-01', 48, 12)],
      weights: [{ date: '2026-03-01', kg: 60, device: 'inbody' }],
    })
    const M = EN.energyModel(S, '2026-03-05')
    const B0 = 370 + 21.6 * 46, B1 = 370 + 21.6 * 48
    const k = (1800 - 210 * 4 / 7) / B0
    expect(M.source).toBe('seed')
    expect(M.basis).toBe('bmr')
    expect(M.k).toBeCloseTo(k, 10)
    // 오늘은 3/1 인바디의 제지방으로
    expect(EN.maintOn(M, '2026-03-05', 'rest')).toMatchObject({ total: Math.round(k * B1), ex: 0, basis: 'bmr', ffm: 48 })
    // 운동 기록이 없는 운동일은 한 번 하는 것으로: 첫 보정 전이니 시작값의 1회 소모
    expect(EN.maintOn(M, '2026-03-05', 'workout')).toMatchObject({ total: Math.round(k * B1 + 210), ex: 210, exHow: 'planned' })
    // 지난날을 직접 운동일로 정했는데 운동 기록이 없으면 '기록 없이 1회'
    expect(EN.maintOn(M, '2026-03-04', 'workout')).toMatchObject({ ex: 210, exHow: 'assumed' })
    // 시작값 그날은 관찰한 평균에서 운동 평균을 뺀 것과 같다
    expect(EN.maintOn(M, '2026-01-10', 'rest').total).toBe(Math.round(1800 - 120))
  })
  it('starts from the old rest-day and workout-day maintenance when no starting point was entered', () => {
    const S = state({
      inbody: [{ ...ib('2026-03-01', 50, 10), base: 'current' }],
      weights: [{ date: '2026-03-01', kg: 60, device: 'inbody' }],
      workouts: [lift('w1', '2026-03-03', 60)],
    })
    const M = EN.energyModel(S, '2026-03-05')
    expect(M.seed).toMatchObject({ kcal: 1500, perSession: 200, perWeek: 0, end: '2026-03-01', explicit: false })
    expect(EN.maintOn(M, '2026-03-02', 'rest').total).toBe(1500)
    expect(EN.maintOn(M, '2026-03-03', 'workout')).toMatchObject({ total: 1700, ex: 200, exHow: 'logged' })
  })
  it('feeds the day verdict: summarizeDay carries the day’s maintenance and the deficit against it', () => {
    const S = state({
      seed: { kcal: 1800, perSession: 210, perWeek: 4, end: '2026-01-10' },
      inbody: [{ ...ib('2026-01-10', 46, 14), base: 'current' }],
      weights: [{ date: '2026-01-10', kg: 60, device: 'inbody' }],
      diet: [meal('2026-01-12', 1300, { type: 'rest' })],
    })
    const s = NS.summarizeDay(S, '2026-01-12', '2026-01-13')
    expect(s.m.total).toBe(1680)
    expect(s.X.maint).toBe(1680)
    expect(s.X.deficit).toBe(1680 - 1300)
  })
})

describe('calibration', () => {
  // 3/1~3/30 매일 기록: 1,500kcal, 체중은 하루 0.1kg씩, 3/2부터 이틀마다 60분 운동
  const month = (x = {}) => {
    const workouts = days('2026-03-02', 15).filter((_, i) => i % 2 === 0).map((d, i) => lift('w' + i, d, 60))
    return state({
      seed: { kcal: 1800, perSession: 210, perWeek: 4, end: '2026-03-01' },
      inbody: [ib('2026-03-01', 50, 10)],
      weights: losing('2026-03-01', 30),
      diet: days('2026-03-01', 30).map(d => meal(d, 1500)),
      workouts, ...x,
    })
  }
  it('recalibrates k from the last 28 days, taking out the exercise those days really had', () => {
    const S = month()
    const M = EN.energyModel(S, '2026-03-31')
    expect(M.source).toBe('calibrated')
    expect(M.mode).toBe('met')
    expect(M.cal).toMatchObject({ from: '2026-03-03', to: '2026-03-30', diet: 28, weigh: 28 })
    // Forbes: 체지방 10kg → 제지방 몫 10.4/20.4
    const p = 10.4 / 20.4, rho = p * 1816 + (1 - p) * 9440
    expect(M.cal.split).toMatchObject({ how: 'forbes', fm: 10, fmHow: 'inbody' })
    expect(M.cal.slope).toBeCloseTo(-0.1, 6)
    expect(M.cal.tdee).toBeCloseTo(1500 + 0.1 * rho, 3)
    // 운동 소모: 그날 체중 × (5 − 1) × 1시간
    let e = 0
    for (const w of S.workouts) if (w.d >= '2026-03-03' && w.d <= '2026-03-30') e += activeKcal(w, C.r2(60 - 0.1 * (C.dIndex(w.d) - C.dIndex('2026-03-01'))))
    expect(M.cal.eMean).toBeCloseTo(e / 28, 6)
    expect(M.k).toBeCloseTo((M.cal.tdee - e / 28) / 1450, 8)
    // 기간 평균 유지선은 관찰 유지선과 같다: 운동 소모는 날 사이에 나누기만 한다
    let sum = 0
    for (const d of days('2026-03-03', 28)) sum += EN.maintOn(M, d, NS.dayTypeInfo(S, d, '2026-03-31').type).total
    expect(sum / 28).toBeCloseTo(M.cal.tdee, -0.5)
    expect(M.kSE).toBeGreaterThanOrEqual(0)
  })
  it('counts a past day set as a workout day, with no session logged, as one session, the same as the day itself does', () => {
    const A = EN.energyModel(month(), '2026-03-31')
    const S = month()
    for (const d of ['2026-03-20', '2026-03-22']) S.nutri.days[d].type = 'workout'
    S.nutri.days['2026-03-24'].type = 'rest'
    const M = EN.energyModel(S, '2026-03-31')
    // 기록 없는 운동일: 운동 시간 중앙값(60분) 한 번, 그날 체중으로
    const kg = d => C.r2(60 - 0.1 * (C.dIndex(d) - C.dIndex('2026-03-01')))
    const extra = Math.round(4 * kg('2026-03-20')) + Math.round(4 * kg('2026-03-22'))
    expect(M.cal.eMean).toBeCloseTo(A.cal.eMean + extra / 28, 6)
    expect(M.k).toBeCloseTo((M.cal.tdee - M.cal.eMean) / 1450, 8)
    expect(M.k).toBeLessThan(A.k)
    // 하루 유지선도 같은 한 번을 더하니, 보정 기간의 평균 유지선은 그대로 관찰한 유지선
    let sum = 0
    for (const d of days('2026-03-03', 28)) sum += EN.maintOn(M, d, NS.dayTypeInfo(S, d, '2026-03-31').type).total
    expect(sum / 28).toBeCloseTo(M.cal.tdee, -0.5)
  })
  it('keeps the last window that qualified, and says what the latest one still needs', () => {
    const S = month()
    // 3/25부터 식단 기록이 없으면: 어제(4/1)로 끝나는 28일(3/5~)은 식단 20일로 모자라고, 조건이 된 마지막 28일(3/31까지)을 쓴다
    for (const d of days('2026-03-25', 6)) delete S.nutri.days[d]
    const M = EN.energyModel(S, '2026-04-02')
    expect(M.now).toMatchObject({ to: '2026-04-01', ok: false, why: 'short', diet: 20 })
    expect(M.cal).toMatchObject({ from: '2026-03-04', to: '2026-03-31', diet: 21, weigh: 27 })
  })
  it('leaves out days marked as partly logged', () => {
    const S = month()
    for (const d of days('2026-03-03', 8)) S.nutri.days[d].partial = true
    const M = EN.energyModel(S, '2026-03-31')
    expect(M.now).toMatchObject({ ok: false, why: 'short', diet: 20, skip: { partial: 8 } })
    expect(M.source).toBe('seed')
  })
  it('splits the weight change by the InBody lean trend when two standard readings are far enough apart', () => {
    const S = month({ inbody: [ib('2026-01-01', 49, 11), ib('2026-03-01', 50, 10)] })
    const M = EN.energyModel(S, '2026-03-31')
    const rl = 1 / 59
    expect(M.cal.split.how).toBe('inbody')
    expect(M.cal.split.lean).toBeCloseTo(rl, 8)
    expect(M.cal.store).toBeCloseTo((-0.1 - rl) * 9440 + rl * 1816, 4)
  })
  it('uses the session-time median for workouts without a time once calibrated', () => {
    const S = month()
    S.workouts = [...S.workouts, lift('x', '2026-03-31', 0)]
    const M = EN.energyModel(S, '2026-04-01')
    expect(M.medianMin).toBe(60)
    const kg = 60 - 0.1 * 29   // 3/31 앞의 마지막 체중(3/30)
    expect(EN.maintOn(M, '2026-03-31', 'workout').ex).toBe(Math.round(4 * kg * 1))
  })
  it('falls back to body weight without any InBody, with fat mass from BMI when age and sex are known', () => {
    const noIb = x => state({ seed: { kcal: 1800, perSession: 210, perWeek: 4, end: '2026-03-01' }, weights: losing('2026-03-01', 30), diet: days('2026-03-01', 30).map(d => meal(d, 1500)), ...x })
    const A = EN.energyModel(noIb(), '2026-03-31')
    expect(A.basis).toBe('weight')
    expect(A.now.why).toBe('fat')
    expect(A.k).toBeCloseTo((1800 - 120) / 60, 8)
    EN.forgetEnergy()
    const B = EN.energyModel(noIb({ sex: 'male', birthYear: 1996 }), '2026-03-31')
    expect(B.source).toBe('calibrated')
    expect(B.cal.split).toMatchObject({ how: 'forbes', fmHow: 'bmi' })
  })
  it('does not use a window whose result is outside the fence (a typo in the log)', () => {
    const S = month({ diet: days('2026-03-01', 30).map(d => meal(d, 150)) })
    const M = EN.energyModel(S, '2026-03-31')
    expect(M.now).toMatchObject({ ok: false, why: 'odd' })
    expect(M.source).toBe('seed')
  })
})

describe('the calories card', () => {
  it('sets each day against its own maintenance and leaves partly logged days out of the averages', () => {
    const S = state({
      seed: { kcal: 1800, perSession: 210, perWeek: 4, end: '2026-01-10' },
      inbody: [{ ...ib('2026-01-10', 46, 14), base: 'current' }],
      weights: [{ date: '2026-01-10', kg: 60, device: 'inbody' }],
      diet: [meal('2026-01-12', 1300), meal('2026-01-13', 1500), meal('2026-01-14', 900, { partial: true })],
      workouts: [lift('w', '2026-01-13', 60)],
    })
    const rows = kcalVsTraining(S, 3, '2026-01-14')
    expect(rows.map(r => [r.date, r.type, r.eaten, r.maint, r.diff, r.ex, r.partial])).toEqual([
      ['2026-01-14', 'rest', 900, 1680, -780, 0, true],
      ['2026-01-13', 'workout', 1500, 1890, -390, 210, false],
      ['2026-01-12', 'rest', 1300, 1680, -380, 0, false],
    ])
    expect(kcalVsTrainingSum(rows)).toMatchObject({ workout: -390, rest: -380, workoutDays: 1, restDays: 1 })
  })
})

describe('starting point preview', () => {
  it('shows what a new starting point would make of today', () => {
    const S = state({ inbody: [ib('2026-03-01', 50, 10)], weights: [{ date: '2026-03-01', kg: 60, device: 'inbody' }] })
    const p = EN.previewSeed(S, { kcal: 1700, perSession: 200, perWeek: 5, end: '2026-03-01' }, '2026-03-05')
    expect(p.rest.total).toBe(Math.round(1700 - 200 * 5 / 7))
    expect(p.workout.total).toBe(Math.round(1700 - 200 * 5 / 7 + 200))
  })
})
