// 식단 탭의 표와 카드 (views/Nutrition.jsx). 화면과 대화 카드가 같은 모양을 쓰고,
// 카드 머리는 홈 카드와 같은 CardHead, 표시는 openGym의 .tag·.card를 쓴다.
import { Fragment } from 'react'
import CardHead from './CardHead.jsx'
import Glyph from './Glyph.jsx'
import Icon from './Icon.jsx'
import * as C from '../lib/nutri/calc.js'
import { MEAL_ORDER, TYPE_KO, MARK } from '../lib/nutri/state.js'

export const f0 = x => x == null || isNaN(x) ? '?' : Math.round(x).toLocaleString('ko-KR')
export const fx = (x, d = 1) => x == null || isNaN(x) ? '?' : (+(+x).toFixed(d)).toLocaleString('ko-KR', { maximumFractionDigits: d })
const WD = ['일', '월', '화', '수', '목', '금', '토']
export const dateKo = s => { const [y, m, d] = s.split('-').map(Number); return `${m}월 ${d}일 (${WD[new Date(y, m - 1, d).getDay()]})` }
export const md = s => s ? `${+s.slice(5, 7)}/${+s.slice(8, 10)}` : ''
const plusQ = n => n ? <small> + ?</small> : null
const EX_NOTE = { planned: ' 예정', assumed: ', 운동 기록 없이 1회로' }
/** 적자(유지선 − 먹은 것)와 적자 상한의 몇 %인지. 유지선보다 많이 먹었으면 그렇게 말한다. */
const deficitTxt = X => X.deficit == null ? '' : X.deficit >= 0
  ? `적자 약 ${f0(X.deficit)}kcal · 상한 ${f0(X.cap)}의 ${X.capPct}%`
  : `유지선보다 ${f0(-X.deficit)}kcal 많이 먹음`
const tilde = n => n ? '~' : ''

const MARK_KO = { ok: '통과', warn: '주의', bad: '넘음' }
/** 판정 표시: openGym 아이콘(설정에서 이모지를 고르면 ✅⚠️❌). */
export function Mark({ s }) {
  const g = MARK[s]
  return g ? <Glyph icon={g[0]} emoji={g[1]} className={'nt-mark ' + s} label={MARK_KO[s]} /> : null
}
export function SaltDot() { return <Glyph icon="dot" emoji="🔴" className="nt-mark bad" label="나트륨 많음" /> }

/**
 * 자동 계산 값: 입력 칸(채워진 상자)과 다르게, 점선 테두리 안의 읽기 전용 글자로 보여 준다.
 * rows: [[이름, 값, 풀이?]] (false는 건너뜀)
 */
export function Computed({ title = '자동 계산', rows, note, children }) {
  return <div className="nt-out" role="group" aria-label={title}>
    <div className="nt-out-h"><Icon name="lock" /><span>{title}</span><span className="nt-out-t">고칠 수 없어요</span></div>
    {rows && <div className="nt-out-g">{rows.filter(Boolean).map(([k, v, f]) => <div key={k} className="nt-out-r">
      <span className="k">{k}</span><span className="v n">{v}</span>{f ? <span className="f">{f}</span> : null}
    </div>)}</div>}
    {children}
    {note ? <div className="nt-out-n">{note}</div> : null}
  </div>
}

export function Stat({ j, children }) {
  if (!j) return <span className="s mute">–</span>
  return <span className={'s ' + j.s}><Mark s={j.s} /> {children}</span>
}

