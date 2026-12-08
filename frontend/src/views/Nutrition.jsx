// 식단 탭: 오늘(영양 라벨·7칸 표·Claude 대화) · 기록 · 몸(체중 추세·인바디·목표) · 식품 · 기준.
// 계산은 lib/nutri/calc.js, 데이터는 lib/nutri/state.js(S.nutri + openGym 운동·체중), Claude는 lib/nutri/claude.js.
// 모양은 openGym 것을 그대로 쓴다: 카드 머리는 홈 카드의 CardHead, 목록은 설정 화면의 Section·Row,
// 입력 칸은 신체 치수 기록 시트, 대화는 AI 코치 화면의 말풍선·입력창.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import Icon from '../components/Icon.jsx'
import LineChart from '../components/LineChart.jsx'
import DateField from '../components/DateField.jsx'
import CardHead from '../components/CardHead.jsx'
import ChatInput from '../components/ChatInput.jsx'
import { Button, Segmented, SearchField, NumberField, Switch, TextField, Section, Row } from '../components/ui.jsx'
import { confirmSheet, importFromApp } from '../sheets.jsx'
import { EXIDX } from '../lib/exercises.js'
import { exerciseNameFor } from '../lib/i18n.js'
import * as FL from '../lib/nutri/files.js'
import * as WI from '../lib/nutri/workout-import.js'
import * as SX from '../lib/nutri/stats-extra.js'
import { MOBILE, shareExport } from '../lib/mobile.js'
import { todayISO } from '../lib/format.js'
import * as C from '../lib/nutri/calc.js'
import * as NS from '../lib/nutri/state.js'
import * as AI from '../lib/nutri/claude.js'
import * as EN from '../lib/nutri/energy.js'
import * as PH from '../lib/nutri/photos.js'
import { LabelCard, ItemsTable, ChatCard, InbodyCard, FoodCheckCard, MdText, Mark, SaltDot, Computed, f0, fx, dateKo, md } from '../components/NutriCards.jsx'
import './Nutrition.css'

const store = () => useStore.getState()
const update = fn => store().update(fn)
const toast = m => useUI.getState().toast(m)
const openSheet = render => useUI.getState().openSheet(render)

// 탭과 날짜는 이 화면을 떠났다 와도 잠깐(6시간) 기억한다
const memo = { tab: 'today', date: null, at: 0 }
const TABS = [{ value: 'today', label: '오늘' }, { value: 'days', label: '기록' }, { value: 'body', label: '몸' }, { value: 'foods', label: '식품' }, { value: 'rules', label: '기준' }]
const CATS = [{ v: 'all', l: '전체' }, { v: 'base', l: '베이스' }, { v: 'menu', l: '메뉴' }, { v: 'soup', l: '블럭국' }, { v: 'snack', l: '간식' }, { v: 'gift', l: '선물' }, { v: 'off', l: '안 씀' }]

function editDay(date, input) {
  try {
    const { day } = NS.applyDayEdit(store().S, input, date)
    update(s => NS.putDay(s, day))
    return true
  } catch (e) { toast(e.message); return false }
}

/* 신체 치수 시트와 같은 입력 칸 */
function NumIn({ label, unit, value, onChange, wide, decimal = true }) {
  return <label className="measure-field" style={wide ? { gridColumn: '1 / -1' } : undefined}>
    <span>{label}</span>
    <span className="measure-input"><NumberField nullable decimal={decimal} value={value ?? null} onChange={onChange} />{unit ? <i>{unit}</i> : null}</span>
  </label>
}
function TextIn({ label, value, onChange, wide, placeholder, type }) {
  return <label className="measure-field" style={wide ? { gridColumn: '1 / -1' } : undefined}>
    <span>{label}</span>
    <TextField className="nt-text" type={type} value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} />
  </label>
}
function SheetEnd({ onSave, saveLabel = '저장', disabled, close }) {
  return <>
    <div style={{ height: 14 }} />
    <Button variant="primary" onClick={onSave} disabled={disabled}>{saveLabel}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>취소</Button>
  </>
}

export default function Nutrition() {
  const S = useStore(s => s.S)
  const [tab, setTab0] = useState(memo.tab)
  const [date, setDate0] = useState(() => memo.date && Date.now() - memo.at < 6 * 3600e3 ? memo.date : todayISO())
  const setTab = v => { memo.tab = v; setTab0(v) }
  const setDate = d => { memo.date = d; memo.at = Date.now(); setDate0(d) }
  if (!NS.hasNutri(S)) return <Setup />
  return <div className="narrow nt">
    <div className="hdr"><div><h1>식단</h1><div className="sub">식단 · 인바디 · Claude</div></div></div>
    <Segmented className="nt-tabs" value={tab} onChange={setTab} options={TABS} />
    {tab === 'today' && <Today S={S} date={date} setDate={setDate} />}
    {tab === 'days' && <Days S={S} go={d => { setDate(d); setTab('today') }} />}
    {tab === 'body' && <Body S={S} />}
    {tab === 'foods' && <Foods S={S} />}
    {tab === 'rules' && <Rules S={S} />}
  </div>
}

/* ================= 처음 ================= */

function Setup() {
  const pick = useImport()
  return <div className="narrow nt">
    <div className="hdr"><div><h1>식단</h1><div className="sub">처음 한 번만 준비해요</div></div></div>
    <div className="card">
      <CardHead icon="download" tint="var(--green)" eyebrow="처음 한 번" title="기록 파일 가져오기" sub="Claude 채팅에서 받은 .json 파일" />
      <p className="small" style={{ margin: '12px 0 6px' }}>가져오면 식품 목록, 판정 기준, 인바디, 체중, 지난 식단이 한 번에 들어와요.</p>
      <p className="small muted" style={{ margin: '0 0 14px' }}>이 폰 안의 openGym 기록에만 저장돼요. 체중은 openGym 체중 기록에도 같이 들어가요.</p>
      {pick.input}
      <Button variant="primary" icon="download" onClick={pick.open}>파일 고르기</Button>
    </div>
  </div>
}

/** 기록 파일 고르기: { input: 숨은 input, open() } */
function useImport() {
  const ref = useRef(null)
  const onChange = async e => {
    const f = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!f) return
    try {
      const data = JSON.parse(await f.text())
      let n = null
      update(s => { n = NS.importNutri(s, data) })
      toast(`가져왔어요: 식품 ${n.foods} · 식단 ${n.days}일 · 인바디 ${n.inbody} · 체중 ${n.weights}`)
    } catch (err) { toast('가져오지 못했어요: ' + (err && err.message || err)) }
  }
  return { input: <input ref={ref} type="file" accept="application/json,.json" hidden onChange={onChange} />, open: () => ref.current && ref.current.click() }
}

/* ================= 오늘 ================= */

function Today({ S, date, setDate }) {
  const today = todayISO()
  const s = NS.summarizeDay(S, date, today)
  const D = NS.derivedOf(S), St = NS.nutriOf(S).settings
  const ws = NS.dayWorkouts(S, date)
  const saved = NS.nutriOf(S).days[date]
  const chosen = saved && (saved.type === 'workout' || saved.type === 'rest') ? saved.type : 'auto'
  return <>
    <div className="nt-date">
      <button className="iconbtn" onClick={() => setDate(C.addDays(date, -1))} aria-label="전날"><Icon name="chevronLeft" /></button>
      <div className="mid"><b>{dateKo(date)}</b>
        <div className="sub">{date === today ? '오늘' : <button onClick={() => setDate(today)}>오늘로 돌아가기</button>}</div></div>
      <button className="iconbtn" onClick={() => setDate(C.addDays(date, 1))} aria-label="다음날"><Icon name="chevronRight" /></button>
    </div>
    <Segmented className="nt-type" value={chosen} onChange={v => editDay(date, { day_type: v })}
      options={[{ value: 'auto', label: '자동' }, { value: 'workout', label: '운동일' }, { value: 'rest', label: '쉬는 날' }]} />
    <div className="nt-type-hint">{chosen === 'auto'
      ? `${NS.TYPE_KO[s.type]}로 계산 · ${NS.HOW_KO[s.info.how].replace('자동 · ', '')}${s.info.routines && s.info.routines.length ? ' (' + s.info.routines.join(', ') + ')' : ''}`
      : `${NS.TYPE_KO[s.type]}로 직접 정함`}</div>
    <LabelCard s={s} D={D} St={St} date={date} workouts={ws} />
    <div className="card">
      <CardHead icon="list" tint="var(--teal)" eyebrow="먹은 것" title={`${s.items.length}개 · ${f0(s.tot.k)}kcal`} sub="줄을 누르면 양·끼니를 고치거나 뺄 수 있어요" />
      <div style={{ height: 6 }} />
      <ItemsTable items={s.items} s={s} onTap={it => openSheet(close => <ItemSheet it={it} date={date} close={close} />)} />
      <AddFood S={S} date={date} />
    </div>
    {date <= today && <div className="sect-b" style={{ marginTop: 4 }}>
      <Row icon="note" iconTint="var(--grey)" title="일부만 기록한 날" subtitle="켜 두면 이날은 유지선 보정과 평균에서 빠져요">
        <Switch checked={!!(saved && saved.partial)} onChange={v => editDay(date, { partial: v })} aria-label="일부만 기록한 날" />
      </Row>
    </div>}
    <AiLink date={date} />
  </>
}

/** 오늘 탭 아래: AI 탭으로 가는 줄과 그날 마지막 대화 한 줄 */
function AiLink({ date }) {
  const nav = useNavigate()
  const S = useStore(st => st.S)
  const last = AI.chatOf(S, date).filter(m => m.r === 'a').slice(-1)[0]
  return <div className="sect-b" style={{ marginTop: 4 }}>
    <Row icon="sparkles" iconTint="var(--acc)" title="AI에게 말로 기록하기" subtitle={last ? String(last.t).split('\n')[0].slice(0, 60) : '먹은 것, 라벨·인바디 사진, 질문'} accessory="chevron"
      onClick={() => { memo.date = date; memo.at = Date.now(); nav('/ai') }} />
  </div>
}

const guessMeal = date => {
  if (date !== todayISO()) return '점심'
  const h = new Date().getHours()
  return h < 10 ? '아침' : h < 15 ? '점심' : h < 21 ? '저녁' : '야식'
}

function MealChips({ value, onChange }) {
  return <div className="chips fit nt-meals">{NS.MEALS.map(m => <button key={m} type="button" className={'chip' + (m === value ? ' on' : '')} onClick={() => onChange(m)}>{m}</button>)}</div>
}

/** 그 양으로 계산되는 영양값: 입력이 아니라 자동 계산이라 읽기 전용으로만 보여 준다 */
function itemRows(it) {
  const v = (k, d, u) => it[k] == null ? '?' : (d === 0 ? f0(it[k]) : fx(it[k])) + u
  return [['단백질', v('p', 1, 'g')], ['칼로리', v('k', 0, 'kcal')], ['탄수', v('c', 1, 'g')], ['지방', v('f', 1, 'g')], ['나트륨', v('na', 0, 'mg')], ['식비', it.gift ? '선물' : it.cost == null ? '?' : f0(it.cost) + '원']]
}
function scaledItem(it, qty) {
  const m = (qty || 0) / (it.qty || 1), o = { ...it }
  for (const k of ['p', 'c', 'f']) if (it[k] != null) o[k] = C.r1(it[k] * m)
  for (const k of ['k', 'na', 'cost']) if (it[k] != null) o[k] = Math.round(it[k] * m)
  return o
}

function ItemSheet({ it, date, close }) {
  const [qty, setQty] = useState(it.qty)
  const [meal, setMeal] = useState(it.meal)
  return <>
    <h3>{it.name}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{dateKo(date)} · 양과 끼니만 고쳐요. 영양값은 양에 따라 자동으로 바뀌어요.</div>
    <div className="measure-form"><NumIn wide label="양" unit={it.unit || '개'} value={qty} onChange={setQty} /></div>
    <MealChips value={meal} onChange={setMeal} />
    <Computed title="이 양의 영양값" rows={itemRows(scaledItem(it, qty))} />
    <div style={{ height: 14 }} />
    <Button variant="primary" disabled={!(qty > 0)} onClick={() => { if (editDay(date, { change: [{ item_id: it.id, qty, meal }] })) close() }}>저장</Button>
    <div style={{ height: 8 }} />
    <Button variant="danger" onClick={() => { if (editDay(date, { remove: [it.id] })) close() }}>이 줄 빼기</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>취소</Button>
  </>
}

function searchFoods(N, q) {
  const s = q.trim().toLowerCase(); if (!s) return []
  const fm = C.foodMap(N.foods), out = []
  for (const a of (N.settings && N.settings.aliases) || []) {
    const f = fm[a.food]
    if (f && !f.off && a.w.toLowerCase().includes(s)) out.push({ key: 'a' + a.w, food: f, qty: a.qty, label: a.w, sub: `${f.short || f.name} ${a.qty ?? f.dq ?? f.per}${f.unit}` })
  }
  for (const f of N.foods) {
    if (f.off || !(f.name + ' ' + (f.short || '')).toLowerCase().includes(s)) continue
    const q0 = f.dq ?? f.per
    out.push({ key: 'f' + f.id, food: f, qty: null, label: f.short || f.name, sub: `${q0}${f.unit} · 단백질 ${f.p == null ? '?' : fx(f.p * q0 / f.per)}g` })
  }
  return out.slice(0, 10)
}

