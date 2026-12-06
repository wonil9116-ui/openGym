// 다른 앱의 운동 기록을 AI 탭에서 넣을 때 쓰는 부분.
//
// 예전 가져오기가 이름을 못 맞춘 경우: openGym은 목록에 없는 이름을 '내 운동'(id 'im…')으로 만들고,
// 같은 파일을 다시 넣어도 그 운동을 다시 쓴다(lib/import-csv.js priorCustom). 이름이 이제 목록 운동에
// 맞아도(lib/nutri/ko-exercises.js) 바뀌지 않고, 같은 날짜는 건너뛰므로 시간대 때문에 하루 앞에
// 들어간 날도 그대로 남는다. 그래서 그 운동만으로 된 예전 기록을 빼고, 그 운동을 목록 운동으로
// 합친 뒤(lib/exercise-merge.js, 그 이름은 목록 운동의 다른 이름이 된다) 파일을 다시 읽어 넣는다.
// 모두 한 번의 update 안에서 하고, 되돌리기에 필요한 것을 돌려준다.

import { parseImportFile } from '../import-apps.js'
import { matchExercise, mergeImport, exerciseCandidates } from '../import-csv.js'
import { choiceOpts, nameKey } from '../import-choices.js'
import { EXIDX, canonicalExId } from '../exercises.js'
import { mergeExercise, undoMerge } from '../exercise-merge.js'
import { restoreWorkouts } from '../delete-workouts.js'

// lib/sync-merge.js가 운동 기록을 부르는 열쇠와 같다
const wkey = w => String(w?.id != null ? w.id : `${w?.d}|${w?.start}`)
const isLibrary = id => !!(id && EXIDX[id] && !EXIDX[id].custom)

/** 파일을 지금 상태로 읽는다 (기억된 다른 이름과 picks 포함). 읽지 못하면 null */
export function readFile(S, text, picks = null) {
  try {
    const p = parseImportFile(text, choiceOpts(S, picks && picks.size ? { picks } : {}))
    return p && !p.error ? p : null
  } catch { return null }
}

/**
 * 예전 가져오기가 남긴 것: 이 파일의 이름으로 만들어진 '내 운동' 중 이제 목록 운동에 맞는 것과,
 * 그 운동만으로 된 운동 기록. 없으면 null.
 */
export function earlierImport(S, names) {
  const want = new Set((names || []).map(n => nameKey(typeof n === 'string' ? n : n && n.name)).filter(Boolean))
  const merges = []
  for (const c of Array.isArray(S.customEx) ? S.customEx : []) {
    if (!c || typeof c.id !== 'string' || !c.id.startsWith('im') || !want.has(nameKey(c.n))) continue
    const to = matchExercise(c.n)
    if (isLibrary(to)) merges.push({ from: c.id, to: canonicalExId(to), name: c.n })
  }
  if (!merges.length) return null
  const ids = new Set(merges.map(m => m.from))
  const workouts = (Array.isArray(S.workouts) ? S.workouts : []).filter(w => w && (w.entries || []).length && w.entries.every(e => ids.has(e.id)))
  return { merges, drop: workouts.map(wkey), days: [...new Set(workouts.map(w => w.d))].sort() }
}

/**
 * store의 draft 안에서: 예전 기록을 빼고, 그 운동을 목록 운동으로 합치고, 파일을 다시 읽어 넣는다.
 * 돌려주는 것: { res (mergeImport의 결과), parsed, undo }. 파일을 못 읽으면 아무것도 바꾸지 않고 null.
 */
