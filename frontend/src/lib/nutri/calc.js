// 식단·체성분 계산 규칙 (식단 탭). Claude 채팅에서 쓰던 판정을 그대로 옮긴 순수 함수들.
// 화면·Claude 도구·테스트가 모두 이 파일 하나로 계산해서 같은 날의 판정이 어디서나 같다.
//
// 값은 기록하는 순간의 스냅샷(makeItem): 식품 값이 나중에 바뀌어도 지난 기록은 그대로다.

export const r1 = x => Math.round(x * 10) / 10
export const r2 = x => Math.round(x * 100) / 100
export const num = x => (x === null || x === undefined || x === '' || isNaN(+x)) ? null : +x
const DAY_MS = 86400000
export const sg = x => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x)
export const dIndex = s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY_MS }
export const addDays = (s, n) => new Date((dIndex(s) + n) * DAY_MS).toISOString().slice(0, 10)

export function foodMap(foods) { const m = {}; for (const f of foods || []) m[f.id] = f; return m }

// 음식 1개 + 양 → 기록 항목 (값은 기록 시점 스냅샷)
export function makeItem(f, qty, meal, id) {
  const m = qty / (f.per || 1)
  const v = k => f[k] === null || f[k] === undefined ? null : (k === 'na' ? Math.round(f[k] * m) : r1(f[k] * m))
  const cost = f.gift ? 0 : (f.price === null || f.price === undefined ? null : Math.round(f.price * m))
  return { id, meal: meal || '기타', food: f.id, name: f.short || f.name, qty, unit: f.unit,
    p: v('p'), c: v('c'), f: v('f'), k: v('k'), na: v('na'), cost, est: f.est || [], gift: !!f.gift }
}

// 기준 인바디: base === 'current' (없으면 가장 최근 기준 → 가장 최근 정상 조건)
export function baseline(inbody, anyPast) {
  const ok = (inbody || []).filter(e => e.v && e.v.ffm != null && e.v.fat != null).sort((a, b) => a.date < b.date ? 1 : -1)
  if (!anyPast) { const c = ok.find(e => e.base === 'current'); if (c) return c }
  return ok.find(e => e.base === 'current' || e.base === 'past') || ok.find(e => e.std) || null
}

export function defaultTotals(S, fm) {
  let p = 0, k = 0
  for (const d of S.defaults || []) { const f = fm[d.food]; if (f) { p += f.p * d.qty / f.per; k += f.k * d.qty / f.per } }
  return { p: r1(p), k: Math.round(k) }
}

// 인바디 기준값 → 하루 목표들
export function derive(S, base, fm) {
  if (!base) return null
  const h2 = (S.height / 100) ** 2, v = base.v
  const pFloor = Math.round(v.ffm * S.protein.mult)
  const def = defaultTotals(S, fm)
  const cut = t => r1((S.kcal[t] - def.k) / (pFloor - def.p))
  return {
    date: base.date, weight: v.weight, ffm: v.ffm, fat: v.fat, smm: v.smm,
    pFloor, pTop: S.protein.top, pUpper: Math.round(v.ffm * S.protein.upperMult),
    fatFloor: r1(v.weight * S.fat.floorMult), fatTarget: S.fat.target,
    cap: Math.round(v.fat * S.deficitPerKgFat),
    fmi: r2(v.fat / h2), ffmi: r1(v.ffm / h2 + 6.3 * (1.8 - S.height / 100)),
    cutline: { rest: cut('rest'), workout: cut('workout') }, def,
  }
}

