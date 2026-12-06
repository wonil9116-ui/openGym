import { describe, it, expect } from 'vitest'
import * as C from './calc.js'

// 지어낸 예시 값: 규칙이 맞게 판정하는지만 본다.
const S = {
  height: 170, kcal: { workout: 1450, rest: 1250 }, maint: { workout: 1700, rest: 1500 },
  protein: { mult: 2.3, top: 125, upperMult: 3.1, estErr: 0.1 }, fat: { target: 32, floorMult: 0.5, estErr: 0.1 },
  sodium: { max: 2000, unknownWarn: 500, caution: 670 }, kcalTol: 50, deficitPerKgFat: 48, kcalPerKgFat: 7000,
  bmr: { a: 370, b: 21.6 }, lossRate: [0.19, 0.23], scaleOffset: 0.15, trend: { days: 28, low: 0.2, high: 0.4 },
  volumeRef: 8000, labelTol: 0.1, defaults: [{ food: 'shake', qty: 2 }], goals: [{ key: '1차', fat: 9, fmi: 3.1 }], fatStart: 14,
}
const foods = [
  { id: 'shake', name: '단백질 음료', unit: '개', per: 1, p: 20, c: 7, f: 0.6, k: 105, na: 30, price: 1139 },
  { id: 'rice', name: '현미밥', unit: '개', per: 1, p: 3, c: 47, f: 1, k: 195, na: 5, price: 998 },
  { id: 'chick', name: '닭가슴살', unit: 'g', per: 100, p: 23, c: 1, f: 2, k: 110, na: 300, price: 1500 },
  { id: 'pork', name: '돼지 앞다리', unit: 'g', per: 100, p: 20, c: 0, f: 8, k: 152, na: 60, price: 1050, est: ['p', 'c', 'f', 'k', 'na'] },
]
const fm = C.foodMap(foods)
const base = { date: '2026-11-30', std: true, base: 'current', v: { weight: 60, fat: 10, ffm: 50, smm: 28, water: 36.5, protein: 9.8, bmr: 1450 } }

describe('derive', () => {
  it('turns the baseline InBody into the day targets', () => {
    const D = C.derive(S, base, fm)
    expect(D.pFloor).toBe(115)          // 50 × 2.3
    expect(D.fatFloor).toBe(30)         // 60 × 0.5
    expect(D.cap).toBe(480)             // 10 × 48
    expect(D.def).toEqual({ p: 40, k: 210 })
    expect(D.cutline.rest).toBe(C.r1((1250 - 210) / (115 - 40)))
    expect(D.cutline.workout).toBe(C.r1((1450 - 210) / (115 - 40)))
    expect(D.fmi).toBe(C.r2(10 / 1.7 ** 2))
  })
  it('picks the current baseline, else the newest standard one', () => {
    const list = [{ ...base, base: 'past', date: '2026-10-01' }, { ...base, base: undefined, std: true, date: '2026-12-01' }]
    expect(C.baseline(list).date).toBe('2026-10-01')
    expect(C.baseline([{ ...base, base: undefined, date: '2026-12-01' }]).date).toBe('2026-12-01')
  })
})

describe('summarize', () => {
  const D = C.derive(S, base, fm)
  const day = (type, ...its) => ({ date: '2026-12-07', type, items: its.map(([id, q, meal], i) => C.makeItem(fm[id], q, meal || '점심', 'i' + i)) })

  it('judges calories against the target plus the tolerance', () => {
    const s = C.summarize(day('rest', ['shake', 2, '기본'], ['rice', 2], ['chick', 300]), S, D)
    expect(s.tot.k).toBe(210 + 390 + 330)
    expect(s.J.kcal.s).toBe('ok')
    const over = C.summarize(day('rest', ['shake', 2, '기본'], ['rice', 3], ['chick', 400]), S, D)
    expect(over.tot.k).toBe(210 + 585 + 440)
    expect(over.J.kcal.s).toBe('ok')   // 1,235 ≤ 1,300
    const way = C.summarize(day('rest', ['shake', 2, '기본'], ['rice', 4], ['chick', 400]), S, D)
    expect(way.J.kcal.s).toBe('bad')   // 1,430 > 1,300
  })

  it('lets a protein shortfall inside the estimated-item error pass as a warning', () => {
    // 단백질: 40 + 3 + 70(추정 돼지 350g) = 113 < 115, 추정분 70의 10% = 7 안 → ⚠️
    const s = C.summarize(day('workout', ['shake', 2, '기본'], ['rice', 1], ['pork', 350]), S, D)
    expect(s.tot.p).toBe(113)
    expect(s.J.protein.s).toBe('warn')
    const plain = C.summarize(day('workout', ['shake', 2, '기본'], ['rice', 1], ['chick', 300]), S, D)
    expect(plain.tot.p).toBe(112)
    expect(plain.J.protein.s).toBe('bad')   // 추정 항목이 없으면 여유도 없다
  })

  it('grades fat: target, body-weight floor, below', () => {
    const fat = f => C.summarize({ date: 'x', type: 'rest', items: [{ id: 'a', meal: '점심', p: 120, c: 0, f, k: 1000, na: 100, cost: 0 }] }, S, D).J.fat.s
    expect(fat(32)).toBe('ok')
    expect(fat(30)).toBe('warn')
    expect(fat(29.9)).toBe('bad')
  })

  it('warns on sodium with unknown items only when the room is small', () => {
    const its = na => [{ id: 'a', meal: '점심', p: 120, c: 0, f: 40, k: 1000, na, cost: 0 }, { id: 'b', meal: '점심', p: 0, c: 0, f: 0, k: 0, na: null, cost: 0 }]
    expect(C.summarize({ date: 'x', type: 'rest', items: its(1400) }, S, D).J.sodium.s).toBe('ok')
    expect(C.summarize({ date: 'x', type: 'rest', items: its(1600) }, S, D).J.sodium.s).toBe('warn')
    expect(C.summarize({ date: 'x', type: 'rest', items: its(2100) }, S, D).J.sodium.s).toBe('bad')
  })

  it('reports the deficit and the average kcal/g without the daily defaults', () => {
    const s = C.summarize(day('rest', ['shake', 2, '기본'], ['chick', 200]), S, D)
    expect(s.X.deficit).toBe(1500 - (210 + 220))
    expect(s.X.cutAvg).toBe(C.r1(220 / 46))
  })

  it('has no verdict without a day type or a baseline', () => {
    expect(C.summarize(day(undefined, ['rice', 1]), S, D).J).toBe(null)
    expect(C.summarize(day('rest', ['rice', 1]), S, null).J).toBe(null)
  })
})