function AddFood({ S, date }) {
  const [q, setQ] = useState('')
  const N = NS.nutriOf(S)
  const hits = useMemo(() => searchFoods(N, q), [N, q])
  return <div style={{ marginTop: 12 }}>
    <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} placeholder="음식 추가: 이름이나 별칭" aria-label="음식 찾기" />
    {q.trim() && <div className="sect-b nt-hits">
      {hits.map(h => <Row key={h.key} title={h.label} subtitle={h.sub} accessory="chevron" onClick={() => { setQ(''); openSheet(close => <AddSheet hit={h} date={date} close={close} />) }} />)}
      {!hits.length && <div className="chat-empty">목록에 없어요. 아래 대화창에 말하면 Claude가 값을 묻거나 찾아서 넣어요.</div>}
    </div>}
  </div>
}

function AddSheet({ hit, date, close }) {
  const f = hit.food
  const [qty, setQty] = useState(hit.qty ?? f.dq ?? f.per)
  const [meal, setMeal] = useState(guessMeal(date))
  const it = C.makeItem(f, qty || 0, meal, 'x')
  return <>
    <h3>{f.short || f.name}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{dateKo(date)} · 먹은 양과 끼니를 골라 주세요.{f.per !== 1 ? ` 영양값은 ${f.per}${f.unit} 기준으로 계산해요.` : ''}</div>
    <div className="measure-form"><NumIn wide label="양" unit={f.unit} value={qty} onChange={setQty} /></div>
    <MealChips value={meal} onChange={setMeal} />
    <Computed title="이 양의 영양값" rows={itemRows(it)} />
    <div style={{ height: 14 }} />
    <Button variant="primary" disabled={!(qty > 0)} onClick={() => { if (editDay(date, { add: [{ food_id: f.id, qty, meal }] })) close() }}>추가</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>취소</Button>
  </>
}

/* ================= AI 탭 (AI 코치 화면과 같은 말풍선·입력창, 탭 줄은 그대로) ================= */

const timeKo = ts => ts ? new Date(ts).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) : ''
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return u } }
const QUICK = [['sparkles', '오늘 정리', '오늘 기록 정리해 줘'], ['chartLine', '최근 7일', '최근 7일 판정 어때?'], ['scale', '체중 추세', '체중 추세 점검해 줘'], ['gauge', '인바디 점검', '최근 인바디 점검해 줘']]

/** 아래 탭 줄 바로 위에 입력창을 두려고 탭 줄이 차지한 높이를 잰다 (넓은 화면에서는 떠 있는 탭 줄). */
function useTabbarRoom(ref) {
  useLayoutEffect(() => {
    const fit = () => {
      const bar = document.getElementById('tabbar'), el = ref.current
      if (!el) return
      const room = bar ? Math.max(0, Math.round(window.innerHeight - bar.getBoundingClientRect().top)) : 0
      el.style.setProperty('--nt-tb', room + 'px')
    }
    fit()
    window.addEventListener('resize', fit)
    const t = setTimeout(fit, 300)
    return () => { window.removeEventListener('resize', fit); clearTimeout(t) }
  }, [ref])
}

const exLabel = id => (EXIDX[id] ? exerciseNameFor(EXIDX[id]) : id)
const csvFile = (text, name) => new File([text], String(name || '운동 기록').replace(/\.[^.]+$/, '') + '.csv', { type: 'text/csv' })

/**
 * 운동 기록 파일 넣기. 예전 가져오기가 이름을 못 맞춰 '내 운동'으로 넣은 기록이 있으면 바꿔 넣을지 묻고
 * (lib/nutri/workout-import.js), 아니면 openGym 가져오기 화면을 연다. 어느 쪽인지 돌려준다.
 */
function openWorkoutImport(text, name, picks = null, onDone = null) {
  const S0 = store().S
  const parsed = WI.readFile(S0, text, picks)
  const plan = parsed && WI.earlierImport(S0, parsed.names)
  if (!plan) { importFromApp(csvFile(text, name), null, picks && picks.size ? picks : null); return 'sheet' }
  confirmSheet({
    title: '예전에 넣은 운동 기록을 바꿔 넣을까요?',
    message: `전에 이 기록을 가져올 때 운동 이름 ${plan.merges.length}개가 목록과 연결되지 않아 '내 운동'으로 들어갔어요. 그 운동으로 된 기록 ${plan.drop.length}회를 빼고, 그 운동은 목록 운동으로 합친 뒤 파일을 바른 이름과 날짜로 다시 넣어요. openGym에서 직접 기록한 운동은 그대로예요.`,
    confirmText: '바꿔 넣기',
    onConfirm: () => {
      let out = null
      update(st => { out = WI.reimport(st, text, plan, { picks }) })
      if (!out) { toast('파일을 다시 읽지 못해서 아무것도 바꾸지 않았어요'); return }
      useUI.getState().toast(`운동 ${out.res.added}회를 바른 이름과 날짜로 다시 넣었어요`, {
        action: '되돌리기', ms: 15000, onAction: () => { update(st => WI.undoReimport(st, out.undo)); toast('되돌렸어요') },
      })
      onDone && onDone(out)
    },
  })
  return 'confirm'
}

/** Claude의 import_workouts: 앱이 읽는 파일은 그대로, 못 읽는 형식은 columns로 바꿔 읽고, Claude가 맞춘 이름은 picks로 얹는다 */
function importWorkoutsFrom(fileText, name, x) {
  const S0 = store().S
  const picks = WI.picksFrom(x.names)
  let text = fileText, conv = null
  let parsed = x.columns ? null : WI.readFile(S0, fileText, picks)
  if (!parsed || !(parsed.workouts || []).length) {
    if (!x.columns) return { ok: false, error: '앱이 이 파일을 바로 읽지 못해요. 파일의 열 이름(columns: date, exercise는 꼭)을 주세요' }
    conv = FL.convertWorkoutsCsv(fileText, { columns: x.columns, names: {}, unit: x.unit === 'lb' ? 'lb' : 'kg' })
    text = conv.csv
    parsed = WI.readFile(S0, text, picks)
    if (!parsed || !(parsed.workouts || []).length) return { ok: false, error: '바꾼 파일에서 운동 기록을 읽지 못했어요', rows: conv.rows, skipped_rows: conv.bad }
  }
  const res = { ok: true, ...(conv ? { rows: conv.rows, skipped_rows: conv.bad } : {}), picks_used: picks.size, ...WI.importReport(S0, parsed, exLabel) }
  if (!x.dry_run) {
    const how = openWorkoutImport(text, name, picks)
    res.opened = how === 'confirm'
      ? '예전 기록 바꿔 넣기 확인 창을 열었음: 사용자가 바꿔 넣기를 눌러야 들어감'
      : '가져오기 화면을 열었음: 사용자가 확인하고 가져오기를 눌러야 들어감'
  }
  return res
}

export function DietAI() {
  const S = useStore(s => s.S)
  const nav = useNavigate()
  const [date, setDate0] = useState(() => memo.date && Date.now() - memo.at < 6 * 3600e3 ? memo.date : todayISO())
  const setDate = d => { memo.date = d; memo.at = Date.now(); setDate0(d) }
  if (!NS.hasNutri(S)) return <div className="narrow nt">
    <div className="hdr"><div><h1>AI</h1><div className="sub">식단 기록 도우미</div></div></div>
    <div className="card"><CardHead icon="sparkles" tint="var(--acc)" eyebrow="처음 한 번" title="식단 탭에서 기록 파일을 먼저 가져와 주세요" sub="식품 목록과 판정 기준이 있어야 Claude가 기록할 수 있어요" action={<Button size="sm" onClick={() => nav('/diet')}>식단 탭</Button>} /></div>
  </div>
  return <Chat S={S} date={date} setDate={setDate} />
}

/**
 * 붙인 파일을 읽어 무엇인지 가린다: 사진, PDF, openGym이 바로 읽는 운동 기록, 식단 기록 파일, 그 밖의 글 파일.
 * photo: 사진 고르기에서 온 파일 (형식 정보가 비어 있어도 사진으로)
 */