/** 하루 영양 라벨: 칼로리·단백질·지방·나트륨·탄수·식비 + 적자·커트라인 + 그날 운동. */
export function LabelCard({ s, D, St, date, workouts }) {
  const J = s.J, X = s.X, t = s.tot
  const kT = s.type && St ? St.kcal[s.type] : null
  const vol = (workouts || []).reduce((n, w) => n + w.vol, 0), sets = (workouts || []).reduce((n, w) => n + w.sets, 0)
  return <div className="card nt-label">
    <CardHead icon="apple" tint="var(--green)" eyebrow={dateKo(date)} title="영양정보" action={s.type ? <span className="tag acc">{TYPE_KO[s.type]}</span> : null} />
    <div className="nt-lrow big"><b>칼로리</b><span className="v">{f0(t.k)}{plusQ(s.unk.k)} <small>/ {kT ? f0(kT) : '–'} kcal</small></span><Stat j={J && J.kcal}>{J ? C.sg(J.kcal.diff) : ''}</Stat></div>
    <div className="nt-lrow"><b>단백질</b><span className="v">{tilde(s.est.p)}{fx(t.p)}{plusQ(s.unk.p)} <small>g · 하한 {D ? D.pFloor : '?'}</small></span><Stat j={J && J.protein}>{J ? C.sg(J.protein.diff) : ''}</Stat></div>
    <div className="nt-lrow"><b>지방</b><span className="v">{tilde(s.est.f)}{fx(t.f)}{plusQ(s.unk.f)} <small>g · 목표 {D ? D.fatTarget : '?'} (하한 {D ? fx(D.fatFloor) : '?'})</small></span><Stat j={J && J.fat} /></div>
    <div className="nt-lrow"><b>나트륨</b><span className="v">{tilde(s.est.na)}{f0(t.na)}{plusQ(s.unk.na)} <small>mg / {St ? f0(St.sodium.max) : '?'}</small></span><Stat j={J && J.sodium}>{J ? '여유 ' + f0(J.sodium.room) : ''}</Stat></div>
    <div className="nt-lrow"><b>탄수</b><span className="v">{tilde(s.est.c)}{fx(t.c)}{plusQ(s.unk.c)} <small>g · 목표 없음</small></span><span className="s mute" /></div>
    <div className="nt-lrow"><b>식비</b><span className="v">{f0(t.cost)}{plusQ(s.unk.cost)} <small>원{s.gift ? ' · 선물 ' + s.gift + '개' : ''}</small></span><span className="s mute" /></div>
    {(X || vol > 0) && <div className="nt-foot n">
      {X && X.maint != null && <span>유지선 {f0(X.maint)}{s.m && s.m.ex ? <small> (기본 {f0(s.m.base)} + 운동 {f0(s.m.ex)}{EX_NOTE[s.m.exHow] || ''})</small> : null} · {deficitTxt(X)}{X.capPct > 100 ? <> <Mark s="warn" /></> : null}</span>}
      {X && <span>기본 포함 뺀 평균 {X.cutAvg == null ? '–' : fx(X.cutAvg)} kcal/g (커트라인 {fx(X.cutline)})</span>}
      {vol > 0 && <span>운동 볼륨 {f0(vol)}kg · {sets}세트{St ? ` (기준 ${f0(St.volumeRef)}kg)` : ''}</span>}
    </div>}
    {!D && <div className="nt-foot">기준 인바디가 없어서 단백질·지방 판정이 없어요. 몸 탭에서 인바디를 넣어 주세요.</div>}
  </div>
}

const cell = (it, k, d) => it[k] == null ? '?' : (it.est || []).includes(k) ? <span className="est">~{k === 'k' || k === 'na' ? f0(it[k]) : fx(it[k], d)}</span> : (k === 'k' || k === 'na' ? f0(it[k]) : fx(it[k], d))

/** 7칸 표: 항목 / 단백질 / 탄수 / 칼로리 / 지방 / 나트륨 / 식비. onTap(item)이 있으면 줄을 누를 수 있다. */
export function ItemsTable({ items, s, onTap }) {
  const groups = {}
  for (const it of items || []) (groups[it.meal] = groups[it.meal] || []).push(it)
  const meals = Object.keys(groups).sort((a, b) => MEAL_ORDER.indexOf(a) - MEAL_ORDER.indexOf(b))
  return <div className="nt-scroll"><table className="nt-t">
    <thead><tr><th>항목</th><th>단백질</th><th>탄수</th><th>칼로리</th><th>지방</th><th>나트륨</th><th>식비</th></tr></thead>
    <tbody>
      {meals.map(m => <Fragment key={m}>
        <tr className="meal"><td colSpan={7}>{m}</td></tr>
        {groups[m].map((it, i) => <tr key={it.id || i} className={onTap ? 'tap' : ''} onClick={onTap ? () => onTap(it) : undefined}>
          <td>{it.name}<span className="q">{fx(it.qty)}{it.unit || ''}</span></td>
          <td>{cell(it, 'p')}</td><td>{cell(it, 'c')}</td><td>{cell(it, 'k')}</td><td>{cell(it, 'f')}</td><td>{cell(it, 'na')}</td>
          <td>{it.gift ? '선물' : it.cost == null ? '?' : f0(it.cost)}</td>
        </tr>)}
      </Fragment>)}
      {s && <tr className="sum"><td>합계</td>
        <td>{tilde(s.est.p)}{fx(s.tot.p)}{plusQ(s.unk.p)}</td><td>{tilde(s.est.c)}{fx(s.tot.c)}{plusQ(s.unk.c)}</td>
        <td>{f0(s.tot.k)}{plusQ(s.unk.k)}</td><td>{tilde(s.est.f)}{fx(s.tot.f)}</td><td>{f0(s.tot.na)}{plusQ(s.unk.na)}</td><td>{f0(s.tot.cost)}</td></tr>}
    </tbody>
  </table></div>
}