// 하루 합계·판정. day.type(workout|rest)이 있어야 판정한다.
// maintKcal: 그날 유지선(energy.js가 계산한 값). 없으면 기준의 운동일·쉬는 날 유지선.
export function summarize(day, S, D, maintKcal = null) {
  const items = (day && day.items) || []
  const type = day && day.type
  const tot = { p: 0, c: 0, f: 0, k: 0, na: 0, cost: 0 }, unk = { p: 0, c: 0, f: 0, k: 0, na: 0, cost: 0 }, est = { p: 0, c: 0, f: 0, k: 0, na: 0, cost: 0 }
  let estP = 0, estF = 0, defP = 0, defK = 0, gift = 0
  for (const it of items) {
    for (const k of ['p', 'c', 'f', 'k', 'na', 'cost']) {
      const x = it[k]
      if (x === null || x === undefined) unk[k]++; else tot[k] += x
      if ((it.est || []).includes(k === 'cost' ? 'price' : k) && x != null) est[k]++
    }
    if ((it.est || []).includes('p') && it.p != null) estP += it.p
    if ((it.est || []).includes('f') && it.f != null) estF += it.f
    if (it.meal === '기본') { defP += it.p || 0; defK += it.k || 0 }
    if (it.gift) gift++
  }
  for (const k of ['p', 'c', 'f']) tot[k] = r1(tot[k])
  tot.k = Math.round(tot.k); tot.na = Math.round(tot.na); tot.cost = Math.round(tot.cost)
  const out = { date: day && day.date, type, items, tot, unk, est, gift, J: null, X: null }
  if (!D || !type || !S) return out

  const kT = S.kcal[type], tol = S.kcalTol
  const J = {}
  const kd = tot.k - kT
  J.kcal = { v: tot.k, target: kT, diff: kd, s: tot.k <= kT + tol ? 'ok' : 'bad', unk: unk.k }
  if (unk.k && J.kcal.s === 'ok' && kT + tol - tot.k < 100) J.kcal.s = 'warn'

  const pMargin = r1(estP * S.protein.estErr)
  const ps = tot.p >= D.pFloor ? 'ok' : (D.pFloor - tot.p <= pMargin ? 'warn' : 'bad')
  J.protein = { v: tot.p, floor: D.pFloor, top: D.pTop, upper: D.pUpper, diff: r1(tot.p - D.pFloor), margin: pMargin, s: ps }

  const fMargin = r1(estF * S.fat.estErr)
  const fs = tot.f >= D.fatTarget ? 'ok' : tot.f >= D.fatFloor ? 'warn' : (D.fatFloor - tot.f <= fMargin ? 'warn' : 'bad')
  J.fat = { v: tot.f, target: D.fatTarget, floor: D.fatFloor, margin: fMargin, s: fs }

  const naMax = S.sodium.max
  const ns = tot.na > naMax ? 'bad' : (unk.na && naMax - tot.na < S.sodium.unknownWarn ? 'warn' : 'ok')
  J.sodium = { v: tot.na, max: naMax, room: naMax - tot.na, unk: unk.na, s: ns }

  const maint = maintKcal ?? (S.maint ? num(S.maint[type]) : null)
  const deficit = maint == null ? null : maint - tot.k
  const restP = tot.p - defP, restK = tot.k - defK
  out.X = {
    maint, deficit, cap: D.cap, capPct: deficit == null ? null : Math.round(deficit / D.cap * 100),
    cutAvg: restP > 0 ? r1(restK / restP) : null, cutline: D.cutline[type],
    left: { k: kT - tot.k, p: r1(D.pFloor - tot.p), na: naMax - tot.na },
  }
  out.J = J
  return out
}