async function readAttachment(file, { photo = false } = {}) {
  const kind = FL.fileKind(file) || (photo ? 'image' : null)
  // 사진·PDF는 고르자마자 읽어 둔다: 안드로이드에서는 고른 파일을 나중에(보낼 때) 다시 읽으면 실패할 때가 있다
  if (kind === 'image') {
    const copies = await PH.readPicked(file)
    const n = copies.full.length
    return { kind: 'image', copies, name: '사진', url: copies.thumb,
      info: [file.name, file.size ? `${fx(file.size / 1048576)}MB` : '', n > 1 ? `긴 사진이라 ${n}조각으로 보내요` : ''].filter(Boolean).join(' · ') }
  }
  if (kind === 'pdf') {
    if (file.size > FL.MAX_PDF) throw new Error('PDF가 너무 커요 (20MB까지)')
    return { kind: 'pdf', name: file.name, data: await FL.readBase64(file), info: `PDF · ${fx(file.size / 1048576)}MB` }
  }
  if (kind !== 'text') throw new Error('사진, PDF, CSV·텍스트 파일만 붙일 수 있어요')
  if (file.size > FL.MAX_TEXT) throw new Error('파일이 너무 커요 (3MB까지)')
  const text = await FL.readText(file)
  if (/^\s*\{/.test(text)) { try { const o = JSON.parse(text); if (o && o.kind === NS.EXPORT_KIND) return { kind: 'nutri', file, name: file.name, text, data: o, info: `식단 기록 파일 · 식단 ${(o.days || []).length}일 · 인바디 ${(o.inbody || []).length}회` } } catch { /* 그냥 글 파일 */ } }
  const parsed = WI.readFile(store().S, text)
  if (parsed && ((parsed.workouts && parsed.workouts.length) || (parsed.bodyweight && parsed.bodyweight.length))) {
    const n = parsed.kind === 'bodyweight' ? `체중 ${parsed.bodyweight.length}개` : `운동 ${parsed.workouts.length}회`
    const lines = text.split(/\r?\n/).filter(l => l.trim()).length
    return { kind: 'gym', file, name: file.name, text, lines, names: (parsed.names || []).length, unmatched: parsed.unmatchedNames || [],
      info: `${parsed.source || '운동 기록'} · ${n}${parsed.from ? ` · ${md(parsed.from)}~${md(parsed.to)}` : ''}` }
  }
  const lines = text.split(/\r?\n/).filter(l => l.trim()).length
  return { kind: 'text', file, name: file.name, text, lines, digest: FL.digestText(file.name, text), info: `${lines.toLocaleString('ko-KR')}줄 · Claude가 읽어요` }
}

/** 보낸 사진: 이 폰에 남은 작은 사본을 말풍선에. 누르면 크게. 다른 기기나 지워진 사진은 '사진'이라고만. */
function ChatPhoto({ id }) {
  const [rec, setRec] = useState(() => (typeof id === 'string' ? PH.peekPhoto(id) : null))
  useEffect(() => {
    let on = true
    if (typeof id === 'string' && !rec) PH.getPhoto(id).then(r => { if (on) setRec(r || false) })
    return () => { on = false }
  }, [id])
  // id가 true인 것은 사진을 저장하기 전(diet-8 앞) 메시지
  if (typeof id !== 'string') return <span className="nt-ph-miss"><Icon name="camera" /> 사진</span>
  if (rec === false) return <span className="nt-ph-miss"><Icon name="camera" /> 사진 (이 폰에 없음)</span>
  if (!rec) return <span className="nt-ph nt-ph-wait" aria-label="사진 불러오는 중" />
  return <button type="button" className="nt-ph" aria-label="보낸 사진 크게 보기" onClick={() => openSheet(close => <PhotoSheet rec={rec} close={close} />)}><img src={rec.thumb} alt="보낸 사진" /></button>
}
function PhotoSheet({ rec, close }) {
  const full = PH.fullOf(rec)
  const src = rec.view || (full.length === 1 ? `data:${full[0].media_type};base64,${full[0].data}` : rec.thumb)
  return <>
    <h3>보낸 사진</h3>
    <img className="nt-ph-big" src={src} alt="보낸 사진" />
    {full.length > 1 && <div className="muted small" style={{ marginTop: 8 }}>긴 사진이라 Claude에게는 위에서부터 {full.length}조각으로 나눠 보냈어요.</div>}
    {src === rec.thumb && <div className="muted small" style={{ marginTop: 8 }}>하루가 지난 사진은 작은 사본만 남아요.</div>}
    <div style={{ height: 14 }} />
    <Button variant="ghost" className="dim" onClick={close}>닫기</Button>
  </>
}

function Chat({ S, date, setDate }) {
  const msgs = AI.chatOf(S, date)
  const today = todayISO()
  const [text, setText] = useState('')
  const [att, setAtt] = useState(null)
  const [busy, setBusy] = useState(false)
  const [work, setWork] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [key, setKey] = useState(undefined)
  const ctl = useRef(null), photo = useRef(null), docs = useRef(null), endRef = useRef(null), comp = useRef(null)
  useTabbarRoom(comp)
  useEffect(() => { let on = true; AI.loadKey().then(k => { if (on) setKey(k) }); return () => { on = false } }, [])
  useEffect(() => () => { if (att && att.url) URL.revokeObjectURL(att.url) }, [att])
  const pick = async e => {
    const f = e.target.files && e.target.files[0]; e.target.value = ''
    if (!f) return
    try { setAtt(await readAttachment(f, { photo: e.target === photo.current })) } catch (err) { toast(err.message) }
  }
  // 대화에서 빠진 사진은 이 폰에서도 지우고, 하루 지난 사진은 작은 사본만 남긴다 (한 번만)
  useEffect(() => { PH.prunePhotos(AI.chatPhotoIds(store().S), today) }, [])
  const attachMenu = () => openSheet(close => <>
    <h3>붙이기</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>운동 기록 CSV는 openGym 가져오기로 바로 들어가요. 다른 형식이면 Claude가 열을 맞춰 바꿔 줘요.</div>
    <div className="sect-b">
      <Row icon="camera" iconTint="var(--blue)" title="사진" subtitle="라벨, 인바디 결과지, 음식" accessory="chevron" onClick={() => { close(); photo.current && photo.current.click() }} />
      <Row icon="folder" iconTint="var(--teal)" title="파일" subtitle="운동 기록 CSV, 인바디 PDF, 식단 기록 파일, 텍스트" accessory="chevron" onClick={() => { close(); docs.current && docs.current.click() }} />
    </div>
    <div style={{ height: 14 }} />
    <Button variant="ghost" className="dim" onClick={close}>취소</Button>
  </>)

  const post = (add) => { const after = AI.chatOf(store().S, date); update(st => AI.putChat(st, date, [...after, ...add])) }
  const send = async (preset) => {
    if (busy) return
    const t = (typeof preset === 'string' ? preset : text).trim()
    const a = typeof preset === 'string' ? null : att
    if (!t && !a) return
    if (a && a.kind === 'image' && !key) { toast(AI.ERR_KO.no_key); return }
    // 고를 때 만든 사진 사본을 이 폰에 저장한다: 말풍선에 사진이 보이고, 이어서 묻는 말에도 다시 보낼 수 있게
    let shot = null
    if (a && a.kind === 'image') {
      try { shot = await PH.storePhoto(a.copies, date) } catch (e) { toast((e && e.message) || '사진을 열지 못했어요'); return }
    }
    const userMsg = { r: 'u', t, ts: Date.now(), ...(shot ? { img: shot.id } : a ? { file: { name: a.name, info: a.info } } : {}) }
    // openGym이 바로 읽는 운동 기록이나 식단 기록 파일은 Claude 없이 처리 (API 사용 없음)
    if (a && (a.kind === 'gym' || a.kind === 'nutri') && !t) {
      post([userMsg])
      setAtt(null); setText('')
      if (a.kind === 'gym') {
        const how = openWorkoutImport(a.text, a.name, null, out => post([{ r: 'a', ts: Date.now(), cards: [],
          t: `바꿔 넣었어요: 운동 ${out.res.added}회. 이름이 맞지 않던 운동 ${(out.undo.undos || []).length}개는 목록 운동으로 합쳤고, 그 이름은 목록 운동의 다른 이름으로 남아요.` }]))
        const names = a.names ? (a.unmatched.length
          ? `운동 이름 ${a.names}개 중 ${a.names - a.unmatched.length}개는 목록 운동에 연결됐어요. 나머지 ${a.unmatched.length}개(${a.unmatched.slice(0, 4).join(', ')}${a.unmatched.length > 4 ? ' 등' : ''})는 '확인하고 고르기'에서 목록 운동을 고를 수 있어요. 그대로 두면 내 운동으로 들어가요.`
          : `운동 이름 ${a.names}개가 모두 목록 운동에 연결됐어요.`) : ''
        post([{ r: 'a', ts: Date.now(), cards: [], t: how === 'confirm'
          ? `**${a.info}** 파일이에요. 전에 이 기록을 넣을 때 이름이 맞지 않아 '내 운동'으로 들어간 것이 있어요. 바른 이름과 날짜로 바꿔 넣을지 확인 창에서 골라 주세요.`
          : `**${a.info}** 파일이에요. openGym 가져오기 화면을 열었어요.${names ? '\n- ' + names : ''}\n- '가져오기'를 눌러야 운동 기록에 들어가요.` }])
      } else {
        confirmSheet({ title: '식단 기록 파일을 가져올까요?', message: `${a.info}. 같은 날짜는 파일 쪽으로 바뀌어요.`, confirmText: '가져오기', onConfirm: () => {
          let n = null; update(st => { n = NS.importNutri(st, a.data) })
          post([{ r: 'a', t: `가져왔어요: 식품 ${n.foods} · 식단 ${n.days}일 · 인바디 ${n.inbody} · 체중 ${n.weights}`, ts: Date.now(), cards: [] }])
        } })
      }
      return
    }
    if (!key) { toast(AI.ERR_KO.no_key); return }
    const prior = AI.chatOf(store().S, date)
    // 앞서 보낸 사진(최근 2장)은 다시 붙여 보낸다: "이거 몇 kcal야?"처럼 이어서 물어도 Claude가 사진을 본다
    const shots = new Map()
    for (const id of AI.photoIdsFor(prior, 2)) { const full = PH.fullOf(await PH.getPhoto(id)); if (full.length) shots.set(id, full) }
    const history = AI.historyFor(prior, shots)
    update(st => AI.putChat(st, date, [...prior, userMsg]))
    if (typeof preset !== 'string') setText('')
    setAtt(null); setExpanded(false); setBusy(true); setWork('')
    ctl.current = new AbortController()
    const add = []
    try {
      const image = shot ? shot.full : null
      const attachment = a && a.kind === 'pdf' ? { kind: 'pdf', name: a.name, data: a.data }
        : a && (a.kind === 'text' || a.kind === 'gym' || a.kind === 'nutri') ? { kind: 'text', name: a.name, lines: a.lines, digest: a.digest || FL.digestText(a.name, a.text != null ? a.text : await FL.readText(a.file)) } : null
      const fileText = a && a.kind !== 'image' && a.kind !== 'pdf' ? (a.text || await FL.readText(a.file)) : null
      const importWorkouts = fileText ? x => importWorkoutsFrom(fileText, a.name, x) : null
      const out = await AI.ask({ key: key.key, get: () => store().S, update, date, text: t, image, attachment, importWorkouts, history, signal: ctl.current.signal, status: x => setWork(String(x).slice(-140)) })
      add.push({ r: 'a', t: (out.text || '기록했어요.') + (out.truncated ? '\n\n(답이 길어서 중간에 끊겼어요)' : ''), ts: Date.now(), cards: out.cards, ...(out.sources && out.sources.length ? { src: out.sources.slice(0, 5) } : {}) })
    } catch (e) {
      const code = e && e.code
      if (e && ((e.cards && e.cards.length) || e.partial)) add.push({ r: 'a', t: ((e.partial || '') + (code === 'cancelled' ? '\n(멈췄어요)' : '')) || '기록은 반영됐어요.', ts: Date.now(), cards: e.cards || [] })
      if (code !== 'cancelled') add.push({ r: 'e', t: AI.ERR_KO[code] ? AI.ERR_KO[code] + ((code === 'bad_request' || code === 'network') && e.message && e.message !== code ? ` (${code === 'network' ? '자세히: ' : ''}${String(e.message).slice(0, 160)})` : '') : (e && e.message && !e.code ? e.message : '답을 받지 못했어요. 다시 보내 주세요.'), ts: Date.now() })
    } finally {
      post(add)
      setBusy(false); ctl.current = null
    }
  }

  useEffect(() => { if (endRef.current) endRef.current.scrollIntoView({ block: 'end', behavior: msgs.length > 1 ? 'smooth' : 'auto' }) }, [msgs.length, busy, date])
  const full = { maxWidth: '100%', width: '100%' }
  const s = NS.summarizeDay(S, date, today)

  return <div className="narrow chat nt nt-ai">
    <div className="chat-hdr">
      <div className="chat-av"><Icon name="sparkles" /></div>
      <div className="grow">
        <h1>Claude</h1>
        <div className={'chat-st' + (busy ? ' live' : '')}>{busy ? '생각하는 중…' : `${date === today ? '오늘' : md(date)} · ${f0(s.tot.k)}kcal · 단백질 ${fx(s.tot.p)}g`}</div>
      </div>
      <button className="iconbtn" onClick={() => setDate(C.addDays(date, -1))} aria-label="전날 대화"><Icon name="chevronLeft" /></button>
      <button className="iconbtn" onClick={() => setDate(date === today ? today : C.addDays(date, 1))} disabled={date >= today} aria-label="다음날 대화"><Icon name="chevronRight" /></button>
    </div>
    <div className="msgs">
      {key === null && <div className="msg coach"><div className="bub">Claude API 키를 넣으면 여기서 말로 기록할 수 있어요. <b>식단 → 기준</b> 탭의 Claude에서 넣어 주세요.</div></div>}
      {key && !msgs.length && !busy && <div className="msg coach"><div className="bub">{date === today ? '오늘' : dateKo(date)} 기록을 말로 해 주세요.{'\n'}· 점심 현미밥 참치캔 먹었어{'\n'}· 저녁에 계란 하나 뺄게{'\n'}· 오늘 쉬는 날이야{'\n'}· + 버튼: 라벨·인바디 사진, 운동 기록 CSV, 인바디 PDF</div></div>}
      {msgs.map((m, i) => m.r === 'u'
        ? <div key={i} className="msg user"><div className={'bub' + (m.img ? ' nt-phb' : '')}>{m.img ? <ChatPhoto id={m.img} /> : null}{m.img && m.t ? <span className="nt-pht">{m.t}</span> : m.t}{m.file ? <>{m.t ? '\n' : ''}<Icon name="folder" /> {m.file.name}{m.file.info ? <small className="nt-fi">{m.file.info}</small> : null}</> : null}</div><div className="msg-t">{timeKo(m.ts)}</div></div>
        : m.r === 'e'
          ? <div key={i} className="msg coach"><div className="bub err">{m.t}</div><div className="msg-t">{timeKo(m.ts)}</div></div>
          : <div key={i} className="msg coach" style={m.cards && m.cards.length ? full : undefined}>
            <div className="bub nt-md"><MdText text={m.t} /></div>
            {(m.cards || []).map((c, j) => <ChatCard key={j} c={c} />)}
            {m.src && <div className="msg-t">출처: {m.src.map((x, j) => <span key={j}>{j ? ' · ' : ''}<a href={x.url} target="_blank" rel="noopener noreferrer">{x.title || hostOf(x.url)}</a></span>)}</div>}
            <div className="msg-t">{timeKo(m.ts)}</div>
          </div>)}
      {busy && <div className="msg coach">
        <div className="bub typing" aria-label="Claude가 생각하는 중"><i /><i /><i /></div>
        {work && <div className="typing-eta">{work}</div>}
      </div>}
      <div ref={endRef} />
    </div>
    <div className="composer nt-fixed" ref={comp}>
      {key && !busy && <div className="chips-row">
        {QUICK.map(([ic, label, q]) => <button key={label} className="qchip" onClick={() => send(q)}><Icon name={ic} />{label}</button>)}
      </div>}
      {busy && <div className="chips-row"><button className="qchip" onClick={() => ctl.current && ctl.current.abort()}><Icon name="stop" />멈추기</button></div>}
      {att && <div className="nt-pv">
        {att.kind === 'image' ? <img src={att.url} alt="" /> : <span className="nt-pv-i"><Icon name={att.kind === 'pdf' ? 'note' : att.kind === 'gym' ? 'dumbbell' : att.kind === 'nutri' ? 'apple' : 'list'} /></span>}
        <span className="nt-pv-t"><b>{att.name}</b>{att.info ? <small>{att.info}</small> : null}</span>
        <button className="iconbtn" onClick={() => setAtt(null)} aria-label="붙인 것 빼기"><Icon name="xmark" /></button></div>}
      <div className={'composer-in' + (expanded ? ' tall' : '')}>
        <input ref={photo} type="file" accept="image/*" hidden onChange={pick} />
        <input ref={docs} type="file" accept=".csv,.tsv,.txt,.md,.json,.pdf,text/csv,text/plain,application/json,application/pdf" hidden onChange={pick} />
        <button className="send nt-cam" onClick={attachMenu} disabled={busy} aria-label="사진이나 파일 붙이기"><Icon name="plus" /></button>
        <ChatInput value={text} onChange={setText} onSend={() => send()} placeholder={att ? '보낼 말 (없어도 돼요)' : key ? `${date === today ? '오늘' : md(date)} 기록, 인바디, 질문…` : '키를 넣으면 대화할 수 있어요'}
          disabled={(!key && !att) || busy} maxLength={2000} expanded={expanded} setExpanded={setExpanded} />
        <button className="send" onClick={() => send()} disabled={busy || (!text.trim() && !att) || (!key && !(att && (att.kind === 'gym' || att.kind === 'nutri')))} aria-label="보내기"><Icon name="arrowUp" /></button>
      </div>
    </div>
  </div>
}

/* ================= 기록 ================= */

function Days({ S, go }) {
  const N = NS.nutriOf(S), today = todayISO()
  const sums = Object.keys(N.days).sort().reverse().map(d => NS.summarizeDay(S, d, today))
  const week7 = sums.filter(s => C.dIndex(today) - C.dIndex(s.date) < 7 && s.date <= today)
  const week = week7.filter(s => !s.partial)
  const avg = k => week.length ? week.reduce((n, s) => n + s.tot[k], 0) / week.length : null
  const okCount = k => week.filter(s => s.J && s.J[k] && s.J[k].s === 'ok').length
  return <>
    {week.length > 0 && <div className="card">
      <CardHead icon="chartLine" tint="var(--blue)" eyebrow="최근 7일 평균" title={`기록 ${week.length}일`} sub={week7.length > week.length ? `일부만 기록한 ${week7.length - week.length}일은 빼고` : undefined} />
      <div className="nt-grid n" style={{ marginTop: 12 }}>
        <div><div className="k">칼로리</div><div className="v">{f0(avg('k'))}kcal</div><div className="k"><Mark s="ok" /> {okCount('kcal')}/{week.length}일</div></div>
        <div><div className="k">단백질</div><div className="v">{fx(avg('p'))}g</div><div className="k"><Mark s="ok" /> {okCount('protein')}/{week.length}일</div></div>
        <div><div className="k">지방</div><div className="v">{fx(avg('f'))}g</div><div className="k"><Mark s="ok" /> {okCount('fat')}/{week.length}일</div></div>
        <div><div className="k">나트륨</div><div className="v">{f0(avg('na'))}mg</div><div className="k"><Mark s="ok" /> {okCount('sodium')}/{week.length}일</div></div>
        <div><div className="k">식비</div><div className="v">{f0(avg('cost'))}원</div></div>
      </div>
    </div>}
    {N.settings && <KcalTraining S={S} />}
    <Section title="날짜별 기록">
      {!sums.length && <div className="chat-empty" style={{ padding: 14 }}>아직 기록한 날이 없어요.</div>}
      {sums.map(s => <Row key={s.date} title={<>{dateKo(s.date)} <span className="tag">{NS.TYPE_KO[s.type]}</span>{s.partial && <> <span className="tag">일부만</span></>}</>}
        subtitle={`${f0(s.tot.k)}kcal · 단백질 ${fx(s.tot.p)}g · 지방 ${fx(s.tot.f)}g · 나트륨 ${f0(s.tot.na)}${s.unk.na ? '+?' : ''} · ${f0(s.tot.cost)}원`}
        value={s.J ? <span className="nt-marks">{['kcal', 'protein', 'fat', 'sodium'].map(k => <Mark key={k} s={s.J[k].s} />)}</span> : ''} accessory="chevron" onClick={() => go(s.date)} />)}
    </Section>
  </>
}

/**
 * 운동량과 칼로리: 날짜마다 먹은 칼로리와 그날 유지선(lib/nutri/energy.js: 생활 계수 × 기초대사량 + 그날
 * 운동 소모)의 차이, 그날 운동 소모와 openGym 운동 볼륨 (lib/nutri/stats-extra.js).
 */
function KcalTraining({ S }) {
  const [days, setDays] = useState(14)
  const today = todayISO()
  const St = NS.nutriOf(S).settings
  const rows = useMemo(() => SX.kcalVsTraining(S, days, today), [S, days, today])
  const sum = SX.kcalVsTrainingSum(rows)
  const diffs = rows.filter(r => r.diff != null && !r.partial).map(r => r.diff)
  const all = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : null
  const ref = St.volumeRef || null
  const shown = rows.filter(r => r.eaten != null || r.vol > 0)
  const maxDiff = Math.max(300, ...shown.map(r => Math.abs(r.diff || 0)))
  const maxVol = Math.max(ref || 0, ...shown.map(r => r.vol))
  const sign = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + f0(Math.abs(v))
  const ms = EN.modelSummary(EN.energyModel(S, today), today)
  const maint = St.maint || {}
  return <div className="card nt-kt" data-kcal-training>
    <CardHead icon="flame" tint="var(--orange)" eyebrow="운동량과 칼로리"
      title={all != null ? `유지선 대비 평균 ${sign(Math.round(all))}kcal` : '식단 기록이 더 필요해요'}
      sub={ms ? `유지선은 자동 계산: 오늘 쉬는 날 ${f0(ms.rest)} · 운동 1회 +${f0(ms.session)}kcal` : `유지선은 기준 탭의 값: 운동일 ${f0(maint.workout)} · 쉬는 날 ${f0(maint.rest)}kcal`} />
    <Segmented className="nt-kt-seg" value={days} onChange={setDays} options={[{ value: 7, label: '7일' }, { value: 14, label: '14일' }, { value: 28, label: '28일' }]} />
    <div className="nt-grid nt-kt-sum n">
      <div><div className="k">운동일 평균 차이</div><div className="v">{sum.workout != null ? sign(Math.round(sum.workout)) + 'kcal' : '–'}</div><div className="k">{sum.workoutDays}일</div></div>
      <div><div className="k">쉬는 날 평균 차이</div><div className="v">{sum.rest != null ? sign(Math.round(sum.rest)) + 'kcal' : '–'}</div><div className="k">{sum.restDays}일</div></div>
      <div><div className="k">운동한 날 평균 볼륨</div><div className="v">{sum.vol != null ? f0(sum.vol) + 'kg' : '–'}</div><div className="k">{ref && sum.vol != null ? `기준 ${f0(ref)}kg의 ${Math.round(sum.vol / ref * 100)}%` : `${sum.volDays}일`}</div></div>
    </div>
    {shown.length > 0 && <div className="nt-kt-rows">
      <div className="nt-kt-row nt-kt-hd"><span /><span>먹은 칼로리 · 유지선과 차이</span><span>운동 볼륨</span></div>
      {shown.map(r => <div key={r.date} className="nt-kt-row">
        <span className="nt-kt-d n">{md(r.date)}<span className="tag">{r.partial ? '일부만' : NS.TYPE_KO[r.type]}</span></span>
        <span className="nt-kt-c">
          {r.diff != null ? <>
            <span className="nt-kt-bar" aria-hidden="true"><i className={r.diff < 0 ? 'neg' : 'pos'}
              style={{ width: `${Math.min(50, Math.abs(r.diff) / maxDiff * 50)}%`, [r.diff < 0 ? 'right' : 'left']: '50%' }} /></span>
            <span className="n">{f0(r.eaten)} <b>{sign(r.diff)}</b></span></> : <span className="dim">식단 기록 없음</span>}
        </span>
        <span className="nt-kt-c">
          {r.vol > 0 ? <>
            <span className="nt-kt-bar vol" aria-hidden="true"><i style={{ width: `${r.vol / maxVol * 100}%` }} />
              {ref && <em style={{ left: `${ref / maxVol * 100}%` }} />}</span>
            <span className="n">{f0(r.vol)}kg{r.ex ? <small> · {f0(r.ex)}kcal</small> : null}</span></> : <span className="dim">운동 없음</span>}
        </span>
      </div>)}
    </div>}
    <div className="small dim nt-kt-note">차이 = 먹은 칼로리 − 그날 유지선. 그날 유지선 = 생활 계수 × 기초대사량 + 그날 운동 소모(볼륨 옆 kcal)이고, 계산 방법은 기준 탭에 있어요. '일부만'인 날은 평균에서 빠져요. 볼륨은 openGym 운동 기록에서 세트마다 무게×횟수를 더한 값이고, 세로선은 기준 볼륨({f0(ref)}kg)이에요.</div>
  </div>
}

/* ================= 몸 ================= */

function Body({ S }) {
  const N = NS.nutriOf(S), St = N.settings
  const t = NS.trendOf(S)
  const pts = (t.pts || []).map(p => ({ t: new Date(p.date + 'T12:00:00').getTime(), y: p.y, d: p.date, note: (p.dev === 'home' ? '집 체중계 환산' : '인바디') + (p.skip ? ' · 추세 제외' : '') }))
  const weights = NS.weightPoints(S).slice().reverse()
  const [allW, setAllW] = useState(false)
  const ib = [...N.inbody].sort((a, b) => a.date < b.date ? 1 : -1)
  const latestStd = ib.find(e => e.std && e.v && e.v.fat != null)
  const goalA = latestStd ? NS.inbodyAnalysis(S, latestStd.date) : null
  return <>
    <div className="card">
      <CardHead icon="scale" tint="var(--teal)" eyebrow={`체중 추세 · 최근 ${St.trend.days}일 회귀`}
        title={t.lossWk != null ? `주 ${fx(Math.abs(t.lossWk), 2)}kg ${t.lossWk >= 0 ? '감소' : '증가'}` : '자료 부족'} sub={t.rule || undefined}
        action={<Button size="sm" icon="plus" onClick={() => openSheet(close => <WeightSheet close={close} />)}>기록</Button>} />
      {t.from && <div className="small muted n" style={{ marginTop: 8 }}>{md(t.from)}~{md(t.to)} · {t.n}개{t.widened ? ' (기간 안 자료가 적어 최근 6개)' : ''} · 집 체중계는 −{St.scaleOffset}kg 환산</div>}
      {pts.length > 1 && <div className="chart" style={{ marginTop: 10 }}><LineChart points={pts} h={170} unit="kg" color="var(--teal)" ariaLabel={'체중 추세'} /></div>}
    </div>

    <Section title="체중 기록 · openGym 체중과 같은 기록" footer="스위치를 끄면 그날은 추세 계산에서 빠져요 (여행·공백 직후 등).">
      {!weights.length && <div className="chat-empty" style={{ padding: 14 }}>아직 체중 기록이 없어요.</div>}
      {(allW ? weights : weights.slice(0, 8)).map(w => <Row key={w.date} title={<span className="n">{fx(w.kg)}kg <span className={'tag' + (w.device === 'inbody' ? ' acc' : '')}>{w.device === 'inbody' ? '인바디' : '집'}</span></span>}
        subtitle={`${dateKo(w.date)}${w.device === 'home' ? ` · 환산 ${fx(w.kg - St.scaleOffset, 2)}kg` : ''}`}>
        <Switch checked={w.trend !== false} onChange={on => update(s => NS.setTrendSkip(s, w.date, !on))} aria-label={`${w.date} 추세에 넣기`} />
        <button className="iconbtn" aria-label={`${w.date} 체중 지우기`} onClick={() => confirmSheet({ title: '체중을 지울까요?', message: `${dateKo(w.date)} 체중 기록을 지워요. openGym 체중 기록에서도 지워져요.`, confirmText: '지우기', danger: true, onConfirm: () => update(s => { NS.removeWeightDay(s, w.date) }) })}><Icon name="trash" /></button>
      </Row>)}
      {weights.length > 8 && <Row title={allW ? '접기' : `모두 보기 (${weights.length})`} onClick={() => setAllW(v => !v)} accessory="chevron" />}
    </Section>

    <div className="row between" style={{ margin: '0 4px 7px' }}><span className="sect-t" style={{ padding: 0 }}>인바디 · 오전·공복·운동 전끼리만 비교</span>
      <Button size="sm" variant="plain" icon="plus" onClick={() => openSheet(close => <InbodySheet close={close} />)}>인바디</Button></div>
    {!ib.length && <div className="card small muted">아직 인바디 기록이 없어요.</div>}
    {ib.map(e => <InbodyItem key={e.date} S={S} e={e} />)}

    <div style={{ height: 10 }} />
    {(St.goals || []).map((g, i) => <div key={i} className="card">
      <CardHead icon="target" tint="var(--orange)" eyebrow={`${g.key} 목표 · ${g.state || ''}`} title={`체지방 ${g.fat}kg · 체중 ${g.weight}kg`} sub={g.when} />
      <div className="small n" style={{ marginTop: 8 }}>제지방 {g.ffm}kg · 골격근 {g.smm}kg · 체지방률 {g.pbf}% · FMI {g.fmi}</div>
      {g.extra && <div className="small muted">{g.extra}</div>}
      {i === 0 && goalA && goalA.goal && <>
        <div className="small n" style={{ marginTop: 6 }}>지금({md(latestStd.date)}) 체지방 {fx(latestStd.v.fat)}kg · 남은 {fx(Math.max(0, goalA.goal.left))}kg{goalA.goal.eta ? ` · 약 ${goalA.goal.weeks[0]}~${goalA.goal.weeks[1]}주 (${md(goalA.goal.eta[0])}~${md(goalA.goal.eta[1])})` : ''}</div>
        {goalA.goal.pct != null && <div className="nt-bar" aria-label={`진행 ${goalA.goal.pct}%`}><i style={{ width: goalA.goal.pct + '%' }} /></div>}
      </>}
    </div>)}
    {(St.phases || []).length > 0 && <Section title="단계">
      {St.phases.map((p, i) => <Row key={i} title={p.name} subtitle={`${p.kcal} · 단백질 ${p.protein} · 지방 ${p.fat}`} />)}
    </Section>}
  </>
}

function InbodyItem({ S, e }) {
  const [open, setOpen] = useState(false)
  const a = open ? NS.inbodyAnalysis(S, e.date) : null
  const v = e.v || {}
  const tags = <>{e.base === 'current' && <span className="tag acc">기준</span>}{e.base === 'past' && <span className="tag">지난 기준</span>}{!e.std && <span className="tag">비교 제외</span>}</>
  return <div className="card">
    <CardHead icon="gauge" tint="var(--purple)" eyebrow={<>{dateKo(e.date)} {tags}</>} title={`체지방 ${fx(v.fat)}kg · 골격근 ${fx(v.smm)}kg`}
      sub={`${e.cond} · 체중 ${fx(v.weight)} · 체지방률 ${fx(v.pbf)}%`} toggle={{ expanded: open, onToggle: () => setOpen(o => !o) }} />
    {open && a && <div style={{ marginTop: 10 }}>
      <InbodyCard a={a} bare />
      {e.note && <div className="small muted" style={{ marginTop: 6 }}>{e.note}</div>}
      <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        {e.base !== 'current' && e.std && <Button size="sm" variant="tinted" onClick={() => confirmSheet({ title: '새 기준으로 삼을까요?', message: '단백질 하한, 지방 하한, 적자 상한, 커트라인이 이 측정값으로 바뀌어요.', confirmText: '기준으로', onConfirm: () => { try { update(s => { NS.setBaseline(s, e.date) }) } catch (err) { toast(err.message) } } })}>기준으로 삼기</Button>}
        <Button size="sm" icon="pencil" onClick={() => openSheet(close => <InbodySheet entry={e} close={close} />)}>고치기</Button>
        <Button size="sm" variant="plain" className="dim" onClick={() => confirmSheet({ title: '인바디를 지울까요?', message: `${dateKo(e.date)} 측정값과 그날 인바디 체중을 지워요.`, confirmText: '지우기', danger: true, onConfirm: () => update(s => { NS.removeInbody(s, e.date) }) })}>지우기</Button>
      </div>
    </div>}
  </div>
}

function WeightSheet({ close }) {
  const [date, setDate] = useState(todayISO())
  const [kg, setKg] = useState(null)
  const [device, setDevice] = useState('home')
  const St = NS.nutriOf(store().S).settings
  const preview = useMemo(() => {
    if (!(kg > 0)) return null
    const pts = NS.weightPoints(store().S).filter(w => w.date !== date).concat([{ date, kg, device }])
    return C.weightTrend(pts, St, todayISO())
  }, [kg, device, date, St])
  const save = () => {
    if (!(kg > 0)) return
    update(s => { NS.addWeight(s, { date, kg, device }) })
    toast('기록했어요')
    close()
  }
  return <>
    <h3>체중 기록</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>openGym 체중 기록에 같이 들어가요.</div>
    <label className="measure-date"><span>날짜</span><DateField value={date} max={todayISO()} onChange={setDate} label="날짜" /></label>
    <div className="measure-form"><NumIn wide label="체중계 숫자" unit="kg" value={kg} onChange={setKg} /></div>
    <div style={{ height: 12 }} />
    <Segmented value={device} onChange={setDevice} options={[{ value: 'home', label: '집 체중계' }, { value: 'inbody', label: '인바디' }]} />
    <Computed rows={[
      ['추세에 쓰는 값', kg > 0 ? (device === 'home' ? `${fx(kg - St.scaleOffset, 2)}kg` : `${fx(kg)}kg`) : '–', device === 'home' ? `집 체중계 −${St.scaleOffset}kg` : '인바디 값 그대로'],
      ['넣으면 체중 추세', preview && preview.lossWk != null ? `주 ${fx(Math.abs(preview.lossWk), 2)}kg ${preview.lossWk >= 0 ? '감소' : '증가'}` : '–', preview && preview.rule ? preview.rule : null],
    ]} />
    <SheetEnd onSave={save} disabled={!(kg > 0)} close={close} />
  </>
}

// 결과지에서 옮겨 적는 값 (제지방량·체지방률은 체중과 체지방량으로 자동 계산)
const IB_INPUT = NS.IB_FIELDS.filter(([k]) => k !== 'ffm' && k !== 'pbf')

function InbodySheet({ entry, close }) {
  const [date, setDate] = useState(entry ? entry.date : todayISO())
  const [cond, setCond] = useState(entry ? entry.cond : '오전·공복·운동 전')
  const [std, setStd] = useState(entry ? !!entry.std : true)
  const [note, setNote] = useState(entry ? entry.note || '' : '')
  const [vals, setVals] = useState(() => {
    const v = { ...(entry ? entry.v : {}) }
    if (v.fat == null && v.pbf != null && v.weight != null) v.fat = C.r1(v.weight * v.pbf / 100)
    delete v.ffm; delete v.pbf
    return v
  })
  const S0 = store().S, St = NS.nutriOf(S0).settings
  // 저장하면 이렇게 계산돼요: 제지방량, 체지방률, FMI, 공식 기초대사량, 기준·직전 대비와 점검 문구
  const a = useMemo(() => {
    if (!(vals.weight > 0)) return null
    let v; try { v = NS.cleanInbodyValues(NS.inbodyInputs(vals)) } catch { return null }
    const e = { date, cond, std, v }
    const list = NS.nutriOf(S0).inbody.filter(i => i.date !== date).concat([e])
    return C.analyzeInbody(e, list, St, C.foodMap(NS.nutriOf(S0).foods))
  }, [vals, date, cond, std, S0, St])
  const v = a && a.v
  const h2 = (St.height / 100) ** 2
  const save = () => {
    try {
      update(s => { NS.putInbody(s, { date, values: NS.inbodyInputs(vals), condition: cond, standard: std, note }) })
      close()
      toast('인바디를 기록했어요. 몸 탭에서 점검 결과를 볼 수 있어요.')
    } catch (e) { toast(e.message) }
  }
  return <>
    <h3>{entry ? '인바디 고치기' : '인바디 기록'}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>결과지 숫자를 옮겨 적어 주세요. 제지방량·체지방률과 점검 결과는 자동으로 계산돼요. 사진은 AI 탭에 올리면 Claude가 읽어서 넣어요.</div>
    <label className="measure-date"><span>날짜</span><DateField value={date} max={todayISO()} onChange={setDate} label="날짜" /></label>
    <div className="sect-b" style={{ marginBottom: 14 }}>
      <Row title="기준 조건" subtitle="오전·공복·운동 전에 잰 값만 비교에 써요"><Switch checked={std} onChange={setStd} /></Row>
    </div>
    <div className="measure-form">
      <TextIn wide label="측정 조건" value={cond} onChange={setCond} />
      {IB_INPUT.map(([k, n, u]) => <NumIn key={k} label={n} unit={u} value={vals[k]} onChange={x => setVals(o => ({ ...o, [k]: x }))} />)}
      <TextIn wide label="메모" value={note} onChange={setNote} />
    </div>
    <Computed rows={v ? [
      ['제지방량', v.ffm != null ? `${fx(v.ffm)}kg` : '–', '체중 − 체지방량'],
      ['체지방률', v.pbf != null ? `${fx(v.pbf)}%` : '–', '체지방량 ÷ 체중'],
      ['FMI', v.fat != null ? fx(v.fat / h2, 2) : '–', `체지방량 ÷ 키(${St.height}cm)²`],
      ['기초대사량 공식값', v.ffm != null ? `${f0(St.bmr.a + St.bmr.b * v.ffm)}kcal` : '–', v.bmr != null && v.ffm != null ? `결과지 ${f0(v.bmr)} · ${St.bmr.a}+${St.bmr.b}×제지방` : `${St.bmr.a}+${St.bmr.b}×제지방`],
      a.vsBase && ['기준 대비 체지방', a.vsBase.d.fat != null ? `${C.sg(a.vsBase.d.fat)}kg` : '–', `기준 ${md(a.vsBase.date)}`],
      a.vsBase && ['기준 대비 제지방', a.vsBase.d.ffm != null ? `${C.sg(a.vsBase.d.ffm)}kg` : '–', a.vsBase.d.water != null ? `체수분 ${C.sg(a.vsBase.d.water)}L` : null],
    ] : [['결과', '체중을 넣으면 계산해요']]}>
      {a && a.flags.length > 0 && <ul className="nt-flags">{a.flags.map((f, i) => <li key={i}>{f}</li>)}</ul>}
    </Computed>
    <SheetEnd onSave={save} disabled={!(vals.weight > 0)} close={close} />
  </>
}

/* ================= 식품 ================= */

function Foods({ S }) {
  const N = NS.nutriOf(S), St = N.settings, D = NS.derivedOf(S)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('all')
  const [sort, setSort] = useState('name')
  const s = q.trim().toLowerCase()
  let list = N.foods.filter(f => (cat === 'off' ? f.off : !f.off && (cat === 'all' || f.cat === cat)) && (!s || (f.name + ' ' + (f.short || '')).toLowerCase().includes(s)))
    .map(f => ({ f, m: C.foodMetrics(f, St, D) }))
  if (sort === 'won') list = list.sort((a, b) => (a.m.won ?? 1e9) - (b.m.won ?? 1e9))
  else if (sort === 'kpg') list = list.sort((a, b) => (a.m.kpg ?? 1e9) - (b.m.kpg ?? 1e9))
  else list = list.sort((a, b) => (a.f.short || a.f.name).localeCompare(b.f.short || b.f.name, 'ko'))
  return <>
    <SearchField value={q} onChange={e => setQ(e.target.value)} onClear={() => setQ('')} placeholder="식품 찾기" aria-label="식품 찾기" />
    <div className="chips" style={{ margin: '8px -4px' }}>{CATS.map(c => <button key={c.v} className={'chip' + (cat === c.v ? ' on' : '')} onClick={() => setCat(c.v)}>{c.l}</button>)}</div>
    <Segmented value={sort} onChange={setSort} options={[{ value: 'name', label: '이름순' }, { value: 'won', label: '원/g' }, { value: 'kpg', label: 'kcal/g' }]} />
    <div style={{ height: 14 }} />
    <Section title={`식품 ${list.length}개`} footer={`kcal/g는 단백질 1g당 칼로리예요. 쉬는 날 커트라인 ${D ? fx(D.cutline.rest) : '?'} 이하면 초록 체크예요. 빨간 점은 기본양 기준 나트륨 ${f0(St.sodium.caution)}mg 이상이에요.`}>
      {!list.length && <div className="chat-empty" style={{ padding: 14 }}>없어요.</div>}
      {list.map(({ f, m }) => <Row key={f.id}
        title={<>{f.short || f.name}{f.gift && <> <span className="tag">선물</span></>}{f.est && f.est.length > 0 && <> <span className="tag">추정</span></>}</>}
        subtitle={<>{`${fx(f.per)}${f.unit} · 단백질 ${fx(f.p)}g · ${f0(f.k)}kcal · 나트륨 ${f.na == null ? '?' : f0(f.na)}mg`}{m.salty ? <> <SaltDot /></> : null}{m.kpg != null ? <>{` · ${fx(m.kpg)} kcal/g `}<Mark s={m.pass ? 'ok' : 'bad'} /></> : null}</>}
        value={m.won != null ? f0(m.won) + '원/g' : f.gift ? '선물' : '가격 ?'} accessory="chevron"
        onClick={() => openSheet(close => <FoodSheet food={f} close={close} />)} />)}
    </Section>
    <Button icon="plus" onClick={() => openSheet(close => <FoodSheet close={close} />)}>새 식품</Button>
    <div style={{ height: 22 }} />
    <Aliases S={S} />
  </>
}

const FOOD_NUM = [['per', '영양값 기준량', null], ['p', '단백질', 'g'], ['c', '탄수', 'g'], ['f', '지방', 'g'], ['k', '칼로리', 'kcal'], ['na', '나트륨', 'mg']]

function FoodSheet({ food, close }) {
  const S = useStore(st => st.S)
  const St = NS.nutriOf(S).settings, D = NS.derivedOf(S)
  // 가격은 산 값 그대로(구매 가격·구매 양)를 넣고, 기준량당 가격은 자동 계산
  const [x, setX] = useState(() => food
    ? { ...food, packPrice: food.packPrice ?? (food.price != null ? food.price : null), packQty: food.packQty ?? (food.price != null ? food.per : null) }
    : { name: '', unit: 'g', per: 100, cat: 'menu', p: null, c: null, f: null, k: null, na: null, packPrice: null, packQty: null, dq: null, pack: '', note: '' })
  const set = (k, v) => setX(o => ({ ...o, [k]: v }))
  const price = x.packPrice != null && x.packQty > 0 ? Math.round(x.packPrice / x.packQty * (x.per || 1)) : null
  const check = C.labelCheck({ ...x, price }, St, D)
  const save = () => {
    if (!String(x.name || '').trim() || x.p == null || x.k == null) { toast('이름, 단백질, 칼로리는 꼭 넣어 주세요'); return }
    update(s => {
      const N = NS.draftNutri(s)
      const clean = { ...x, price, name: String(x.name).trim(), short: String(x.short || x.name).trim(), per: x.per || 1, dq: x.dq || x.per || 1 }
      if (food) N.foods = N.foods.map(f => f.id === food.id ? { ...f, ...clean } : f)
      else {
        let id = 'u' + Math.random().toString(36).slice(2, 8); while (N.foods.some(f => f.id === id)) id = 'u' + Math.random().toString(36).slice(2, 8)
        N.foods = [...N.foods, { ...clean, id, est: [], off: false, gift: false, added: todayISO() }]
      }
    })
    close(); toast(food ? '고쳤어요. 지난 기록은 그때 값 그대로예요.' : '새 식품을 넣었어요')
  }
  return <>
    <h3>{food ? (food.short || food.name) : '새 식품'}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>라벨 숫자와 산 가격을 넣어 주세요. 고쳐도 이미 기록한 날은 그대로예요.</div>
    <div className="measure-form">
      <TextIn wide label="이름" value={x.name} onChange={v => set('name', v)} />
      <TextIn label="단위" value={x.unit} onChange={v => set('unit', v)} placeholder="g, ml, 개, 팩" />
      <label className="measure-field"><span>분류</span><select className="field nt-text" value={x.cat} onChange={e => set('cat', e.target.value)}>{CATS.filter(c => c.v !== 'all' && c.v !== 'off').map(c => <option key={c.v} value={c.v}>{c.l}</option>)}</select></label>
      {FOOD_NUM.map(([k, n, u]) => <NumIn key={k} label={n} unit={u || x.unit} value={x[k]} onChange={v => set(k, v)} />)}
      <NumIn label="구매 가격" unit="원" value={x.packPrice} onChange={v => set('packPrice', v)} />
      <NumIn label="구매 양" unit={x.unit} value={x.packQty} onChange={v => set('packQty', v)} />
      <NumIn wide label="평소 먹는 양" unit={x.unit} value={x.dq} onChange={v => set('dq', v)} />
      <TextIn wide label="메모" value={x.note || ''} onChange={v => set('note', v)} />
    </div>
    {food && <div className="sect-b" style={{ marginTop: 14 }}><Row title="안 씀" subtitle="목록과 찾기에서 숨겨요"><Switch checked={!!x.off} onChange={v => set('off', v)} /></Row></div>}
    <Computed rows={[
      ['기준량당 가격', price != null ? `${f0(price)}원` : '–', price != null ? `구매 가격 ÷ 구매 양 × ${fx(x.per)}${x.unit}` : '구매 가격과 양을 넣으면 계산해요'],
      ['원/g', check.won != null ? f0(check.won) : '–', '단백질 1g 값'],
      ['kcal/g', check.kpg != null ? fx(check.kpg) : '–', D ? <>커트라인 쉬는 날 {fx(D.cutline.rest)} <Mark s={check.passRest ? 'ok' : 'bad'} /> · 운동일 {fx(D.cutline.workout)} <Mark s={check.passWork ? 'ok' : 'bad'} /></> : null],
      ['라벨 역산', check.label != null ? `${f0(check.label)}kcal` : '–', check.labelDiff != null ? <>표기와 {check.labelDiff > 0 ? '+' : ''}{check.labelDiff}% {check.labelOk ? '일치' : '불일치, 표기값으로 계산'}</> : '단백질×4 + 탄수×4 + 지방×9'],
      ['나트륨', check.salty ? <>많음 <SaltDot /></> : '보통', `평소 양 기준 ${f0(St.sodium.caution)}mg부터 많음`],
    ]} />
    <SheetEnd onSave={save} close={close} />
  </>
}

function Aliases({ S }) {
  const N = NS.nutriOf(S), fm = C.foodMap(N.foods)
  const list = (N.settings.aliases || []).slice().sort((a, b) => a.w.localeCompare(b.w, 'ko'))
  const del = a => update(s => { const Nd = NS.draftNutri(s); Nd.settings = { ...Nd.settings, aliases: (Nd.settings.aliases || []).filter(x => x.w !== a.w) } })
  return <>
    <Section title="별칭 · 내가 쓰는 말 → 식품">
      {list.map(a => <Row key={a.w} title={a.w} subtitle={`${fm[a.food] ? (fm[a.food].short || fm[a.food].name) : a.food}${a.qty != null ? ` ${a.qty}${fm[a.food] ? fm[a.food].unit : ''}` : ''}${a.note ? ` · ${a.note}` : ''}`}>
        <button className="iconbtn" aria-label={`${a.w} 별칭 지우기`} onClick={() => del(a)}><Icon name="trash" /></button>
      </Row>)}
      <Row icon="plus" iconTint="var(--acc)" title="별칭 넣기" accessory="chevron" onClick={() => openSheet(close => <AliasSheet close={close} />)} />
    </Section>
  </>
}

function AliasSheet({ close }) {
  const N = NS.nutriOf(store().S), fm = C.foodMap(N.foods)
  const [w, setW] = useState(''), [food, setFood] = useState(''), [qty, setQty] = useState(null)
  const save = () => {
    if (!w.trim() || !fm[food]) { toast('말과 식품을 골라 주세요'); return }
    update(s => { const Nd = NS.draftNutri(s); Nd.settings = { ...Nd.settings, aliases: (Nd.settings.aliases || []).filter(a => a.w !== w.trim()).concat([{ w: w.trim(), food, qty, note: '' }]) } })
    close()
  }
  return <>
    <h3>별칭 넣기</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>대화창과 음식 찾기에서 이 말을 그 식품으로 알아들어요.</div>
    <div className="measure-form">
      <TextIn label="내가 쓰는 말" value={w} onChange={setW} placeholder="예: 돈까스" />
      <NumIn label="기본 양" value={qty} onChange={setQty} unit={fm[food] ? fm[food].unit : null} />
      <label className="measure-field" style={{ gridColumn: '1 / -1' }}><span>식품</span><select className="field nt-text" value={food} onChange={e => setFood(e.target.value)}><option value="">고르기</option>{N.foods.filter(f => !f.off).slice().sort((a, b) => (a.short || a.name).localeCompare(b.short || b.name, 'ko')).map(f => <option key={f.id} value={f.id}>{f.short || f.name}</option>)}</select></label>
    </div>
    <SheetEnd onSave={save} disabled={!w.trim() || !food} close={close} />
  </>
}

/* ================= 기준 ================= */

const getP = (o, p) => p.split('.').reduce((a, k) => a == null ? a : a[k], o)
const setP = (o, p, v) => { const ks = p.split('.'); let a = o; for (const k of ks.slice(0, -1)) a = a[k] = Array.isArray(a[k]) ? [...a[k]] : { ...a[k] }; a[ks[ks.length - 1]] = v }
// 직접 정하는 값: 묶음마다 한 줄로 보이고, 눌러야 고치는 시트가 열린다 (계산값은 고칠 수 없음)
const GROUPS = [
  { id: 'kcal', icon: 'flame', tint: 'var(--orange)', title: '칼로리 목표', rows: [['kcal.workout', '운동일 목표', 'kcal'], ['kcal.rest', '쉬는 날 목표', 'kcal'], ['kcalTol', '허용 (+)', 'kcal']] },
  { id: 'protein', icon: 'bolt', tint: 'var(--purple)', title: '단백질 규칙', rows: [['protein.mult', '하한 = 제지방 ×', null], ['protein.top', '범위 위', 'g'], ['protein.upperMult', '근거 상한 = 제지방 ×', null], ['protein.estErr', '추정 식품 오차 비율', null]] },
  { id: 'fatna', icon: 'heart', tint: 'var(--red)', title: '지방·나트륨 규칙', rows: [['fat.target', '지방 목표', 'g'], ['fat.floorMult', '지방 하한 = 체중 ×', null], ['fat.estErr', '지방 추정 오차 비율', null], ['sodium.max', '나트륨 상한', 'mg'], ['sodium.unknownWarn', '? 있을 때 경고 여유', 'mg'], ['sodium.caution', '나트륨 많음 표시 (평소 양)', 'mg']] },
  { id: 'trend', icon: 'chartLine', tint: 'var(--teal)', title: '적자·체중 추세', rows: [['deficitPerKgFat', '적자 상한 = 체지방 ×', null], ['kcalPerKgFat', '지방 1kg', 'kcal'], ['trend.days', '추세 기간', '일'], ['trend.low', '유지 하한', 'kg/주'], ['trend.high', '상향 기준', 'kg/주'], ['scaleOffset', '집 체중계 보정', 'kg'], ['lossRate.0', '목표 계산 감량 속도 아래', 'kg/주'], ['lossRate.1', '목표 계산 감량 속도 위', 'kg/주']] },
  { id: 'body', icon: 'person', tint: 'var(--blue)', title: '몸·기타', rows: [['height', '키', 'cm'], ['fatStart', '시작 체지방', 'kg'], ['volumeRef', '기준 운동 볼륨', 'kg'], ['bmr.a', '기초대사량 공식 상수', null], ['bmr.b', '기초대사량 공식 × 제지방', null], ['labelTol', '라벨 일치 허용 비율', null]] },
]
const groupSummary = (St, g) => g.rows.slice(0, 4).map(([p, n, u]) => `${n.replace(/ = .*$/, '')} ${getP(St, p) ?? '?'}${u && !/kg\/주|일/.test(u) ? u : u ? ' ' + u : ''}`).join(' · ')

/** 계산값: 기준 인바디와 직접 정한 값으로만 나온다. 화면에서는 읽기만. */
function derivedRows(St, D, goal) {
  if (!D) return [['기준 인바디', '없음', '몸 탭에서 인바디를 넣고 기준으로 삼아 주세요']]
  return [
    ['단백질 하한', `${D.pFloor}g`, `제지방 ${D.ffm} × ${St.protein.mult}`],
    ['단백질 범위 · 근거 상한', `${D.pFloor}~${D.pTop}g · ${D.pUpper}g`, `상한 = 제지방 × ${St.protein.upperMult}`],
    ['지방 하한', `${fx(D.fatFloor)}g`, `체중 ${D.weight} × ${St.fat.floorMult} (목표 ${D.fatTarget}g)`],
    ['적자 상한', `${f0(D.cap)}kcal/일`, `체지방 ${D.fat} × ${St.deficitPerKgFat} · 주 ${fx(D.cap * 7 / St.kcalPerKgFat, 2)}kg`],
    ['커트라인 (kcal/g)', `${fx(D.cutline.rest)} / ${fx(D.cutline.workout)}`, `(목표 − 기본 포함 ${D.def.k}kcal) ÷ (하한 − ${D.def.p}g), 쉬는 날 / 운동일`],
    ['FMI · FFMI', `${fx(D.fmi, 2)} · ${fx(D.ffmi)}`, `체지방 ÷ 키(${St.height}cm)², FFMI는 키 보정`],
    goal && ['목표 체중', `${fx(D.ffm + goal.fat)}kg`, `제지방 ${D.ffm} + ${goal.key} 목표 체지방 ${goal.fat}kg`],
  ]
}

function Rules({ S }) {
  const N = NS.nutriOf(S), St = N.settings, D = NS.derivedOf(S), base = NS.baselineOf(S)
  const pick = useImport()
  return <>
    <div className="card">
      <CardHead icon="lock" tint="var(--grey)" eyebrow={base ? `기준 인바디 ${dateKo(base.date)} · 체중 ${base.v.weight} · 체지방 ${base.v.fat}kg · 제지방 ${base.v.ffm}kg` : '기준 인바디 없음'}
        title="계산값" sub="기준 인바디와 아래 '직접 정하는 값'으로 자동 계산돼요. 여기서는 고칠 수 없어요." />
      <div className="nt-out-g nt-out-card">{derivedRows(St, D, (St.goals || [])[0]).filter(Boolean).map(([k, v, f]) => <div key={k} className="nt-out-r"><span className="k">{k}</span><span className="v n">{v}</span>{f ? <span className="f">{f}</span> : null}</div>)}</div>
    </div>
    <MaintCard S={S} />
    <Section title="직접 정하는 값 · 눌러서 고쳐요" footer="기준을 바꾸면 지난 날을 포함해 모든 날이 새 기준으로 다시 판정돼요. 기준 인바디는 몸 탭에서 '기준으로 삼기'로 바꿔요.">
      {GROUPS.map(g => <Row key={g.id} icon={g.icon} iconTint={g.tint} title={g.title} subtitle={groupSummary(St, g)} accessory="chevron" onClick={() => openSheet(close => <GroupSheet g={g} close={close} />)} />)}
    </Section>
    <GuideSection S={S} />
    <ClaudeSection S={S} />
    <NotesSection N={N} />
    <Section title="기록 파일" footer="내보낸 파일에는 식단·인바디·체중·식품·기준과 최근 120일 openGym 운동 요약이 들어 있어요. 구글 드라이브에 저장하면 Claude 채팅에서 바로 읽을 수 있어요. openGym 자동 백업에도 식단 기록이 같이 들어가요.">
      <Row icon="share" iconTint="var(--blue)" title="내보내기" subtitle="구글 드라이브 등에 저장" accessory="chevron" onClick={() => exportFile(store().S)} />
      <Row icon="download" iconTint="var(--green)" title="가져오기" subtitle="같은 날짜는 파일 쪽으로 바꿔요" accessory="chevron" onClick={pick.open} />
    </Section>
    {pick.input}
  </>
}

/* ---------------- 유지선 (lib/nutri/energy.js) ---------------- */

// 생활 계수는 늘 같은 자릿수로 (1.20처럼): 바뀌는 값이라 자릿수가 흔들리지 않게
const fixed = (x, d) => (x == null || isNaN(x) ? '?' : Number(x).toFixed(d))
const kTxt = m => m.basis === 'weight' ? `${fixed(m.k, 1)}kcal/kg` : fixed(m.k, 2)
const fmtSE = (v, se, d = 0) => se != null ? `${d ? fixed(v, d) : f0(v)} ± ${d ? fixed(se, d) : f0(se)}` : (d ? fixed(v, d) : f0(v))

/** 유지선 계산값과 근거. 계산은 기록이 쌓일 때마다 자동으로, 사람이 정하는 것은 시작값뿐이다. */
function maintRows(m, St) {
  const bm = { ...EN.BMR_DEFAULT, ...((St && St.bmr) || {}) }
  const basis = m.basis === 'weight'
    ? ['체중 (기초대사량 대신)', `${fx(m.bmr)}kg`, '인바디가 없어서 체중 1kg당 값으로 계산해요']
    : ['기초대사량', `${f0(m.bmr)}kcal`, `${bm.a} + ${bm.b} × 제지방 ${fx(m.ffm)}kg (${md(m.ffmFrom)} 인바디)`]
  const c = m.cal
  const rows = [basis]
  if (c) {
    rows.push(['생활 계수', m.basis === 'weight' ? `${fmtSE(m.k, m.kSE, 1)}kcal/kg` : fmtSE(m.k, m.kSE, 2),
      `(관찰 유지선 − 그 기간 운동 소모 평균 ${f0(c.eMean)}) ÷ 기간 ${m.basis === 'weight' ? '체중' : '기초대사량'} 평균 ${m.basis === 'weight' ? fx(c.bMean) + 'kg' : f0(c.bMean)}`])
    rows.push(['관찰 유지선', `${fmtSE(c.tdee, c.tdeeSE)}kcal`, `${md(c.from)}~${md(c.to)} 섭취 평균 ${f0(c.intake)} ${c.store <= 0 ? '+ 몸에서 빠진' : '− 몸에 쌓인'} 에너지 ${f0(Math.abs(c.store))}/일 · ±는 체중 추세의 흔들림만`])
    rows.push(['체중 추세 · 나눈 방법', `주 ${C.sg(c.weekKg)}kg`, c.split.how === 'inbody'
      ? `인바디 제지방 추세 주 ${C.sg(c.split.leanWeekKg)}kg(${md(c.split.from)}~${md(c.split.to)}, ${c.split.n}번), 나머지는 체지방 · kg당 체지방 9,440, 제지방 1,816kcal`
      : `Forbes 식: 체지방 ${fx(c.split.fm)}kg${c.split.fmHow === 'bmi' ? '(BMI·나이·성별로 추정)' : ''}이라 체중 변화의 ${Math.round(c.split.leanShare * 100)}%를 제지방으로 · kg당 체지방 9,440, 제지방 1,816kcal`])
  } else {
    const s = m.seed
    rows.push(['생활 계수', kTxt(m),
      `시작값: (평균 유지선 ${f0(s.kcal)} − 운동 ${f0(s.perSession)} × 주 ${fx(s.perWeek)}회 ÷ 7) ÷ ${md(s.end)} ${m.basis === 'weight' ? '체중 ' + fx(s.bmr) + 'kg' : '기초대사량 ' + f0(s.bmr)}`])
  }
  rows.push(['운동 1회 소모', `약 ${f0(m.session)}kcal`, m.sessionBy === 'seed'
    ? (c ? '시간이 있는 운동 기록이 없어서 시작값으로' : '첫 보정 전이라 시작값으로 (첫 보정부터 운동 시간으로 계산)')
    : `(MET 5 − 1) × 체중 × 운동 시간 ${m.medianMin}분 (시간이 있는 최근 운동의 중앙값) · 기록마다 그 운동의 시간으로`])
  if (m.next) rows.push(['다음 보정까지', `식단 ${m.next.diet}/${m.next.needDiet}일 · 체중 ${m.next.weigh}/${m.next.needWeigh}번`,
    `${md(m.next.from)}~${md(m.next.to)} (오늘 빼고 28일)${m.next.why === 'odd' ? ' · 이 기간 값이 보통 범위 밖이라 쓰지 않았어요: 체중·식단 기록을 확인해 주세요'
      : m.next.why === 'fat' ? ' · 체지방량을 몰라 나눌 수 없어요: 인바디나 설정의 성별·출생 연도가 필요해요'
      : m.next.skip && (m.next.skip.partial + m.next.skip.unknown + m.next.skip.empty) ? ` · 뺀 날: ${[m.next.skip.partial && `일부만 ${m.next.skip.partial}`, m.next.skip.unknown && `칼로리 모르는 항목 ${m.next.skip.unknown}`, m.next.skip.empty && `기본 포함만 ${m.next.skip.empty}`].filter(Boolean).join(', ')}일` : ''}`])
  else if (c) rows.push(['보정', '최근 28일로 맞춤', `${md(c.from)}~${md(c.to)} · 식단 ${c.diet}일 · 체중 ${c.weigh}번 (조건: 식단 ${EN.CAL.diet}일, 체중 ${EN.CAL.weigh}번)`])
  return rows
}

function MaintCard({ S }) {
  const today = todayISO()
  const m = EN.modelSummary(EN.energyModel(S, today), today)
  return <div className="card" data-maint>
    <CardHead icon="flame" tint="var(--orange)" eyebrow={m ? (m.source === 'calibrated' ? `유지선 · 기록으로 보정 (${md(m.cal.from)}~${md(m.cal.to)})` : '유지선 · 시작값으로 계산 중') : '유지선'}
      title={m ? `오늘 쉬는 날 ${f0(m.rest)} · 운동일 약 ${f0(m.workout)}kcal` : '계산할 자료가 없어요'}
      sub={m ? `그날 유지선 = 생활 계수 ${kTxt(m)} × ${m.basis === 'weight' ? '체중' : '기초대사량'} + 그날 운동 소모. 인바디·체중·운동·식단이 쌓이면 자동으로 다시 계산돼요.` : '인바디나 체중 기록, 아래 시작값이 있어야 해요.'} />
    {m && <div className="nt-out-g nt-out-card">{maintRows(m, NS.nutriOf(S).settings).map(([k, v, f]) => <div key={k} className="nt-out-r"><span className="k">{k}</span><span className="v n">{v}</span>{f ? <span className="f">{f}</span> : null}</div>)}</div>}
    <div className="sect-b" style={{ marginTop: 12 }}>
      <Row icon="pencil" iconTint="var(--acc)" title="시작값" subtitle={m ? `평균 유지선 ${f0(m.seed.kcal)} · 운동 ${f0(m.seed.perSession)} × 주 ${fx(m.seed.perWeek)}회 · ${md(m.seed.end)}까지${m.seed.explicit ? '' : ' (예전 유지선에서)'}` : '넣어 주세요'}
        accessory="chevron" onClick={() => openSheet(close => <SeedSheet close={close} />)} />
    </div>
  </div>
}

function SeedSheet({ close }) {
  const S0 = store().S, today = todayISO()
  const cur = EN.seedInput(NS.nutriOf(S0).settings)
  const M0 = EN.energyModel(S0, today)
  const [kcal, setKcal] = useState(cur.kcal)
  const [per, setPer] = useState(cur.perSession)
  const [wk, setWk] = useState(cur.perWeek)
  const [end, setEnd] = useState(cur.end || (M0 && M0.seed.end) || today)
  const ok = kcal > 0 && per != null && per >= 0 && wk != null && wk >= 0 && wk <= 14 && !!end
  const p = useMemo(() => ok ? EN.previewSeed(S0, { kcal, perSession: per, perWeek: wk, end }, today) : null, [ok, kcal, per, wk, end, S0, today])
  const save = () => {
    if (!ok) return
    setSettings(o => ({ ...o, energy: { ...(o.energy || {}), seed: { kcal, perSession: per, perWeek: wk, end } } }))
    close(); toast('시작값을 바꿨어요. 모든 날의 유지선이 다시 계산돼요.')
  }
  const sd = p && p.seed
  return <>
    <h3>유지선 시작값</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>체중이 거의 그대로였던 기간의 하루 평균 섭취(관찰한 유지선)를 넣어 주세요. 그 기간에 운동했다면 1회 소모와 주당 횟수를 넣으면 운동분을 빼고 계산해요. 식단·체중 기록이 쌓이면 앱이 기록으로 다시 맞추고, 그 전까지 이 값을 써요.</div>
    <label className="measure-date"><span>그 기간 마지막 날</span><DateField value={end} max={today} onChange={setEnd} label="그 기간 마지막 날" /></label>
    <div className="measure-form">
      <NumIn wide label="관찰한 평균 유지선" unit="kcal/일" value={kcal} onChange={setKcal} decimal={false} />
      <NumIn label="그때 운동 1회 소모" unit="kcal" value={per} onChange={setPer} decimal={false} />
      <NumIn label="그때 주당 운동" unit="회" value={wk} onChange={setWk} />
    </div>
    <Computed title="이 시작값이면" rows={p && sd && sd.k != null ? [
      [p.M.basis === 'weight' ? '그날 체중' : '그날 기초대사량', p.M.basis === 'weight' ? `${fx(sd.B)}kg` : `${f0(sd.B)}kcal`, p.M.basis === 'weight' ? '인바디가 없어서 체중으로' : `제지방 ${fx(sd.ffm)}kg (${md(sd.ffmDate)} 인바디)`],
      ['시작 생활 계수', p.M.basis === 'weight' ? `${fixed(sd.k, 1)}kcal/kg` : fixed(sd.k, 2), `(${f0(kcal)} − ${f0(per)} × ${fx(wk)} ÷ 7) ÷ ${p.M.basis === 'weight' ? fx(sd.B) : f0(sd.B)}`],
      p.M.source === 'seed' && p.rest && ['오늘 쉬는 날 유지선', `${f0(p.rest.total)}kcal`, p.rest.ffm != null ? `제지방 ${fx(p.rest.ffm)}kg 기준` : null],
      p.M.source === 'seed' && p.workout && ['오늘 운동일 유지선', `${f0(p.workout.total)}kcal`, `운동 1회 +${f0(p.workout.ex)}`],
      p.M.source === 'calibrated' && ['지금', '기록으로 보정한 값을 써요', '시작값은 보정할 기록이 모자랄 때 써요'],
    ] : [['결과', '값을 모두 넣어 주세요']]} />
    <SheetEnd onSave={save} disabled={!ok} close={close} />
  </>
}

function GroupSheet({ g, close }) {
  const N0 = NS.nutriOf(store().S)
  const [draft, setDraft] = useState(() => JSON.parse(JSON.stringify(N0.settings)))
  const set = (p, v) => setDraft(d => { const o = JSON.parse(JSON.stringify(d)); setP(o, p, v); return o })
  const ok = g.rows.every(([p]) => typeof getP(draft, p) === 'number' && isFinite(getP(draft, p)))
  let D = null
  try { D = ok ? C.derive(draft, C.baseline(N0.inbody), C.foodMap(N0.foods)) : null } catch { D = null }
  const save = () => { if (!ok) return; update(s => { const N = NS.draftNutri(s); N.settings = draft }); close(); toast('기준을 바꿨어요. 모든 날이 새 기준으로 다시 판정돼요.') }
  return <>
    <h3>{g.title}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>여기 값만 직접 정해요. 아래 계산값은 바꾼 값으로 미리 보여 줘요.</div>
    <div className="measure-form">{g.rows.map(([p, n, u]) => <NumIn key={p} label={n} unit={u} value={getP(draft, p)} onChange={v => set(p, v)} />)}</div>
    <Computed title="바꾸면 이렇게 계산돼요" rows={ok ? derivedRows(draft, D, (draft.goals || [])[0]) : [['값', '빈 칸을 채워 주세요']]} />
    <SheetEnd onSave={save} disabled={!ok} close={close} />
  </>
}

async function exportFile(S) {
  const json = JSON.stringify(NS.exportNutri(S), null, 1)
  const name = `opengym-diet-${todayISO()}.json`
  try {
    if (MOBILE) await shareExport(json, name)
    else {
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 2000)
    }
  } catch (e) { if (!/cancel/i.test(String(e && e.message))) toast('내보내지 못했어요: ' + (e && e.message || e)) }
}