/* ---------------- 대화 카드 (코치 화면의 제안 카드처럼, 말풍선 아래 전체 너비) ---------------- */

function MiniHead({ left, right }) {
  return <div className="nt-ch"><span>{left}</span><span className="n">{right}</span></div>
}

export function DayCard({ c }) {
  const s = { tot: c.tot, unk: c.unk, est: c.est }, J = c.J, X = c.X
  return <div className="card nt-ccard">
    <MiniHead left={<>{dateKo(c.date)}{c.type ? <span className="tag" style={{ marginInlineStart: 6 }}>{TYPE_KO[c.type]}</span> : null}</>} right={`${f0(c.tot.k)}kcal`} />
    <ItemsTable items={c.rows} s={s} />
    {J && <div className="nt-judg n">
      <Stat j={J.protein}>단백질 {fx(J.protein.v)}g</Stat>
      <Stat j={J.kcal}>{f0(J.kcal.v)}kcal ({C.sg(J.kcal.diff)})</Stat>
      <Stat j={J.fat}>지방 {fx(J.fat.v)}g</Stat>
      <Stat j={J.sodium}>나트륨 {f0(J.sodium.v)}{J.sodium.unk ? '+?' : ''}</Stat>
    </div>}
    {X && <div className="nt-judg mute n">{X.maint != null ? `유지선 ${f0(X.maint)} · ${deficitTxt(X)} · ` : ''}기본 포함 뺀 평균 {X.cutAvg == null ? '–' : fx(X.cutAvg)} kcal/g (커트라인 {fx(X.cutline)})</div>}
  </div>
}

const IB_ROWS = [['weight', '체중', 'kg'], ['fat', '체지방량', 'kg'], ['pbf', '체지방률', '%'], ['ffm', '제지방량', 'kg'], ['smm', '골격근량', 'kg'], ['water', '체수분', 'L'], ['protein', '단백질(체성분)', 'kg']]
const dTxt = (d, k, u) => !d || d[k] == null ? '–' : C.sg(d[k]) + u

/** 인바디 점검: 기준·직전 대비 표, 점검 문구, 기준으로 삼을 때의 값, 목표까지. bare면 카드 틀 없이. */
export function InbodyCard({ a, bare }) {
  if (!a) return null
  const v = a.v, b = a.vsBase, p = a.vsPrev, D = a.derived, g = a.goal
  const body = <>
    <div className="nt-scroll"><table className="nt-t">
      <thead><tr><th>항목</th><th>값</th><th>기준{b ? ' ' + md(b.date) : ''} 대비</th><th>직전{p ? ' ' + md(p.date) : ''} 대비</th></tr></thead>
      <tbody>{IB_ROWS.filter(([k]) => v[k] != null).map(([k, n, u]) => <tr key={k}><td>{n}</td><td>{fx(v[k])}{u}</td><td>{b ? dTxt(b.d, k, u) : '–'}</td><td>{p ? dTxt(p.d, k, u) : '–'}</td></tr>)}</tbody>
    </table></div>
    {a.flags.length > 0 && <ul className="nt-flags">{a.flags.map((f, i) => <li key={i}>{f}</li>)}</ul>}
    {D && <div className="small muted n" style={{ marginTop: 8 }}>이 값을 기준으로 삼으면: FMI {fx(D.fmi, 2)} · 단백질 하한 {D.pFloor}g · 지방 하한 {fx(D.fatFloor)}g · 적자 상한 {f0(D.cap)}kcal · 커트라인 {fx(D.cutline.rest)}/{fx(D.cutline.workout)}</div>}
    {g && <div className="small n" style={{ marginTop: 4 }}>{g.key} 목표(체지방 {fx(g.fatGoal)}kg)까지 {g.left > 0 ? `${fx(g.left)}kg · 약 ${g.weeks[0]}~${g.weeks[1]}주 (${md(g.eta[0])}~${md(g.eta[1])}) · 목표 체중 약 ${fx(g.targetWeight)}kg` : <>도달 <Mark s="ok" /></>}</div>}
  </>
  if (bare) return body
  return <div className="card nt-ccard">
    <MiniHead left={<>인바디 · {dateKo(a.date)}</>} right={`${a.cond || ''}${a.std ? '' : ' · 비교 제외'}`} />
    {body}
  </div>
}

