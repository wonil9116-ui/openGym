import { describe, it, expect } from 'vitest'
import * as NS from './state.js'

// 지어낸 예시: openGym 운동·체중 기록과 식단 기록이 어떻게 이어지는지만 본다.
const settings = {
  height: 170, kcal: { workout: 1450, rest: 1250 }, maint: { workout: 1700, rest: 1500 },
  protein: { mult: 2.3, top: 125, upperMult: 3.1, estErr: 0.1 }, fat: { target: 32, floorMult: 0.5, estErr: 0.1 },
  sodium: { max: 2000, unknownWarn: 500, caution: 670 }, kcalTol: 50, deficitPerKgFat: 48, kcalPerKgFat: 7000,
  bmr: { a: 370, b: 21.6 }, lossRate: [0.19, 0.23], scaleOffset: 0.15, trend: { days: 28, low: 0.2, high: 0.4 },
  volumeRef: 8000, labelTol: 0.1, defaults: [{ food: 'shake', qty: 2 }], aliases: [], goals: [],
}
const foods = [
  { id: 'shake', name: '단백질 음료', unit: '개', per: 1, p: 20, c: 7, f: 0.6, k: 105, na: 30, price: 1139 },
  { id: 'rice', name: '현미밥', unit: '개', per: 1, p: 3, c: 47, f: 1, k: 195, na: 5, price: 998 },
]
const file = {
  kind: 'opengym-nutri', v: 1, settings, foods, notes: { profile: '예시' },
  days: [{ date: '2026-12-05', type: 'rest', items: [] }],
  inbody: [
    { date: '2026-11-30', cond: '오전·공복·운동 전', std: true, base: 'current', v: { weight: 60, fat: 10, ffm: 50, smm: 28, water: 36.5 } },
    { date: '2026-11-30', id: '2026-11-30-post', cond: '운동 후', std: false, v: { weight: 60.5 } },
  ],
  weights: [{ date: '2026-11-30', kg: 60, device: 'inbody' }, { date: '2026-12-03', kg: 60.1, device: 'home' }, { date: '2026-11-24', kg: 61.2, device: 'home', trend: false }],
}
const profile = () => ({ unit: 'kg', workouts: [], bodyweight: [], routines: [], week: {}, dayPlan: {}, queue: { ids: [] } })
const loaded = () => { const S = profile(); NS.importNutri(S, file); return S }

describe('import', () => {
  it('brings in the file and puts the weights into the openGym weigh-ins', () => {
    const S = loaded()
    expect(S.nutri.settings.kcal.rest).toBe(1250)
    expect(S.nutri.foods).toHaveLength(2)
    expect(S.nutri.inbody).toHaveLength(1)   // 같은 날 두 번째 측정(운동 후)은 빼고
    expect(S.bodyweight.map(b => b.d)).toEqual(['2026-11-24', '2026-11-30', '2026-12-03'])
    const pts = NS.weightPoints(S)
    expect(pts.find(p => p.date === '2026-11-30').device).toBe('inbody')
    expect(pts.find(p => p.date === '2026-12-03').device).toBe('home')
    expect(pts.find(p => p.date === '2026-11-24').trend).toBe(false)
  })
  it('does not add the same weight twice on a second import', () => {
    const S = loaded()
    NS.importNutri(S, file)
    expect(S.bodyweight).toHaveLength(3)
    expect(S.bodyweight.every(b => (b.ins || [1]).length === 1)).toBe(true)
  })
  it('refuses a file that is not a diet export', () => {
    expect(() => NS.importNutri(profile(), { kind: 'something-else' })).toThrow()
  })
})