const setSettings = fn => update(s => { const N = NS.draftNutri(s); N.settings = fn({ ...N.settings }) })

function GuideSection({ S }) {
  const N = NS.nutriOf(S), St = N.settings, fm = C.foodMap(N.foods)
  const rules = St.extraRules || [], defs = St.defaults || []
  return <>
    <Section title="추가 지침 · Claude가 꼭 지킬 것" footer="여기 쓴 문장은 다음 대화부터 바로 적용돼요. 대화창에 '앞으로 ~해줘'라고 말해도 여기에 들어와요.">
      {rules.map((r, i) => <Row key={i} title={r}>
        <button className="iconbtn" aria-label="지침 지우기" onClick={() => confirmSheet({ title: '이 지침을 지울까요?', message: r, confirmText: '지우기', danger: true, onConfirm: () => setSettings(o => ({ ...o, extraRules: (o.extraRules || []).filter((_, j) => j !== i) })) })}><Icon name="trash" /></button>
      </Row>)}
      <Row icon="plus" iconTint="var(--acc)" title="지침 넣기" accessory="chevron" onClick={() => openSheet(close => <RuleSheet close={close} />)} />
    </Section>
    <Section title="매일 기본 포함" footer="새로 시작하는 날에 자동으로 들어가요. 이미 기록한 날은 그대로예요.">
      {defs.map((d, i) => { const f = fm[d.food]; return <Row key={i} title={f ? (f.short || f.name) : d.food} subtitle={`${d.qty}${f ? f.unit : ''} · 끼니 '기본'`}>
        <button className="iconbtn" aria-label="기본 포함 빼기" onClick={() => setSettings(o => ({ ...o, defaults: (o.defaults || []).filter((_, j) => j !== i) }))}><Icon name="trash" /></button>
      </Row> })}
      <Row icon="plus" iconTint="var(--acc)" title="기본 포함 넣기" accessory="chevron" onClick={() => openSheet(close => <DefaultSheet close={close} />)} />
    </Section>
  </>
}