// 체중 추세 (인바디 + 집 체중계 환산) — 최근 N일 회귀.
// weights: [{ date, kg, device: 'home' | 'inbody', trend?: false }]
export function weightTrend(weights, S, today) {
  const pts = (weights || []).filter(w => w.kg != null).map(w => ({ date: w.date, x: dIndex(w.date), y: w.device === 'home' ? r2(w.kg - S.scaleOffset) : w.kg, dev: w.device, skip: w.trend === false }))
    .sort((a, b) => a.x - b.x)
  const use = pts.filter(p => !p.skip)
  if (!pts.length || !use.length) return { pts, n: 0 }
  const end = today ? Math.max(dIndex(today), use[use.length - 1].x) : use[use.length - 1].x
  let win = use.filter(p => p.x >= end - S.trend.days), widened = false
  if (win.length < 4) { win = use.slice(-6); widened = true }
  const fit = arr => {
    const n = arr.length; if (n < 3) return null
    const mx = arr.reduce((s, p) => s + p.x, 0) / n, my = arr.reduce((s, p) => s + p.y, 0) / n
    let a = 0, b = 0; for (const p of arr) { a += (p.x - mx) * (p.y - my); b += (p.x - mx) ** 2 }
    if (!b) return null; const slope = a / b; return { slope, icpt: my - slope * mx, n }
  }
  const f = fit(win), all = fit(use)
  let rule = null, lossWk = null
  if (f) {
    lossWk = r2(-f.slope * 7)
    const { low, high } = S.trend
    const up = (S.kcal.workout + 100).toLocaleString('ko-KR'), down = (S.kcal.workout - 100).toLocaleString('ko-KR')
    rule = lossWk >= high ? `주 ${high}kg 이상 빠짐 → 규칙상 상향 기준 (${up})`
      : lossWk >= low ? `주 ${low}~${high}kg → 규칙상 지금 칼로리 유지`
      : lossWk > 0 ? `주 ${low}kg보다 느림 → 3~4주 평균으로 지켜보기`
      : `안 빠짐 → 규칙상 하향 기준 (${down})`
  }
  return { pts, n: win.length, widened, lossWk, rule, fit: f, allFit: all, allLossWk: all ? r2(-all.slope * 7) : null, from: win[0] && win[0].date, to: win.length ? win[win.length - 1].date : null }
}

// 인바디 한 번 → 해석 스냅샷
export function analyzeInbody(e, list, S, fm) {
  const h2 = (S.height / 100) ** 2, v = e.v
  const prior = (list || []).filter(x => x.date < e.date && x.std && x.v && x.v.ffm != null)
  const prev = prior.sort((a, b) => a.date < b.date ? 1 : -1)[0] || null
  const base = baseline((list || []).filter(x => x.date < e.date), true) || null
  const cmp = ref => {
    if (!ref) return null
    const days = dIndex(e.date) - dIndex(ref.date)
    const d = {}; for (const k of ['weight', 'fat', 'ffm', 'smm', 'water', 'protein', 'pbf']) if (v[k] != null && ref.v[k] != null) d[k] = r1(v[k] - ref.v[k])
    return { date: ref.date, days, d }
  }
  const vsBase = cmp(base), vsPrev = cmp(prev)
  const flags = []
  if (!e.std) flags.push('측정 조건이 기준(오전·공복·운동 전)과 달라 체성분은 비교하지 않고 체중 추세에만 반영')
  const md = s => s.slice(5).replace('-', '/')
  if (e.std && vsPrev && vsPrev.days > 0 && vsPrev.d.fat != null && vsPrev.d.fat < 0) {
    const wk = vsPrev.days / 7, capKgWk = r2(Math.round(prev.v.fat * S.deficitPerKgFat) * 7 / S.kcalPerKgFat), rate = r2(-vsPrev.d.fat / wk)
    if (rate > capKgWk) flags.push(`직전(${md(prev.date)}) 대비 체지방 감소가 주 ${rate}kg 속도로 적자 상한(주 ${capKgWk}kg)보다 빠름 → 수분 등 BIA 오차가 섞였을 가능성, 판단은 기준 대비로`)
  }
  if (e.std && vsBase && vsBase.days > 0) {
    const d = vsBase.d, tag = `기준(${md(base.date)}) 대비`
    if (d.fat != null && Math.abs(d.fat) < 1) flags.push(`${tag} 체지방 변화 ${sg(d.fat)}kg는 BIA 오차(±1kg) 범위 안`)
    if (d.ffm != null && d.water != null) {
      if (Math.abs(d.water) < 0.15) flags.push(`${tag} 체수분이 같아 깨끗한 비교 → 체중 변화를 그대로 체성분 변화로 읽어도 됨`)
      else if (Math.abs(d.ffm) >= 0.5 && Math.sign(d.ffm) === Math.sign(d.water) && Math.abs(d.water) >= 0.6 * Math.abs(d.ffm))
        flags.push(`${tag} 제지방 ${sg(d.ffm)}kg 중 대부분이 체수분(${sg(d.water)}L)과 같이 움직임 → 운동 공백·재개 직후라면 글리코겐·수분 변동일 가능성 (체성분 단백질 ${d.protein == null ? '?' : sg(d.protein)}kg)`)
    }
    if (d.ffm != null && d.ffm < 0 && d.protein != null && Math.abs(d.protein) < 0.05) flags.push(`${tag} 체성분 단백질은 그대로 → 조직 손실 신호는 없음`)
  }
  if (v.bmr != null && v.ffm != null) {
    const exp = Math.round(S.bmr.a + S.bmr.b * v.ffm)
    if (Math.abs(exp - v.bmr) > 5) flags.push(`기초대사량 ${v.bmr}이 공식값(${S.bmr.a}+${S.bmr.b}×제지방 = ${exp})과 다름 → 입력값 확인`)
  }
  let derived = null, goal = null
  if (v.ffm != null && v.fat != null && v.weight != null) {
    derived = derive(S, { date: e.date, v }, fm)
    const g = (S.goals || [])[0]
    if (g) {
      const left = r1(v.fat - g.fat)
      const [lo, hi] = S.lossRate
      goal = { key: g.key, fatGoal: g.fat, left, fmi: r2(v.fat / h2), fmiGoal: g.fmi, targetWeight: r1(v.ffm + g.fat),
        weeks: left > 0 ? [Math.round(left / hi), Math.round(left / lo)] : [0, 0],
        eta: left > 0 ? [addDays(e.date, Math.round(left / hi * 7)), addDays(e.date, Math.round(left / lo * 7))] : null,
        pct: S.fatStart ? Math.max(0, Math.min(100, Math.round((S.fatStart - v.fat) / (S.fatStart - g.fat) * 100))) : null }
    }
  }
  return { date: e.date, cond: e.cond, std: !!e.std, v, vsBase, vsPrev, flags, derived, goal,
    smmRatio: v.smm != null && v.ffm ? r2(v.smm / v.ffm) : null, base: e.base || null }
}

