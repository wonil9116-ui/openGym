import { describe, it, expect } from 'vitest'
import * as NS from './state.js'
import { BIG3, big3Ids, big3Total, exerciseVolume, trainingByDay, effortLevel, monthsSpan, monthGrid, monthSum, inbodySeries, kcalVsTraining, kcalVsTrainingSum } from './stats-extra.js'
import { best1RM } from '../onerm.js'

// 지어낸 예시: 숫자는 계산이 맞는지만 본다.
const at = (d, hm) => new Date(`${d}T${hm}:00`).getTime()
const set = (w, r, x = {}) => ({ w, r, done: true, ...x })
const wk = (id, d, entries, mins = 60) => ({ id, d, start: at(d, '09:00'), end: mins ? at(d, '09:00') + mins * 60000 : 0, entries })

const settings = {
  height: 170, kcal: { workout: 1450, rest: 1250 }, maint: { workout: 1700, rest: 1500 },
  protein: { mult: 2.3, top: 125, upperMult: 3.1, estErr: 0.1 }, fat: { target: 32, floorMult: 0.5, estErr: 0.1 },
  sodium: { max: 2000, unknownWarn: 500, caution: 670 }, kcalTol: 50, deficitPerKgFat: 48, kcalPerKgFat: 7000,
  bmr: { a: 370, b: 21.6 }, lossRate: [0.19, 0.23], scaleOffset: 0.15, trend: { days: 28, low: 0.2, high: 0.4 },
  volumeRef: 8000, labelTol: 0.1, defaults: [], aliases: [], goals: [],
}
const foods = [{ id: 'rice', name: '현미밥', unit: '개', per: 1, p: 3, c: 47, f: 1, k: 200, na: 5, price: 1000 }]

function state() {
  const S = {
    unit: 'kg', bodyweight: [], routines: [], week: {}, dayPlan: {}, queue: { ids: [] },
    workouts: [
      wk('a', '2026-03-02', [{ id: '0043', sets: [set(20, 10, { warmup: true }), set(60, 10), set(60, 10), set(60, 8)] }, { id: '0047', sets: [set(40, 10)] }]),
      wk('b', '2026-03-04', [{ id: '0032', sets: [set(80, 5, { rir: 2 }), set(80, 5, { rir: 1 })] }, { id: '0047', sets: [set(42.5, 8)] }]),
      wk('c', '2026-03-06', [{ id: '0025', sets: [set(50, 5)] }], 0),
    ],
  }
  NS.importNutri(S, {
    kind: 'opengym-nutri', v: 1, settings, foods,
    days: [
      { date: '2026-03-04', type: 'workout', items: [{ id: 'x1', meal: '점심', food: 'rice', name: '현미밥', qty: 7, unit: '개', p: 21, c: 329, f: 7, k: 1400, na: 35, cost: 7000, est: [] }] },
      { date: '2026-03-05', type: 'rest', items: [{ id: 'x2', meal: '점심', food: 'rice', name: '현미밥', qty: 6, unit: '개', p: 18, c: 282, f: 6, k: 1200, na: 30, cost: 6000, est: [] }] },
    ],
    inbody: [
      { date: '2026-03-10', cond: '운동 전', std: true, v: { weight: 60, pbf: 18.2, smm: 27.7 } },
      { date: '2026-02-01', cond: '운동 전', std: true, v: { weight: 61, pbf: 20.5, smm: 27.4 } },
      { date: '2026-02-15', cond: '운동 후', std: false, v: { weight: 61.5, pbf: 19, smm: 28 } },
    ],
  })
  return S
}

describe('the big three', () => {
  it('takes the lifts you did, squat first, the bench you do most before the other', () => {
    expect(BIG3.map(l => l.key)).toEqual(['squat', 'deadlift', 'bench'])
    expect(big3Ids(state())).toEqual(['0043', '0032', '0047', '0025'])
  })
  it('adds up each lift’s best estimated 1RM, and only with all three', () => {
    const S = state()
    const r = big3Total(S)
    const bench = Math.max(best1RM(S, '0047').est, best1RM(S, '0025').est)
    expect(r.parts.map(p => p.key)).toEqual(['squat', 'deadlift', 'bench'])
    expect(r.total).toBeCloseTo(best1RM(S, '0043').est + best1RM(S, '0032').est + bench, 6)
    expect(big3Total({ ...S, workouts: S.workouts.slice(0, 1) }).total).toBe(null)
  })
  it('counts an exercise’s volume as weight × reps over its working sets', () => {
    expect(exerciseVolume(state().workouts[0], '0043', state())).toBe(60 * 28)
  })
})

describe('the effort and time calendar', () => {
  it('sums a day’s time and volume, and averages its sets’ effort', () => {
    const S = state()
    const days = trainingByDay(S, s => (s.rir != null ? s.rir : null))
    expect(days['2026-03-04']).toMatchObject({ n: 1, min: 60, sets: 3, rated: 2, est: 0, rir: 1.5 })
    expect(days['2026-03-02'].rir).toBe(null)
    expect(days['2026-03-06'].min).toBe(0)   // no end time, no minutes
    expect([undefined, days['2026-03-02'], days['2026-03-04'], { rir: 0.5 }].map(effortLevel)).toEqual([0, 1, 3, 4])
    expect(monthSum(days, '2026-03')).toMatchObject({ n: 3, min: 120, rir: 1.5 })
  })
  it('lays a month out in weeks from the first day of the week', () => {
    expect(monthsSpan({ '2026-10-17': {} }, '2026-12-07')).toEqual(['2026-10', '2026-11', '2026-12'])
    expect(monthsSpan({}, '2026-12-07')).toEqual(['2026-12'])
    const dec = monthGrid('2026-12', 1)   // 1 December 2026 is a Tuesday
    expect(dec[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
    expect(dec.flat().filter(Boolean)).toHaveLength(31)
    expect(monthGrid('2026-12', 0)[0][2]).toBe('2026-12-01')
  })
})

describe('InBody results over time', () => {
  it('joins only the measurements taken under the standard conditions', () => {
    const r = inbodySeries(state(), 'pbf')
    expect(r.points.map(p => [p.d, p.y])).toEqual([['2026-02-01', 20.5], ['2026-03-10', 18.2]])
    expect(r.left).toBe(1)
  })
})

describe('training against what was eaten', () => {
  it('sets each day’s calories against its maintenance, next to the day’s volume', () => {
    const rows = kcalVsTraining(state(), 4, '2026-03-06')
    expect(rows.map(r => [r.date, r.type, r.eaten, r.diff, r.vol])).toEqual([
      ['2026-03-06', 'workout', null, null, 250],
      ['2026-03-05', 'rest', 1200, -300, 0],
      ['2026-03-04', 'workout', 1400, -300, 80 * 10 + 42.5 * 8],
      ['2026-03-03', 'rest', null, null, 0],
    ])
    expect(kcalVsTrainingSum(rows)).toMatchObject({ workout: -300, rest: -300, workoutDays: 1, restDays: 1, volDays: 2 })
  })
})