describe('day type', () => {
  it('follows an explicit choice, then the openGym workout of that day, then the date', () => {
    const S = loaded()
    expect(NS.dayTypeInfo(S, '2026-12-05', '2026-12-07')).toEqual({ type: 'rest', how: 'set' })
    expect(NS.dayTypeInfo(S, '2026-12-06', '2026-12-07')).toEqual({ type: 'rest', how: 'past' })
    S.workouts = [{ id: 'w1', d: '2026-12-06', start: new Date('2026-12-06T18:00:00').getTime(), end: new Date('2026-12-06T19:10:00').getTime(), entries: [{ id: 'x-bench', sets: [{ w: 60, r: 8, done: true }, { w: 60, r: 7, done: true }, { w: 40, r: 10, done: true, phase: 'warmup' }] }] }]
    expect(NS.dayTypeInfo(S, '2026-12-06', '2026-12-07')).toEqual({ type: 'workout', how: 'logged' })
    const b = NS.dayWorkouts(S, '2026-12-06')[0]
    expect(b.vol).toBe(900)   // 워밍업은 볼륨에서 빠진다
    expect(b.sets).toBe(2)
    expect(NS.dayTypeInfo(S, '2026-12-07', '2026-12-07').how).toBe('none')
  })
})

describe('editing a day', () => {
  it('starts a new day with the daily defaults, keeps their ids stable, and edits by id', () => {
    const S = loaded()
    const v = NS.dayView(S, '2026-12-07', '2026-12-07')
    expect(v.saved).toBe(false)
    expect(v.day.items.map(i => i.id)).toEqual(['d0'])
    const { day, log } = NS.applyDayEdit(S, { add: [{ food_id: 'rice', qty: 2, meal: '점심' }], change: [{ item_id: 'd0', qty: 1 }], day_type: 'workout' }, '2026-12-07')
    expect(log[0]).toBe('운동일')
    NS.putDay(S, day)
    const s = NS.summarizeDay(S, '2026-12-07', '2026-12-07')
    expect(s.type).toBe('workout')
    expect(s.tot.p).toBe(26)
    expect(s.tot.k).toBe(105 + 390)
    expect(s.J.kcal.s).toBe('ok')
    const back = NS.applyDayEdit(S, { day_type: 'auto', remove: [day.items[1].id] }, '2026-12-07').day
    expect(back.type).toBeUndefined()
    expect(back.items).toHaveLength(1)
  })
  it('refuses unknown foods and item ids instead of guessing', () => {
    const S = loaded()
    expect(() => NS.applyDayEdit(S, { add: [{ food_id: 'nope' }] }, '2026-12-07')).toThrow()
    expect(() => NS.applyDayEdit(S, { change: [{ item_id: 'nope', qty: 1 }] }, '2026-12-07')).toThrow()
  })
})

describe('InBody', () => {
  it('records a reading with its weigh-in, moves the baseline, and removes both', () => {
    const S = loaded()
    NS.putInbody(S, { date: '2026-12-14', values: { weight: 59.4, pbf: 15.5, smm: 28.2, water: 36.6 }, condition: '오전·공복·운동 전', standard: true })
    const e = S.nutri.inbody.find(i => i.date === '2026-12-14')
    expect(e.v.fat).toBe(9.2)
    expect(e.v.ffm).toBe(50.2)
    expect(NS.weightPoints(S).find(p => p.date === '2026-12-14')).toMatchObject({ kg: 59.4, device: 'inbody' })
    NS.setBaseline(S, '2026-12-14')
    expect(S.nutri.inbody.find(i => i.date === '2026-11-30').base).toBe('past')
    expect(NS.derivedOf(S).pFloor).toBe(Math.round(50.2 * 2.3))
    NS.removeInbody(S, '2026-12-14')
    expect(S.nutri.inbody.some(i => i.date === '2026-12-14')).toBe(false)
    expect(S.bodyweight.some(b => b.d === '2026-12-14')).toBe(false)
  })
})

describe('export', () => {
  it('round-trips without turning automatic day types into chosen ones', () => {
    const S = loaded()
    S.nutri.days['2026-12-06'] = { date: '2026-12-06', items: [] }
    const out = NS.exportNutri(S, '2026-12-07')
    expect(out.kind).toBe('opengym-nutri')
    expect(out.days.find(d => d.date === '2026-12-06').typeHow).toBe('past')
    const T = profile(); NS.importNutri(T, JSON.parse(JSON.stringify(out)))
    expect(T.nutri.days['2026-12-06'].type).toBeUndefined()
    expect(T.nutri.days['2026-12-05'].type).toBe('rest')
  })
})
