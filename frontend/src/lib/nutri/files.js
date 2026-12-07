// AI 탭에 붙이는 파일: 무슨 파일인지 가리고, Claude에게 보낼 요약을 만들고,
// 다른 앱의 운동 기록 CSV를 openGym 가져오기가 읽는 Strong 형식으로 바꾼다.
import { parseCSV } from '../import-csv.js'

export const MAX_TEXT = 3 * 1024 * 1024      // 텍스트 파일은 3MB까지
export const MAX_PDF = 20 * 1024 * 1024      // PDF는 20MB까지

/** 'image' | 'pdf' | 'text' | null */
export function fileKind(file) {
  const t = String(file && file.type || '').toLowerCase(), n = String(file && file.name || '').toLowerCase()
  // 폰 갤러리에서 고른 사진은 형식 정보 없이 올 때가 있어 이름으로도 본다
  if (t.startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/.test(n)) return 'image'
  if (t === 'application/pdf' || n.endsWith('.pdf')) return 'pdf'
  if (t.startsWith('text/') || /\.(csv|tsv|txt|md|json)$/.test(n) || t === 'application/json' || t === 'application/csv' || t === 'application/vnd.ms-excel') return 'text'
  return null
}

export const readText = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('파일을 읽지 못했어요')); r.readAsText(file) })
export const readBase64 = file => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('파일을 읽지 못했어요')); r.readAsDataURL(file) })

const looksCsv = (name, text) => /\.(csv|tsv)$/i.test(name) || (text.split(/\r?\n/, 3).length > 1 && /[,\t;]/.test(text.split(/\r?\n/, 1)[0]))

/**
 * Claude에게 보낼 파일 요약: 전체가 아니라 앞부분과, 값 종류가 적은 열의 값 전부(운동 이름 같은 것).
 * 그래야 큰 기록 파일도 토큰을 많이 쓰지 않고, import_workouts에 쓸 열 이름·운동 이름 표를 만들 수 있다.
 */
export function digestText(name, text, { headLines = 40, maxDistinct = 120, maxChars = 60000 } = {}) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/)
  const total = lines.filter(l => l.trim()).length
  let out = `파일 ${name} · ${total}줄\n`
  if (looksCsv(name, text)) {
    const rows = parseCSV(text).filter(r => r.some(c => String(c).trim()))
    const head = (rows[0] || []).map(h => String(h).trim())
    out += `열(${head.length}개): ${head.join(' | ')}\n\n[앞 ${Math.min(headLines, rows.length - 1)}줄]\n`
    out += rows.slice(1, headLines + 1).map(r => r.join(' | ')).join('\n') + '\n'
    const cols = head.map((h, i) => ({ h, vals: new Map() }))
    for (const r of rows.slice(1)) cols.forEach((c, i) => { const v = String(r[i] ?? '').trim(); if (v && c.vals.size <= maxDistinct) c.vals.set(v, (c.vals.get(v) || 0) + 1) })
    const few = cols.filter(c => c.vals.size > 0 && c.vals.size <= maxDistinct && !/^-?\d+([.,]\d+)?$/.test([...c.vals.keys()][0] || ''))
    if (few.length) {
      out += `\n[열별 값 종류: ${maxDistinct}개 이하인 열은 전부, 괄호는 줄 수]\n`
      for (const c of few) out += `${c.h}: ${[...c.vals.entries()].map(([v, k]) => `${v}(${k})`).join(', ')}\n`
    }
  } else out += '\n' + lines.slice(0, 400).join('\n')
  return out.length > maxChars ? out.slice(0, maxChars) + '\n…(길어서 여기까지)' : out
}

/** '2026-11-30', '2026.11.30 18:05', '2026/11/30', '2026년 11월 30일 오후 6:05', '30/11/2026' → 'YYYY-MM-DD[ HH:MM:00]' 또는 null */
export function normDate(v) {
  const s = String(v ?? '').trim()
  if (!s) return null
  const p2 = n => String(n).padStart(2, '0')
  // UTC로 적은 시각(…Z, …T…+00:00)은 이 기기의 시계로 읽는다: 그대로 읽으면 UTC 23:40 운동이 한국에서 하루 앞 날짜가 된다.
  // 다른 시간대가 붙은 시각은 기록한 곳의 시계라서 적힌 그대로 읽는다 (openGym 가져오기 parseWhen과 같게)
  const z = s.match(/^(\d{4}-\d{2}-\d{2})([T ])(\d{1,2}):(\d{2})(?::(\d{2})(\.\d+)?)?\s*(Z|[+-]00:?00)$/i)
  if (z && (z[7].toUpperCase() === 'Z' || z[2] === 'T')) {
    const at = new Date(`${z[1]}T${z[3].padStart(2, '0')}:${z[4]}:${z[5] || '00'}${z[6] || ''}Z`)
    if (!isNaN(at)) return `${at.getFullYear()}-${p2(at.getMonth() + 1)}-${p2(at.getDate())} ${p2(at.getHours())}:${p2(at.getMinutes())}:00`
  }
  let y, m, d
  let t = s.match(/^(\d{4})\D{1,3}(\d{1,2})\D{1,3}(\d{1,2})/)
  if (t) [, y, m, d] = t
  else if ((t = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/))) { y = t[3]; const a = +t[1], b = +t[2]; [d, m] = a > 12 ? [a, b] : b > 12 ? [b, a] : [a, b] }
  else return null
  y = +y; m = +m; d = +d
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1990 && y < 2100)) return null
  let out = `${y}-${p2(m)}-${p2(d)}`
  const tm = s.slice(t[0].length).match(/(오전|오후|AM|PM|am|pm)?\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM|am|pm)?/)
  if (tm) {
    let h = +tm[2]; const ap = (tm[1] || tm[4] || '').toLowerCase()
    if ((ap === '오후' || ap === 'pm') && h < 12) h += 12
    if ((ap === '오전' || ap === 'am') && h === 12) h = 0
    if (h < 24 && +tm[3] < 60) out += ` ${p2(h)}:${tm[3]}:00`
  }
  return out
}