function RuleSheet({ close }) {
  const [text, setText] = useState('')
  const save = () => { const t = text.trim(); if (!t) return; setSettings(o => ({ ...o, extraRules: [...(o.extraRules || []), t.slice(0, 300)] })); close(); toast('지침을 넣었어요. 다음 대화부터 적용돼요.') }
  return <>
    <h3>지침 넣기</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>Claude가 대화할 때 꼭 지킬 규칙을 한 문장으로 써 주세요. 예: 라면은 국물 나트륨을 절반만 계산해.</div>
    <div className="measure-form"><label className="measure-field" style={{ gridColumn: '1 / -1' }}><span>지침</span><textarea className="field area nt-text" rows={3} maxLength={300} value={text} onChange={e => setText(e.target.value)} /></label></div>
    <SheetEnd onSave={save} disabled={!text.trim()} close={close} />
  </>
}

function DefaultSheet({ close }) {
  const N = NS.nutriOf(store().S), fm = C.foodMap(N.foods)
  const [food, setFood] = useState(''), [qty, setQty] = useState(1)
  const save = () => { if (!fm[food] || !(qty > 0)) return; setSettings(o => ({ ...o, defaults: [...(o.defaults || []).filter(d => d.food !== food), { food, qty }] })); close() }
  return <>
    <h3>기본 포함 넣기</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>매일 먹는 것을 넣어 두면 새 날마다 자동으로 기록돼요.</div>
    <div className="measure-form">
      <label className="measure-field" style={{ gridColumn: '1 / -1' }}><span>식품</span><select className="field nt-text" value={food} onChange={e => setFood(e.target.value)}><option value="">고르기</option>{N.foods.filter(f => !f.off).slice().sort((a, b) => (a.short || a.name).localeCompare(b.short || b.name, 'ko')).map(f => <option key={f.id} value={f.id}>{f.short || f.name}</option>)}</select></label>
      <NumIn wide label="양" unit={fm[food] ? fm[food].unit : null} value={qty} onChange={setQty} />
    </div>
    <SheetEnd onSave={save} disabled={!food || !(qty > 0)} close={close} />
  </>
}