export function reimport(S, text, plan, { picks = null, now = Date.now() } = {}) {
  const drop = new Set((plan && plan.drop) || [])
  const removed = (S.workouts || []).filter(w => drop.has(wkey(w))).map(w => JSON.parse(JSON.stringify(w)))
  const keep = (S.workouts || []).filter(w => !drop.has(wkey(w)))
  const undos = []
  S.workouts = keep
  for (const m of (plan && plan.merges) || []) {
    // 진행 중인 운동에 있는 것처럼 합칠 수 없는 것은 '내 운동'으로 남긴다
    try { undos.push(mergeExercise(S, m.from, m.to, { now }).undo) } catch { /* blocked */ }
  }
  const parsed = readFile(S, text, picks)
  if (!parsed) {
    for (const u of undos.reverse()) undoMerge(S, u, { now })
    restoreWorkouts(S, removed)
    return null
  }
  const had = new Set((S.workouts || []).map(wkey))
  const hadEx = new Set((S.customEx || []).map(c => c && c.id))
  const res = mergeImport(S, parsed)
  const added = (S.workouts || []).filter(w => !had.has(wkey(w))).map(wkey)
  const newEx = (S.customEx || []).filter(c => c && !hadEx.has(c.id)).map(c => c.id)
  return { res, parsed, undo: { removed, undos, added, newEx } }
}

/** reimport를 되돌린다: 넣은 기록을 빼고, 합친 것을 거꾸로 풀고, 뺐던 예전 기록을 돌려놓는다 */
export function undoReimport(S, undo, { now = Date.now() } = {}) {
  if (!undo) return
  const added = new Set(undo.added || [])
  S.workouts = (S.workouts || []).filter(w => !added.has(wkey(w)))
  const newEx = new Set(undo.newEx || [])
  if (newEx.size) S.customEx = (S.customEx || []).filter(c => !c || !newEx.has(c.id))
  for (const u of [...(undo.undos || [])].reverse()) undoMerge(S, u, { now })
  restoreWorkouts(S, undo.removed || [])
}

/**
 * Claude가 준 이름 짝(파일의 이름 → 목록 운동 id 또는 영어 이름)을 가져오기 picks로.
 * 목록에 없는 것은 버린다(그 이름은 자동 연결이나 '내 운동'으로 간다).
 */
export function picksFrom(names) {
  const picks = new Map()
  for (const [from, to] of Object.entries(names || {})) {
    const v = String(to || '').trim()
    const id = isLibrary(v) ? canonicalExId(v) : v ? matchExercise(v) : null
    if (from && isLibrary(id)) picks.set(nameKey(from), { name: String(from).trim(), id: canonicalExId(id) })
  }
  return picks
}

/**
 * Claude에게 줄 요약: 이름마다 무엇이 되는지, 못 맞춘 이름의 후보, 예전 가져오기가 남긴 것.
 * label(id): 화면에 보이는 운동 이름 (한국어 목록 이름).
 */
export function importReport(S, parsed, label = id => (EXIDX[id] && EXIDX[id].n) || id) {
  const names = (parsed.names || []).map(n => ({
    name: n.name, sets: n.sets,
    becomes: isLibrary(n.id) ? `${label(n.id)} (id ${n.id})` : n.id ? `내 운동 "${(EXIDX[n.id] && EXIDX[n.id].n) || n.name}"` : '새 내 운동',
  }))
  const unmatched = (parsed.unmatchedNames || []).slice(0, 40).map(name => ({
    name,
    candidates: exerciseCandidates(name, 5).candidates.filter(isLibrary).map(id => `${id} ${label(id)} / ${EXIDX[id].n}`),
  }))
  const earlier = earlierImport(S, parsed.names)
  return {
    sessions: (parsed.workouts || []).length, sets: parsed.sets, from: parsed.from, to: parsed.to,
    matched: parsed.matched, new_own_exercises: parsed.created, names: names.slice(0, 80), unmatched,
    ...(earlier ? { earlier_import: { exercises: earlier.merges.length, workouts: earlier.drop.length, note: '예전 가져오기가 이 이름들을 내 운동으로 만들어 두었음: 넣을 때 그 기록을 바른 이름·날짜로 바꿔 넣는다 (사용자 확인 후)' } } : {}),
  }
}
