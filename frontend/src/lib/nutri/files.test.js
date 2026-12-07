import { describe, it, expect } from 'vitest'
import { normDate, convertWorkoutsCsv, digestText, fileKind } from './files.js'
import { parseImportFile } from '../import-apps.js'

describe('normDate', () => {
  it('reads the date forms a Korean export or a spreadsheet writes', () => {
    expect(normDate('2026-11-30')).toBe('2026-11-30')
    expect(normDate('2026.11.30 18:05')).toBe('2026-11-30 18:05:00')
    expect(normDate('2026/1/5')).toBe('2026-01-05')
    expect(normDate('2026년 11월 30일 오후 6:05')).toBe('2026-11-30 18:05:00')
    expect(normDate('2026년 11월 30일 오전 12:10')).toBe('2026-11-30 00:10:00')
    expect(normDate('30/11/2026')).toBe('2026-11-30')
    expect(normDate('운동')).toBe(null)
    expect(normDate('2026-13-01')).toBe(null)
  })
})

describe('convertWorkoutsCsv', () => {
  const csv = [
    '날짜,운동,세트,무게(kg),횟수',
    '2026년 11월 28일,벤치프레스,1,60,8',
    '2026년 11월 28일,벤치프레스,2,60,7',
    '2026년 11월 28일,바벨로우,1,50,10',
    '2026.11.30,벤치프레스,1,62.5,6',
    ',빈 날짜,1,1,1',
  ].join('\n')

  it('turns a Korean sheet into a Strong file that openGym imports', () => {
    const out = convertWorkoutsCsv(csv, { columns: { date: '날짜', exercise: '운동', set: '세트', weight: '무게(kg)', reps: '횟수' }, names: { 벤치프레스: 'barbell bench press' } })
    expect(out.rows).toBe(4)
    expect(out.bad).toBe(1)
    expect(out.mapped).toBe(1)
    const parsed = parseImportFile(out.csv, {})
    expect(parsed.error).toBeUndefined()
    expect(parsed.workouts).toHaveLength(2)
    expect(parsed.from).toBe('2026-11-28')
    expect(parsed.to).toBe('2026-11-30')
    // A Korean name left as it is finds its lift too (lib/nutri/ko-exercises.js).
    expect(parsed.unmatchedNames).toEqual([])
    expect(parsed.workouts[0].entries.map(e => e.id)).toEqual(['0025', '0027'])
  })

  it('numbers the sets itself when the file has no set column, and converts pounds', () => {
    const out = convertWorkoutsCsv('Day,Lift,Lbs,Reps\n2026-11-28,Squat,100,5\n2026-11-28,Squat,100,5', { columns: { date: 'Day', exercise: 'Lift', weight: 'Lbs', reps: 'Reps' }, unit: 'lb' })
    const lines = out.csv.split('\n')
    expect(lines[1].split(',')[4]).toBe('1')
    expect(lines[2].split(',')[4]).toBe('2')
    expect(lines[1].split(',')[5]).toBe('45.36')
  })

  it('names the columns it could not find', () => {
    expect(() => convertWorkoutsCsv(csv, { columns: { date: 'Date', exercise: '운동' } })).toThrow(/Date/)
  })
})

describe('digestText', () => {
  it('sends the head of the file and every value of the few-valued columns', () => {
    const rows = ['날짜,운동,무게,횟수']
    for (let i = 0; i < 300; i++) rows.push(`2026-11-${String(1 + (i % 28)).padStart(2, '0')},${['벤치프레스', '스쿼트', '데드리프트'][i % 3]},${60 + i % 5},${5 + i % 4}`)
    const d = digestText('history.csv', rows.join('\n'))
    expect(d).toContain('301줄')
    expect(d).toContain('열(4개): 날짜 | 운동 | 무게 | 횟수')
    expect(d).toMatch(/운동: 벤치프레스\(100\), 스쿼트\(100\), 데드리프트\(100\)/)
    expect(d.length).toBeLessThan(8000)
  })
})

describe('fileKind', () => {
  it('tells photos, PDFs and text files apart', () => {
    expect(fileKind({ type: 'image/jpeg', name: 'a.jpg' })).toBe('image')
    expect(fileKind({ type: '', name: 'IMG_0412.JPG' })).toBe('image')   // 갤러리에서 형식 정보 없이 온 사진
    expect(fileKind({ type: 'application/pdf', name: 'inbody.pdf' })).toBe('pdf')
    expect(fileKind({ type: '', name: 'history.CSV' })).toBe('text')
    expect(fileKind({ type: 'application/zip', name: 'x.zip' })).toBe(null)
  })
})
