import { describe, it, expect, afterEach } from 'vitest'
import { KO_NAMES, koreanExercise, koToEnglish, isKorean } from './ko-exercises.js'
import { matchExercise, exerciseCandidates, parseWhen } from '../import-csv.js'
import { parseImportFile } from '../import-apps.js'
import { normDate } from './files.js'
import { EXIDX } from '../exercises.js'

const TZ0 = process.env.TZ
const inTz = (tz, fn) => { process.env.TZ = tz; return fn() }
afterEach(() => { process.env.TZ = TZ0 })

// The names a Korean workout app exports, each with the lift it is.
const REAL = {
  '바벨 스쿼트': '0043', '머신 레그 프레스': '2267', '레그 프레스': '0739', '힙 어덕션': '0598', '힙 어브덕션': '0597',
  '레그 익스텐션': '0585', '라잉 레그 컬': '0586', '바벨 인클라인 벤치 프레스': '0047', '머신 체스트 프레스': '0577',
  '머신 플라이': '0596', '케이블 로우 플라이': '0179', '머신 시티드 딥스': '1451', '머신 레터럴 레이즈': '0584',
  '케이블 크로스오버 리버스 플라이': '0154', '케이블 익스터널 로테이션': '0235', '케이블 페이스 풀': '5656', '데드리프트': '0032',
  '풀 업': '0652', '랫 풀 다운': '2330', '클로즈 그립 랫 풀 다운': '1047', '머신 랫 풀 다운': '0579', '머신 라잉 티 바 로우': '1194',
  '케이블 시티드 로우': '0861', '머신 시티드 로우': '1350', '머신 로우 로우': '4214', '케이블 스트레이트 암 풀 다운': '0238',
}

describe('Korean exercise names', () => {
  it('knows only lifts the catalogue has', () => {
    for (const id of Object.values(KO_NAMES)) expect(EXIDX[id], id).toBeTruthy()
  })

  it('finds every lift of the real export, spaced or not', () => {
    for (const [name, id] of Object.entries(REAL)) {
      expect(matchExercise(name), name).toBe(id)
      expect(matchExercise(name.replace(/\s+/g, '')), name).toBe(id)
    }
    expect(koreanExercise('랫풀다운')).toBe('2330')
    expect(exerciseCandidates('케이블 페이스 풀')).toMatchObject({ id: '5656', kind: 'alias' })
  })

  it('reads a name it was not told word by word in English, through the usual aliases', () => {
    expect(koToEnglish('머신 로우 로우')).toEqual(['machine row row', 'machine row low', 'machine low row', 'machine low low'])
    expect(matchExercise('벤치 프레스')).toBe('0025')
    expect(matchExercise('바벨 로우')).toBe('0027')
    expect(matchExercise('시티드 레그 컬')).toBe('0599')
    expect(matchExercise('해머 컬')).toBe('0313')
    expect(matchExercise('트라이셉스 푸시다운')).toBe('0241')
    expect(matchExercise('덤벨 숄더 프레스')).toBe('0405')
    expect(koToEnglish('스미스 머신 스쿼트')).toEqual(['smith machine squat'])
  })

  it('leaves a name with a word it does not know unmatched rather than guess', () => {
    expect(koToEnglish('바벨 무지개 스쿼트')).toEqual([])
    expect(matchExercise('바벨 무지개 스쿼트')).toBe(null)
    expect(exerciseCandidates('바벨 무지개 스쿼트').id).toBe(null)
    // An English name keeps the English way, even with a Korean word in it.
    expect(isKorean('Squat (바벨)')).toBe(false)
    expect(matchExercise('Squat (Barbell)')).toBe('0043')
  })
})

describe('times that name their zone', () => {
  it('reads a UTC stamp on this device’s clock', () => {
    const seoul = inTz('Asia/Seoul', () => parseWhen('2026-03-09T23:50:00.000Z'))
    expect(seoul).toEqual({ d: '2026-03-10', t: (8 * 60 + 50) * 60000 })
    expect(inTz('Asia/Seoul', () => parseWhen('2026-03-09T23:50:00+00:00'))).toEqual(seoul)
    expect(inTz('America/Los_Angeles', () => parseWhen('2026-03-10T02:00:00Z')).d).toBe('2026-03-09')
    // Another offset is the clock where it was recorded (Apple Health): read as written, as before.
    expect(inTz('America/Los_Angeles', () => parseWhen('2026-03-10T08:50:00+09:00'))).toEqual(seoul)
    expect(inTz('Asia/Seoul', () => parseWhen('2026-09-01 07:05:00 +0200'))).toEqual({ d: '2026-09-01', t: (7 * 60 + 5) * 60000 })
    expect(inTz('Asia/Seoul', () => parseWhen('2026-09-01 08:00:00 +0000'))).toEqual({ d: '2026-09-01', t: 8 * 3600000 })
    // Without a zone the clock reading is taken as written, as before.
    expect(inTz('Asia/Seoul', () => parseWhen('2026-03-09T23:50:00'))).toEqual({ d: '2026-03-09', t: (23 * 60 + 50) * 60000 })
    expect(inTz('Asia/Seoul', () => normDate('2026-03-09T23:50:00.000Z'))).toBe('2026-03-10 08:50:00')
  })

  it('imports that app’s export layout with every name matched and every day where it was lifted', () => {
    const csv = [
      'Date,Exercise,Weight(kg),Reps,Duration(s),Distance(m),Rpe,Set type,Grip type',
      '2026-03-09T01:10:00.000Z,머신 체스트 프레스,40,12,-,-,-,일반,노멀',
      '2026-03-09T01:10:00.000Z,머신 체스트 프레스,40,9,-,-,-,일반,노멀',
      '2026-03-09T23:50:00.000Z,풀 업,-,10,-,-,-,일반,노멀',
      '2026-03-09T23:50:00.000Z,데드리프트,90,5,-,-,-,일반,노멀',
      '2026-03-09T23:50:00.000Z,랫 풀 다운,55,10,-,-,-,일반,노멀',
    ].join('\n')
    const p = inTz('Asia/Seoul', () => parseImportFile(csv, { unit: 'kg', customEx: [] }))
    expect(p.error).toBeUndefined()
    expect(p.unmatchedNames).toEqual([])
    expect(p.created).toBe(0)
    expect(p.workouts.map(w => w.d)).toEqual(['2026-03-09', '2026-03-10'])
    expect(p.workouts[1].entries.map(e => e.id)).toEqual(['0652', '0032', '2330'])
    expect(p.workouts[1].entries[0].sets[0]).toMatchObject({ r: 10 })
  })
})