function ClaudeSection({ S }) {
  const St = NS.nutriOf(S).settings
  const [key, setKey] = useState(undefined)
  const reload = () => AI.loadKey().then(setKey)
  useEffect(() => { reload() }, [])
  const setS = (k, v) => update(s => { const N = NS.draftNutri(s); N.settings = { ...N.settings, [k]: v } })
  const usage = NS.nutriOf(S).usage || {}
  const months = Object.keys(usage).sort().reverse().slice(0, 3)
  const status = key === undefined ? '확인 중…' : key === null ? '아직 없어요' : key.from === 'coach' ? 'AI 코치의 Anthropic 키를 쓰는 중' : `넣어 둠 (…${key.key.slice(-4)})`
  return <>
    <Section title="Claude · 대화창" footer="Max 구독의 월 API 크레딧: claude.ai 설정 → 결제(Billing)에서 Console 조직을 연결한 뒤, platform.claude.com → API Keys에서 키를 만들어 넣으세요. 키는 이 폰의 보안 저장소에만 있고 백업·내보내기에는 들어가지 않아요.">
      <Row icon="key" iconTint="var(--orange)" title="API 키" subtitle={status} accessory="chevron" onClick={() => openSheet(close => <KeySheet keyInfo={key} close={() => { close(); reload() }} />)} />
      <Row icon="sparkles" iconTint="var(--green)" title="모델" subtitle="자동: 사진·분석·질문은 Sonnet 5.5, 짧은 기록은 Haiku 5.5">
        <Segmented value={['haiku', 'sonnet'].includes(St.model) ? St.model : 'auto'} onChange={v => setS('model', v)} className="nt-seg-s"
          options={[{ value: 'auto', label: '자동' }, { value: 'haiku', label: 'Haiku' }, { value: 'sonnet', label: 'Sonnet' }]} />
      </Row>
      <Row icon="globe" iconTint="var(--blue)" title="웹 검색" subtitle="모르는 제품 영양값 찾기 (검색 요금 따로)"><Switch checked={St.webSearch !== false} onChange={v => setS('webSearch', v)} /></Row>
      <Row icon="bell" iconTint="var(--red)" title="하루 대화 한도" subtitle="0이면 없음">
        <span className="measure-input nt-cap"><NumberField decimal={false} value={St.claudeDaily ?? 80} onChange={v => setS('claudeDaily', v ?? 0)} /><i>개</i></span>
      </Row>
    </Section>
    <Section title="사용량 · 이 폰에서 보낸 것" footer="금액은 공개 단가(100만 토큰당 Haiku 5.5 입력 $0.10·출력 $0.50, Sonnet 5.5 입력 $2·출력 $10)로 계산한 추정이에요. 웹 검색 요금은 빠져 있어요. 정확한 금액은 Console의 Usage에서 확인하세요.">
      {!months.length && <div className="chat-empty" style={{ padding: 14 }}>아직 없어요.</div>}
      {months.map(m => { const x = usage[m]; return <Row key={m} title={m} subtitle={`메시지 ${x.msgs}개 · 호출 ${x.calls}번 · 입력 ${f0(x.in)} · 캐시 ${f0(x.cr + x.cw)} · 출력 ${f0(x.out)} 토큰${x.searches ? ` · 검색 ${x.searches}번` : ''}`} value={`약 $${fx(x.cost, 2)}`} /> })}
    </Section>
  </>
}