describe('weightTrend', () => {
  it('fits the home scale minus its offset, skips marked days, widens a thin window', () => {
    const w = [
      { date: '2026-11-01', kg: 61.0, device: 'inbody' }, { date: '2026-11-08', kg: 60.95, device: 'home' },
      { date: '2026-11-15', kg: 60.6, device: 'inbody' }, { date: '2026-11-17', kg: 62.0, device: 'home', trend: false },
      { date: '2026-11-22', kg: 60.55, device: 'home' }, { date: '2026-11-29', kg: 60.2, device: 'inbody' },
    ]
    const t = C.weightTrend(w, S, '2026-11-29')
    expect(t.pts.find(p => p.date === '2026-11-08').y).toBe(60.8)
    expect(t.n).toBe(5)
    expect(t.lossWk).toBeGreaterThan(0.19)
    expect(t.lossWk).toBeLessThan(0.21)
    expect(t.rule).toContain('유지')
    const late = C.weightTrend(w, S, '2027-01-20')
    expect(late.widened).toBe(true)
  })
})

describe('analyzeInbody', () => {
  const list = [base]
  it('reads a same-water comparison as clean, and a small fat change as BIA noise', () => {
    const e = { date: '2026-12-14', std: true, v: { weight: 59.6, fat: 9.4, ffm: 50.2, water: 36.5, protein: 9.85, bmr: 1454 } }
    const a = C.analyzeInbody(e, [...list, e], S, fm)
    expect(a.vsBase.d.fat).toBe(-0.6)
    expect(a.flags.some(f => f.includes('BIA 오차'))).toBe(true)
    expect(a.flags.some(f => f.includes('깨끗한 비교'))).toBe(true)
    expect(a.goal.left).toBe(0.4)
  })
  it('flags a fat drop faster than the deficit cap allows', () => {
    const e = { date: '2026-12-07', std: true, v: { weight: 58.8, fat: 8.6, ffm: 50.2, water: 36.9, protein: 9.9 } }
    const a = C.analyzeInbody(e, [...list, e], S, fm)
    expect(a.flags.some(f => f.includes('적자 상한'))).toBe(true)
  })
  it('flags a lean-mass swing that moved with water', () => {
    const e = { date: '2026-12-14', std: true, v: { weight: 59.2, fat: 9.8, ffm: 49.4, water: 36.0, protein: 9.8 } }
    const a = C.analyzeInbody(e, [...list, e], S, fm)
    expect(a.flags.some(f => f.includes('글리코겐'))).toBe(true)
  })
  it('keeps a non-standard reading out of the comparison', () => {
    const e = { date: '2026-12-02', std: false, v: { weight: 61 } }
    expect(C.analyzeInbody(e, [...list, e], S, fm).flags[0]).toContain('비교하지 않고')
  })
})

describe('labelCheck', () => {
  it('back-calculates the label and the protein cost per gram', () => {
    const x = C.labelCheck({ name: '새 제품', unit: 'g', per: 100, p: 25, c: 10, f: 5, k: 185, na: 400, pack_price: 9000, pack_units: 600 }, S, C.derive(S, base, fm))
    expect(x.label).toBe(185)
    expect(x.labelOk).toBe(true)
    expect(x.price).toBe(1500)
    expect(x.won).toBe(60)
    expect(x.kpg).toBe(7.4)
  })
})