export function WorkoutCard({ w }) {
  if (!w) return null
  return <div className="card nt-ccard">
    <MiniHead left={`운동 · ${dateKo(w.date)}${w.name ? ' · ' + w.name : ''}`} right={`볼륨 ${f0(w.vol)}kg · ${w.sets}세트`} />
    {w.ex.map((e, i) => <div key={i} className="small" style={{ marginBottom: 4 }}><b>{e.name}</b> <span className="muted n">{e.sets.join(' · ')}</span></div>)}
  </div>
}

export function FoodCheckCard({ x, plain }) {
  return <div className={plain ? 'nt-check' : 'card nt-ccard'}>
    <MiniHead left={`라벨 점검 · ${x.name || ''}`} right={`${fx(x.per)}${x.unit || ''} 기준`} />
    <div className="small n">단백질 {fx(x.p)}g · 탄수 {fx(x.c)}g · 지방 {fx(x.f)}g · {f0(x.k)}kcal · 나트륨 {x.na == null ? '?' : f0(x.na)}mg{x.salty ? <> <SaltDot /></> : null} · {x.price == null ? '가격 ?' : f0(x.price) + '원'}</div>
    <ul className="nt-flags">
      <li>역산 {x.label == null ? '불가' : `${f0(x.label)}kcal → 표기와 ${x.labelDiff > 0 ? '+' : ''}${x.labelDiff}% ${x.labelOk ? '(일치)' : '(불일치, 표기값으로 계산)'}`}</li>
      <li>원/g {x.won == null ? '?' : f0(x.won)} · kcal/g {x.kpg == null ? '?' : fx(x.kpg)} → 쉬는 날 커트라인 {fx(x.cutRest)} <Mark s={x.passRest ? 'ok' : 'bad'} /> · 운동일 {fx(x.cutWork)} <Mark s={x.passWork ? 'ok' : 'bad'} /></li>
    </ul>
  </div>
}

export function WeightCard({ c }) {
  return <div className="card nt-ccard">
    <MiniHead left={`체중 · ${md(c.date)}`} right={`${fx(c.kg)}kg`} />
    <div className="small n">{c.device === 'home' ? `집 체중계 → 인바디 기준 약 ${fx(c.adj, 2)}kg` : '인바디'}
      {c.trend && c.trend.lossWk != null && <><br />추세 주 {fx(c.trend.lossWk, 2)}kg 감소 ({md(c.trend.from)}~) · {c.trend.rule}</>}</div>
  </div>
}

export function ChatCard({ c }) {
  if (!c) return null
  if (c.kind === 'day') return <DayCard c={c} />
  if (c.kind === 'inbody') return <InbodyCard a={c.a} />
  if (c.kind === 'workout') return <WorkoutCard w={c.w} />
  if (c.kind === 'food') return <FoodCheckCard x={c.c} />
  if (c.kind === 'weight') return <WeightCard c={c} />
  if (c.kind === 'note') return <div className="card nt-ccard small">{c.text}</div>
  return null
}

/** 아주 작은 마크다운: **굵게**, - 목록, 문단. */
export function MdText({ text }) {
  const lines = String(text || '').split(/\n/)
  const out = []
  let list = null
  const inline = (l, k) => l.split(/(\*\*[^*]+\*\*)/g).map((p, i) => /^\*\*[^*]+\*\*$/.test(p) ? <b key={k + '-' + i}>{p.slice(2, -2)}</b> : p)
  lines.forEach((l, i) => {
    if (/^\s*[-•]\s+/.test(l)) { (list = list || []).push(<li key={i}>{inline(l.replace(/^\s*[-•]\s+/, ''), i)}</li>); return }
    if (list) { out.push(<ul key={'u' + i}>{list}</ul>); list = null }
    if (l.trim()) out.push(<p key={i}>{inline(l, i)}</p>)
  })
  if (list) out.push(<ul key="ul-end">{list}</ul>)
  return <>{out}</>
}