// 음식 지표: 원/g · kcal/g · 커트라인 · 나트륨 경고
export function foodMetrics(f, S, D) {
  const won = f.price != null && f.p > 0 && !f.gift ? Math.round(f.price / f.p) : null
  const kpg = f.p > 0 && f.k != null ? r1(f.k / f.p) : null
  const cut = D ? D.cutline.rest : null
  const label = (f.p != null && f.c != null && f.f != null && f.k) ? Math.round(4 * f.p + 4 * f.c + 9 * f.f) : null
  const labelDiff = label != null ? Math.round((label - f.k) / f.k * 100) : null
  return { won, kpg, pass: kpg != null && cut != null ? kpg <= cut : null, cut,
    salty: f.na != null && f.na * (f.dq || f.per) / f.per >= S.sodium.caution, label, labelDiff,
    labelOk: labelDiff == null ? null : Math.abs(labelDiff) <= S.labelTol * 100 }
}

// 새 제품 라벨 점검 (저장 전)
export function labelCheck(x, S, D) {
  const per = num(x.per) || 1, p = num(x.p), c = num(x.c), f = num(x.f), k = num(x.k), na = num(x.na)
  let price = num(x.price)
  if (price == null && num(x.pack_price) != null && num(x.pack_units)) price = Math.round(num(x.pack_price) / num(x.pack_units) * per)
  const food = { p, c, f, k, na, price, per, dq: num(x.dq) || per, gift: false }
  const m = foodMetrics(food, S, D)
  return { name: x.name, unit: x.unit, per, p, c, f, k, na, price, won: m.won, kpg: m.kpg,
    cutRest: D && D.cutline.rest, cutWork: D && D.cutline.workout, passRest: m.pass,
    passWork: m.kpg != null && D ? m.kpg <= D.cutline.workout : null,
    label: m.label, labelDiff: m.labelDiff, labelOk: m.labelOk, salty: m.salty }
}