function KeySheet({ keyInfo, close }) {
  const [input, setInput] = useState('')
  const [testing, setTesting] = useState(false)
  const [msg, setMsg] = useState('')
  const save = async () => {
    const k = input.trim()
    if (!AI.looksLikeKey(k)) { toast('sk-ant-로 시작하는 키를 넣어 주세요'); return }
    await AI.saveKey(k); toast('키를 저장했어요. 이 폰의 보안 저장소에만 있어요.'); close()
  }
  const test = async () => {
    const k = input.trim() || (keyInfo && keyInfo.key)
    if (!k) return
    setTesting(true); setMsg(await fetchTest(k)); setTesting(false)
  }
  return <>
    <h3>Claude API 키</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{keyInfo ? (keyInfo.from === 'coach' ? '지금은 AI 코치의 Anthropic 키를 쓰고 있어요. 식단 탭 키를 따로 넣으면 그 키를 써요.' : `지금 키: …${keyInfo.key.slice(-4)}`) : '아직 키가 없어요.'}</div>
    <div className="measure-form"><TextIn wide label="새 키" type="password" value={input} onChange={setInput} placeholder="sk-ant-…" /></div>
    {msg && <div className="small" style={{ marginTop: 10 }}>{msg}</div>}
    <div style={{ height: 14 }} />
    <Button variant="primary" onClick={save} disabled={!input.trim()}>저장</Button>
    <div style={{ height: 8 }} />
    <Button variant="tinted" onClick={test} disabled={testing || (!input.trim() && !keyInfo)}>{testing ? '확인 중…' : '연결 확인'}</Button>
    {keyInfo && keyInfo.from === 'own' && <><div style={{ height: 8 }} /><Button variant="danger" onClick={async () => { await AI.forgetKey(); close() }}>키 지우기</Button></>}
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>닫기</Button>
  </>
}

