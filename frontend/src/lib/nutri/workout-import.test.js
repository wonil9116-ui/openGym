import { describe, it, expect, afterEach } from 'vitest'
import { readFile, earlierImport, reimport, undoReimport, picksFrom, importReport } from './workout-import.js'

const TZ0 = process.env.TZ
afterEach(() => { process.env.TZ = TZ0 })

// A Korean workout app's export layout: UTC times, Korean names, '-' for no load.
const CSV = [
  'Date,Exercise,Weight(kg),Reps,Duration(s),Distance(m),Rpe,Set type,Grip type',
  '2026-03-09T01:10:00.000Z,머신 체스트 프레스,40,12,-,-,-,일반,노멀',
  '2026-03-09T23:50:00.000Z,풀 업,-,10,-,-,-,일반,노멀',
  '2026-03-09T23:50:00.000Z,데드리프트,90,5,-,-,-,일반,노멀',
  '2026-03-09T23:50:00.000Z,랫 풀 다운,55,10,-,-,-,일반,노멀',
].join('\n')

const at = (d, hm) => new Date(`${d}T${hm}:00`).getTime()
const set = (w, r) => ({ w, r, done: true })
// What the import made of that file before it knew Korean names or time zones: exercises of your
// own named as in the file, and the 23:40 UTC session on the day before, as written.
function earlierState() {
  return {
    unit: 'kg', routines: [], exWeights: {}, bodyweight: [], exAliases: {}, active: null,
    customEx: [
      { id: 'imaaa1', n: '머신 체스트 프레스', custom: true, eq: 'custom', tg: '', desc: '', bp: 'chest' },
      { id: 'imaaa2', n: '풀 업', custom: true, eq: 'custom', tg: '', desc: '', bp: 'back' },
      { id: 'imaaa3', n: '데드리프트', custom: true, eq: 'custom', tg: '', desc: '', bp: 'upper legs' },
      { id: 'imaaa4', n: '랫 풀 다운', custom: true, eq: 'custom', tg: '', desc: '', bp: 'back' },
      { id: 'mine1', n: '나의 운동', custom: true, eq: 'custom', tg: '', desc: '', bp: 'back' },
    ],
    workouts: [
      { id: 'old1', d: '2026-03-09', start: at('2026-03-09', '01:10'), entries: [{ id: 'imaaa1', sets: [set(40, 12)] }] },
      { id: 'old2', d: '2026-03-09', start: at('2026-03-09', '23:50'), entries: [{ id: 'imaaa2', sets: [set(0, 10)] }, { id: 'imaaa3', sets: [set(90, 5)] }, { id: 'imaaa4', sets: [set(55, 10)] }] },
      // logged in openGym itself: not the import's, stays
      { id: 'own1', d: '2026-12-07', start: at('2026-12-07', '09:00'), entries: [{ id: '0043', sets: [set(60, 10)] }, { id: 'mine1', sets: [set(20, 10)] }] },
    ],
  }
}

describe('putting an earlier wrong-name import right', () => {
  it('finds the exercises of your own an earlier import made, and the workouts made of nothing else', () => {
    process.env.TZ = 'Asia/Seoul'
    const S = earlierState()
    const parsed = readFile(S, CSV)
    // Read now, the names still land on the earlier import's exercises (priorCustom).
    expect(parsed.workouts.flatMap(w => w.entries.map(e => e.id))).toEqual(['imaaa1', 'imaaa2', 'imaaa3', 'imaaa4'])
    const plan = earlierImport(S, parsed.names)
    expect(plan.merges).toEqual([
      { from: 'imaaa1', to: '0577', name: '머신 체스트 프레스' }, { from: 'imaaa2', to: '0652', name: '풀 업' },
      { from: 'imaaa3', to: '0032', name: '데드리프트' }, { from: 'imaaa4', to: '2330', name: '랫 풀 다운' },
    ])
    expect(plan.drop).toEqual(['old1', 'old2'])
    expect(earlierImport({ ...S, customEx: S.customEx.slice(4) }, parsed.names)).toBe(null)
  })

  it('puts the file in again under library names and on the right days, and Undo puts it all back', () => {
    process.env.TZ = 'Asia/Seoul'
    const S = earlierState()
    const before = JSON.parse(JSON.stringify(S))
    const plan = earlierImport(S, readFile(S, CSV).names)
    const out = reimport(S, CSV, plan, { now: 1000 })
    expect(out.res.added).toBe(2)
    const byDay = S.workouts.map(w => [w.d, w.entries.map(e => e.id).join(' ')]).sort()
    expect(byDay).toEqual([['2026-03-09', '0577'], ['2026-03-10', '0652 0032 2330'], ['2026-12-07', '0043 mine1']])
    expect(S.customEx.map(c => c.id)).toEqual(['mine1'])
    // The file's names stay with the library exercises as other names.
    expect(S.exAliases['0652']).toContain('풀 업')
    expect(readFile(S, CSV).unmatchedNames).toEqual([])
    undoReimport(S, out.undo, { now: 2000 })
    expect(S.workouts.map(w => w.id).sort()).toEqual(['old1', 'old2', 'own1'])
    expect(S.customEx.map(c => c.id).sort()).toEqual(before.customEx.map(c => c.id).sort())
    expect(S.exAliases['0652'] || []).not.toContain('풀 업')
  })

  it('changes nothing when the file cannot be read', () => {
    const S = earlierState()
    const before = JSON.parse(JSON.stringify(S))
    const plan = earlierImport(S, ['풀 업'])
    expect(reimport(S, 'not,a\nworkout,file', plan)).toBe(null)
    expect(S.workouts.map(w => w.id)).toEqual(before.workouts.map(w => w.id))
    expect(S.customEx.map(c => c.id)).toEqual(before.customEx.map(c => c.id))
  })
})

describe('Claude’s name pairs and report', () => {
  it('takes a library id or an English name, and drops what the library does not have', () => {
    const picks = picksFrom({ '오리지널 스쿼트': '0043', '케이블 뭐시기': 'cable lateral raise', '없는 것': 'zzz qqq' })
    expect([...picks.entries()]).toEqual([['오리지널 스쿼트', { name: '오리지널 스쿼트', id: '0043' }], ['케이블 뭐시기', { name: '케이블 뭐시기', id: '0178' }]])
  })

  it('says what each name becomes and offers candidates for the rest', () => {
    process.env.TZ = 'Asia/Seoul'
    const S = { unit: 'kg', workouts: [], customEx: [], exAliases: {} }
    const csv = CSV + '\n2026-03-10T01:00:00.000Z,인클라인 덤벨 프레스,20,10,-,-,-,일반,노멀'
    const r = importReport(S, readFile(S, csv), id => 'ko:' + id)
    expect(r).toMatchObject({ sessions: 2, sets: 5, matched: 4, new_own_exercises: 1 })
    expect(r.names.find(n => n.name === '풀 업').becomes).toBe('ko:0652 (id 0652)')
    expect(r.unmatched[0].name).toBe('인클라인 덤벨 프레스')
    expect(r.unmatched[0].candidates.length).toBeGreaterThan(0)
    // With Claude's pick the name is matched.
    const picked = readFile(S, csv, picksFrom({ '인클라인 덤벨 프레스': '0314' }))
    expect(picked.unmatchedNames).toEqual([])
    expect(r.earlier_import).toBeUndefined()
  })
})