const numOf = v => { const n = parseFloat(String(v ?? '').replace(/,/g, '.').replace(/[^\d.-]/g, '')); return isFinite(n) ? n : null }
const cell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
export const STRONG_HEAD = ['Date', 'Workout Name', 'Duration', 'Exercise Name', 'Set Order', 'Weight', 'Reps', 'Distance', 'Seconds', 'Notes', 'Workout Notes', 'RPE']

/**
 * 다른 앱·엑셀의 운동 기록 → Strong 형식 CSV (openGym 가져오기가 읽는 형식).
 * columns: 파일의 열 이름 { date, exercise, weight?, reps?, set?, workout?, seconds?, distance?, rpe?, notes? }
 * names: 파일의 운동 이름 → openGym 운동 목록의 영어 이름. 없는 이름은 그대로(가져오기 화면에서 고를 수 있음).
 */
export function convertWorkoutsCsv(text, { columns = {}, names = {}, unit = 'kg' } = {}) {
  const rows = parseCSV(text).filter(r => r.some(c => String(c).trim()))
  if (rows.length < 2) throw new Error('읽을 줄이 없어요')
  const head = rows[0].map(h => String(h).trim())
  const at = k => {
    const want = String(columns[k] || '').trim().toLowerCase()
    return want ? head.findIndex(h => h.toLowerCase() === want) : -1
  }
  const I = { date: at('date'), ex: at('exercise'), w: at('weight'), r: at('reps'), set: at('set'), wk: at('workout'), sec: at('seconds'), dist: at('distance'), rpe: at('rpe'), note: at('notes') }
  const missing = ['date', 'exercise'].filter(k => I[k === 'exercise' ? 'ex' : k] < 0)
  if (missing.length) throw new Error(`열을 찾지 못했어요: ${missing.map(k => columns[k] || k).join(', ')} (이 파일의 열: ${head.join(', ')})`)
  const lb = unit === 'lb'
  const out = [STRONG_HEAD], counter = new Map(), mapped = new Set()
  let bad = 0
  for (const r of rows.slice(1)) {
    const d = normDate(r[I.date]), raw = String(r[I.ex] ?? '').trim()
    if (!d || !raw) { bad++; continue }
    const ex = String(names[raw] || raw).trim()
    if (names[raw]) mapped.add(raw)
    const day = d.slice(0, 10), key = day + '|' + ex
    const own = I.set >= 0 ? numOf(r[I.set]) : null
    const setNo = own != null && own > 0 ? own : (counter.set(key, (counter.get(key) || 0) + 1), counter.get(key))
    let w = I.w >= 0 ? numOf(r[I.w]) : null
    if (w != null && lb) w = Math.round(w * 0.45359237 * 100) / 100
    const reps = I.r >= 0 ? numOf(r[I.r]) : null, sec = I.sec >= 0 ? numOf(r[I.sec]) : null, dist = I.dist >= 0 ? numOf(r[I.dist]) : null
    const rpe = I.rpe >= 0 ? numOf(r[I.rpe]) : null
    const wk = I.wk >= 0 && String(r[I.wk] ?? '').trim() ? String(r[I.wk]).trim() : '가져온 운동'
    out.push([d, wk, '', ex, setNo, w ?? '', reps ?? '', dist ?? '', sec ?? '', I.note >= 0 ? String(r[I.note] ?? '').trim() : '', '', rpe ?? ''])
  }
  if (out.length < 2) throw new Error('날짜와 운동 이름이 있는 줄이 없어요')
  return { csv: out.map(row => row.map(cell).join(',')).join('\n'), rows: out.length - 1, bad, mapped: mapped.size }
}