async function fetchTest(key) {
  try {
    const { nativeFetch } = await import('../lib/capacitor-fetch.js')
    const res = await nativeFetch(AI.API_URL, { method: 'POST', body: JSON.stringify({ model: AI.MODELS.haiku, max_tokens: 8, messages: [{ role: 'user', content: 'ping' }] }),
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': AI.API_VERSION, 'anthropic-dangerous-direct-browser-access': 'true' } })
    if (res.ok) return '연결됐어요. 대화창을 쓸 수 있어요.'
    const t = await res.text(); let m = ''; try { m = JSON.parse(t).error.message } catch { m = t.slice(0, 120) }
    if (res.status === 401) return '키가 맞지 않아요 (401)'
    if (/credit balance|credits/i.test(m)) return '크레딧이 없어요: ' + m.slice(0, 100)
    return `연결은 됐지만 오류예요 (${res.status}): ${m.slice(0, 100)}`
  } catch (e) { return '연결하지 못했어요: ' + (e && e.message || e) }
}

function NotesSection({ N }) {
  const Nt = N.notes || {}
  const log = (Nt.log || []).slice().reverse()
  const list = (title, arr) => arr && arr.length ? <div className="small" style={{ marginBottom: 10 }}><b>{title}</b><ul className="nt-flags" style={{ marginTop: 2 }}>{arr.map((x, i) => <li key={i}>{x}</li>)}</ul></div> : null
  return <>
    <section className="sect">
      <h2 className="sect-t">메모 · Claude가 참고하는 정보</h2>
      <div className="card" style={{ marginBottom: 0 }}>
        {Nt.profile && <div className="small" style={{ marginBottom: 10 }}><b>프로필</b><br />{Nt.profile}</div>}
        {list('보충제', Nt.supplements)}
        {list('열린 항목', Nt.open)}
        {list('지금까지 결론', Nt.conclusions)}
        {Nt.measure && <div className="small" style={{ marginBottom: 10 }}><b>측정 원칙</b><br />{Nt.measure}</div>}
        <Button size="sm" icon="pencil" onClick={() => openSheet(close => <NotesSheet close={close} />)}>고치기</Button>
      </div>
    </section>
    {log.length > 0 && <Section title="대화에서 남긴 메모">
      {log.map((l, i) => <Row key={i} title={l.text} subtitle={dateKo(l.date)}>
        <button className="iconbtn" aria-label="메모 지우기" onClick={() => update(s => { const Nd = NS.draftNutri(s); const all = Nd.notes.log || []; const idx = all.length - 1 - i; Nd.notes = { ...Nd.notes, log: all.filter((_, j) => j !== idx) } })}><Icon name="trash" /></button>
      </Row>)}
    </Section>}
  </>
}

function NotesSheet({ close }) {
  const Nt = NS.nutriOf(store().S).notes || {}
  const [profile, setProfile] = useState(Nt.profile || '')
  const [supp, setSupp] = useState((Nt.supplements || []).join('\n'))
  const [open, setOpen] = useState((Nt.open || []).join('\n'))
  const [concl, setConcl] = useState((Nt.conclusions || []).join('\n'))
  const [measure, setMeasure] = useState(Nt.measure || '')
  const lines = t => t.split('\n').map(x => x.trim()).filter(Boolean)
  const save = () => { update(s => { const N = NS.draftNutri(s); N.notes = { ...N.notes, profile: profile.trim(), supplements: lines(supp), open: lines(open), conclusions: lines(concl), measure: measure.trim() } }); close(); toast('메모를 저장했어요') }
  const area = (label, v, set, rows) => <label className="measure-field" style={{ gridColumn: '1 / -1' }}><span>{label}</span><textarea className="field area nt-text" rows={rows} value={v} onChange={e => set(e.target.value)} /></label>
  return <>
    <h3>메모 고치기</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>목록은 한 줄에 하나씩 써요. Claude가 대화할 때 참고해요.</div>
    <div className="measure-form">
      {area('프로필', profile, setProfile, 2)}
      {area('보충제', supp, setSupp, 4)}
      {area('열린 항목', open, setOpen, 5)}
      {area('지금까지 결론', concl, setConcl, 6)}
      {area('측정 원칙', measure, setMeasure, 3)}
    </div>
    <SheetEnd onSave={save} close={close} />
  </>
}
