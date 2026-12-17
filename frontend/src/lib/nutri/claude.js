// 식단 탭 대화창의 Claude: Anthropic Messages API를 사용자 API 키로 직접 부른다.
// 폰에서는 네이티브 HTTP(capacitor-fetch.js)로 나가서 CORS가 없다. 키는 폰의 보안 저장소에만
// (coach-secrets.js): S·백업·동기화에는 절대 들어가지 않는다.
//
// Claude는 도구로만 기록한다. 도구는 화면의 손 편집과 같은 함수(state.js)를 쓰므로 판정이 어디서나 같다.
import { nativeFetch } from '../capacitor-fetch.js'
import { secureGet, secureSet, secureRemove, getApiKey } from '../coach-secrets.js'
import { loadCoachDevice } from '../coach-device.js'
import { buildLoggedWorkout, appendLoggedWorkout, findDuplicate } from '../log-workout.js'
import { todayISO } from '../format.js'
import * as C from './calc.js'
import {
  nutriOf, draftNutri, derivedOf, fmapOf, baselineOf, validDate, clone, MEALS, TYPE_KO, HOW_KO, SYM,
  applyDayEdit, putDay, compactDay, daySnapshot, summarizeDay, dayWorkouts, workoutBrief,
  addWeight, removeWeightDay, setTrendSkip, putInbody, removeInbody, setBaseline, inbodyAnalysis,
  trendOf, weightPoints, trimChat,
} from './state.js'
import { energyModel, modelSummary } from './energy.js'

export const API_URL = 'https://api.anthropic.com/v1/messages'
export const API_VERSION = '2023-06-01'
export const MODELS = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5' }
// 100만 토큰당 달러 (Anthropic 공개 가격, 2026-12 확인). 사용량 화면의 추정에만 쓴다.
// cw: 5분 캐시 쓰기(입력의 1.25배), cr: 캐시 읽기
export const PRICES = {
  'claude-haiku-5-5': { in: 0.10, out: 0.50, cw: 0.125, cr: 0.01 },
  'claude-sonnet-5-5': { in: 2, out: 10, cw: 2.5, cr: 0.10 },
}
const KEY_SLOT = 'nutri.apiKey'

/* ---------------- API 키 ---------------- */

/** 식단 탭 키 → 없으면 AI 코치에 넣어 둔 Anthropic 키. { key, from: 'own' | 'coach' } 또는 null */
export async function loadKey() {
  const own = await secureGet(KEY_SLOT)
  if (own) return { key: own, from: 'own' }
  try {
    const d = await loadCoachDevice()
    if (d && d.mode === 'byok' && d.provider === 'anthropic') { const k = await getApiKey(); if (k) return { key: k, from: 'coach' } }
  } catch { /* 코치 설정이 없으면 없는 것 */ }
  return null
}
export const saveKey = key => secureSet(KEY_SLOT, key)
export const forgetKey = () => secureRemove(KEY_SLOT)
export const looksLikeKey = k => /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(String(k || '').trim())

/* ---------------- 모델 고르기 ---------------- */

export function pickModel(setting, text, hasImage) {
  const m = String(setting || 'auto').trim()
  if (m === 'haiku' || m === 'sonnet') return MODELS[m]
  if (/^claude-/.test(m)) return m
  if (hasImage) return MODELS.sonnet
  // 식당·배달 메뉴처럼 목록에 없어 찾아봐야 할 음식도 Sonnet
  return /인바디|분석|점검|왜|어때|어떻게|목표|추세|정리|비교|평가|조언|추천|요약|설명|찾아|검색|식당|외식|밖에서|사\s?먹|배달|포장|메뉴/.test(text || '') ? MODELS.sonnet : MODELS.haiku
}
// 웹 검색은 Claude가 직접 부르는 것만(allowed_callers direct). 20260209의 기본값인 동적 필터링은
// 검색 결과를 코드 실행으로 거르느라 한 번이 오래 걸리고, 영양값 몇 개 찾는 데는 필요 없다.
export function webSearchTool(model) {
  return /haiku-4|claude-3/.test(model)
    ? { type: 'web_search_20250305', name: 'web_search', max_uses: 3 }
    : { type: 'web_search_20260209', name: 'web_search', max_uses: 3, allowed_callers: ['direct'] }
}

/* ---------------- 시스템 프롬프트 ---------------- */

function stableRules(S) {
  const N = nutriOf(S), St = N.settings, D = derivedOf(S)
  const aliases = (St.aliases || []).map(a => `${a.w}→${a.food}${a.qty != null ? ' ' + a.qty : ''}${a.note ? '(' + a.note + ')' : ''}`).join(', ')
  const foods = (N.foods || []).filter(f => !f.off).map(f => `${f.id}|${f.name}|${f.unit}|기본 ${f.dq ?? f.per}${f.unit}${f.gift ? '|선물' : ''}`).join('\n')
  const defs = (St.defaults || []).map(d => { const f = fmapOf(S)[d.food]; return f ? `${f.short || f.name} ${d.qty}${f.unit}` : null }).filter(Boolean).join(', ')
  const Nt = N.notes || {}
  const web = St.webSearch !== false
  return `너는 openGym 앱 '식단' 탭 안의 코치야. 이 사용자의 식단·체성분 기록을 맡고, 운동 기록은 openGym이 가진 걸 읽어. 이 규칙은 사용자가 Claude 채팅에서 쓰던 기록 방식을 그대로 옮긴 거야.

[꼭 지킬 것]
1. 기록·수정은 반드시 도구로 해. 말로만 "기록했어요" 하지 마. 여러 개는 한 번의 edit_day 호출에 모아.
2. 숫자를 지어내지 마. 영양값은 음식 목록, 도구 결과, 사용자가 준 값${web ? ', 웹 검색으로 찾은 값' : ''}만 써.${web ? ` 목록에 없는 음식(식당·배달·외식 메뉴, 새 제품)은 사용자에게 묻기 전에 먼저 웹 검색으로 찾아. 믿는 순서: 프랜차이즈·제조사 공식 영양표 > 식약처 식품영양성분 DB(외식은 1인분 값) > fatsecret 같은 영양 DB. 찾은 값으로 custom 기록하고 est true, 어느 사이트의 몇 g(1인분) 기준인지 한 줄로 말해(식당 메뉴는 집마다 양이 달라 추정치라는 것도). 이미 '?'로 남은 항목은 change의 set으로 채워. 여러 곳을 찾아도 없을 때만 null(화면에 '?')로 두고 양이나 라벨 사진을 부탁해.` : ' 목록에 없는 음식은 사용자가 준 값으로 custom 기록하고, 모르는 값은 null(화면에 \'?\')로 남겨. 너는 웹 검색을 못 해: 모르는 값은 라벨 사진이나 정보를 부탁해.'}
3. 조정안(무엇을 더 먹어라/빼라, 칼로리를 바꿔라)은 사용자가 물을 때만 말해.
4. 합계 표와 판정(✅⚠️❌)은 화면 카드가 자동으로 보여줘. 표를 다시 그리거나 합계 숫자를 줄줄이 쓰지 말고, 무엇을 기록·수정했는지와 ❌·⚠️가 있으면 그 이유를 1~3문장으로만 말해. 마크다운 표 금지.
5. 해요체로 짧고 담백하게.

[운동일]
- 사용자가 정하지 않으면 앱이 자동으로 정해: 그날 openGym 운동 기록이 있으면 운동일, 오늘·앞날은 계획된 루틴이 있으면 운동일, 아니면 쉬는 날.
- "운동날/운동일" "쉬는날"이라고 말하면 edit_day의 day_type(workout/rest)으로 정해. 다시 자동으로 돌리라고 하면 day_type "auto".

[식단 기록 규칙]
- 매일 기본 포함: ${defs || '없음'} (끼니 '기본'). 사용자가 빼라고 할 때만 빼.
- 양을 말하지 않으면 별칭의 양, 없으면 음식 목록의 기본양을 써. g 단위 음식의 qty는 그램, ml은 밀리리터, 나머지는 개수.
- 별칭(말 → food_id 양): ${aliases || '없음'}
- 별칭에 '가정'·괄호 설명이 있으면 어떤 제품으로 계산했는지 한 번 알려줘.
- "~ 뺄게", "~ 빼고 ~ 넣을게", "~로 바꿀게", "~ 대신 ~"은 기존 항목을 고치는 거야(item_id로 remove·change). "먹었어/먹을게/추가할게"는 추가. 수정 대상 끼니는 맥락으로 판단해.
- 끼니는 ${MEALS.slice(0, 5).join('·')} 중 하나.
- 새 제품 라벨(사진·수치)이 오면: food action "check"로 역산 검증·원/g·kcal/g를 보여주고, 가격을 모르면 묻고, 사용자가 넣자고 하면 food action "add". 100g 기준 라벨은 unit "g", per 100. 묶음 가격은 pack_price와 pack_units(묶음 안 개수, g 단위 음식은 총 g)로.
- 가격·값이 바뀌었다고 하면 food action "update". 새 별칭은 food action "alias".

[기준·지침 바꾸기]
- 사용자가 기준(목표 칼로리, 단백질 배수, 나트륨 상한 등)이나 매일 기본 포함 음식, 지침을 바꿔 달라고 분명히 말할 때만 rules 도구를 써. 네가 먼저 바꾸자고 하지 마.
- "앞으로 ~해줘", "~는 항상 ~로" 같은 요청은 rules action "add_rule"로 추가 지침에 남겨.

[판정 규칙 — 앱이 계산함]
- 칼로리: 목표(운동일 ${St.kcal.workout} / 쉬는 날 ${St.kcal.rest}) +${St.kcalTol} 이하 ✅, 넘으면 ❌.
- 단백질: 하한 ${D ? D.pFloor : '?'}g(제지방 ${D ? D.ffm : '?'}×${St.protein.mult}) 이상 ✅. 모자라도 추정 식품 오차 10% 안이면 ⚠️, 아니면 ❌. 범위 ${D ? D.pFloor : '?'}~${St.protein.top}g, 근거 상한 ${D ? D.pUpper : '?'}g.
- 지방: ${St.fat.target}g 이상 ✅, 체중 기준 하한 ${D ? D.fatFloor : '?'}g 이상 ⚠️, 그 아래는 추정 오차 안이면 ⚠️ 아니면 ❌.
- 나트륨: ${St.sodium.max}mg 이하 ✅, 넘으면 ❌. 모르는 항목(?)이 있고 여유가 ${St.sodium.unknownWarn}mg 미만이면 ⚠️.
- 탄수는 목표 없음(훈련 볼륨 유지로 판단, 세션 볼륨 기준 약 ${St.volumeRef}kg). 커트라인: 기본 포함 식품을 뺀 나머지 평균 kcal/g가 쉬는 날 ${D ? D.cutline.rest : '?'} / 운동일 ${D ? D.cutline.workout : '?'} 이하면 단백질 하한이 칼로리 안에서 자동 충족.
- 적자 상한 ${D ? D.cap : '?'}kcal/일(체지방×${St.deficitPerKgFat}). 적자 = 그날 유지선 − 먹은 칼로리.

[유지선: 앱이 자동 계산함]
- 그날 유지선 = 생활 계수 × 기초대사량 + 그날 운동 소모. 기초대사량은 기준 조건 인바디의 제지방(${St.bmr ? St.bmr.a : 370} + ${St.bmr ? St.bmr.b : 21.6} × 제지방), 운동 소모는 운동마다 (MET 5 − 1) × 체중 × 운동 시간(시간 없는 기록은 최근 운동 시간 중앙값). 첫 보정 전에는 시작값의 운동 1회 소모를 써.
- 생활 계수는 시작값(관찰한 평균 유지선)에서 시작해, 오늘을 뺀 최근 28일에 식단을 다 기록한 날 21일·체중 4번이 모이면 그 기간 섭취와 체중 추세로 앱이 다시 맞춰. 그 기간 운동 소모를 빼고 맞추니 운동 소모가 두 번 들어가지 않아.
- 지금 값과 보정 상태는 아래 [유지선]에 있어. 유지선을 물으면 그 값과 근거를 말하고, 칼로리 목표를 바꾸자는 말은 사용자가 물을 때만 해.
- 사용자가 그날 먹은 것을 다 기록하지 못했다고 하면(예: 저녁은 기록 못 했어) edit_day partial true로 표시해: 그날은 보정과 평균에서 빠져. 다 채웠다고 하면 partial false.
- 사용자가 예전에 관찰한 평균 유지선을 알려 주면 rules action "maintenance"로 시작값을 넣어(kcal, per_session, per_week, end를 모두 사용자가 말한 값으로, 모르면 물어봐).

[인바디·체중]
- 인바디 사진이나 수치가 오면 값을 읽어 body action "inbody"로 기록해(values: weight, smm, pbf, fat, ffm, water, protein, mineral, bmr, whr, smi, score, visceral). 비교 기준 조건은 오전·공복·운동 전. 조건을 말하지 않았으면 condition '조건 미확인', standard false로 기록하고 물어봐.
- 기록하면 앱이 기준·직전 대비 변화, 점검 문구(flags), 목표 진행을 계산해 카드로 보여줘. 너는 그 flags를 근거로 핵심 해석을 2~4문장으로 말해. 새 기준으로 삼을지는 사용자에게 묻고, 동의하면 body action "baseline".
- 판단 우선순위: 훈련 기록 > 체중 추이 > 인바디. BIA 체지방 오차 ±1kg. 같은 조건끼리만 비교.
- 체중계 숫자는 body action "weight"(집 체중계는 device "home" — 인바디보다 ${St.scaleOffset}kg 높게 나와서 추세에선 빼고 계산). 여행 직후처럼 추세에서 뺄 날은 body action "trend_skip".
- 체중은 openGym 체중 기록에 같이 들어가.

[첨부 파일]
- 사진·PDF·텍스트 파일이 문서로 올 수 있어. 인바디 결과지(사진·PDF)는 숫자를 읽어 body action "inbody"로, 영양성분 라벨은 food action "check"로.
- 운동 기록 파일(CSV 등)은 import_workouts로 넣어. 먼저 dry_run true로 불러: 앱이 읽는 형식(Strong, Hevy, 한국 운동 앱 내보내기 등)은 columns 없이 읽혀. 못 읽는다고 하면 파일의 열 이름(columns: date, exercise는 꼭, weight·reps·set 등은 있으면)을 줘. 한글 운동 이름과 UTC 시간은 앱이 맞춰.
- 결과의 names는 이름마다 무엇이 되는지, unmatched는 목록에 없는 이름과 후보(id 이름)야. 맞출 수 있는 이름은 names 표에 {"파일의 이름": "후보의 id"}로 줘(근거 없이 고르지 말고 후보 중에서, 애매하면 사용자에게 물어봐). 그다음 dry_run 없이 다시 부르면 앱이 가져오기 화면을 여는데, 사용자가 확인하고 '가져오기'를 눌러야 들어간다고 알려줘.
- earlier_import가 있으면 예전에 이름을 못 맞춰 '내 운동'으로 들어간 기록이 있다는 뜻이야. 그때는 확인 창이 열려서, 사용자가 '바꿔 넣기'를 누르면 그 기록을 바른 이름과 날짜로 바꿔 넣고(되돌리기 가능) openGym에서 직접 기록한 운동은 그대로 둔다고 알려줘.

[운동]
- 운동은 openGym 운동 화면에서 기록하는 게 기본이고, 그날 기록은 아래 [이날 운동]과 history 도구로 읽어.
- 사용자가 채팅으로 세트를 불러 주며 기록해 달라고 할 때만 workout 도구를 써. exercise는 openGym 운동 목록의 영어 이름(예: "barbell bench press", "lat pulldown", "dumbbell lateral raise")이나 id. problems와 후보가 돌아오면 저장되지 않은 거니 사용자에게 골라 달라고 해.

${(St.extraRules || []).length ? `[사용자가 추가한 지침: 위 규칙과 부딪치면 이쪽이 먼저]\n${St.extraRules.map(r => '- ' + r).join('\n')}\n\n` : ''}[목표] ${(St.goals || []).map(g => `${g.key}(${g.state || ''}): 체중 ${g.weight}kg·체지방 ${g.fat}kg(FMI ${g.fmi})·${g.when || ''}`).join(' / ') || '없음'}
[프로필] ${Nt.profile || ''}
[보충제] ${(Nt.supplements || []).join(' / ')}
[열린 항목] ${(Nt.open || []).join(' / ')}
[지금까지 결론] ${(Nt.conclusions || []).join(' / ')}
[측정 원칙] ${Nt.measure || ''}

[음식 목록 id|이름|단위|기본양]
${foods}`
}

function liveContext(S, date) {
  const today = todayISO(), cd = compactDay(S, date), base = baselineOf(S), D = derivedOf(S)
  const prev = C.addDays(date, -1), pd = nutriOf(S).days[prev] ? compactDay(S, prev) : null
  const t = trendOf(S, today)
  const N = nutriOf(S), log = (N.notes && N.notes.log) || []
  return `[지금] 오늘은 ${today}. 화면에서 고른 날짜 ${date}가 기록 날짜 기본값이야. "어제"는 오늘 기준으로 계산해서 date에 넣어.

[${date} · ${cd.type}]
기록(item_id|끼니|이름|양|값):
${cd.items.join('\n') || '(없음)'}
합계: ${cd.total}
판정: ${cd.judge}
${cd.maint ? cd.maint + '\n' : ''}${cd.workout ? `[이날 운동] ${cd.workout}` : '[이날 운동] openGym 기록 없음'}
${pd ? `[전날 ${prev}] ${pd.total} · ${pd.judge}` : ''}

[인바디 기준 ${base ? base.date : '?'}] 체중 ${base ? base.v.weight : '?'} · 체지방 ${base ? base.v.fat : '?'}kg · 제지방 ${base ? base.v.ffm : '?'} · 골격근 ${base ? base.v.smm : '?'} · FMI ${D ? D.fmi : '?'}
[체중 추세] ${t.lossWk != null ? `주 ${t.lossWk}kg 감소 (${t.from}~${t.to}, ${t.n}개${t.widened ? ', 범위 넓힘' : ''}) · ${t.rule}` : '자료 부족'}
[유지선] ${maintLine(modelSummary(energyModel(S, today), today))}
${log.length ? '[최근 메모] ' + log.slice(-5).map(l => `${l.date} ${l.text}`).join(' / ') : ''}`
}

const fmtN = x => (x == null ? '?' : Math.round(x).toLocaleString('ko-KR'))
/** [유지선] 한 줄: 오늘 값, 생활 계수의 근거, 보정까지 남은 것 */
export function maintLine(m) {
  if (!m) return '계산할 자료 없음 (인바디나 체중, 기준 탭 유지선 시작값이 필요)'
  const unit = m.basis === 'weight' ? '체중' : '기초대사량'
  const head = `오늘 쉬는 날 ${fmtN(m.rest)} · 운동일 약 ${fmtN(m.workout)}kcal (운동 1회 약 ${fmtN(m.session)}${m.sessionBy === 'seed' ? ', 시작값' : `, 운동 시간 중앙값 ${m.medianMin}분`}) · ${unit} ${m.basis === 'weight' ? m.bmr + 'kg' : fmtN(m.bmr)}${m.ffm != null ? `(제지방 ${m.ffm}kg, ${m.ffmFrom} 인바디)` : ''} × 생활 계수 ${m.k}`
  const why = m.cal
    ? `보정 ${m.cal.from}~${m.cal.to}: 식단 ${m.cal.diet}일 평균 ${fmtN(m.cal.intake)}kcal, 체중 ${m.cal.weigh}번 추세 주 ${m.cal.weekKg}kg${m.cal.split.how === 'inbody' ? ` (인바디 제지방 추세 주 ${m.cal.split.leanWeekKg}kg로 나눔)` : ` (Forbes 식, 체지방 ${m.cal.split.fm}kg${m.cal.split.fmHow === 'bmi' ? ' BMI 추정' : ''})`} → 관찰 유지선 ${fmtN(m.cal.tdee)}${m.cal.tdeeSE != null ? ` ± ${fmtN(m.cal.tdeeSE)}` : ''}kcal, 그 기간 운동 평균 ${fmtN(m.cal.eMean)}kcal/일`
    : `시작값: 평균 유지선 ${fmtN(m.seed.kcal)}, 운동 1회 ${fmtN(m.seed.perSession)} × 주 ${m.seed.perWeek}회, ${m.seed.end}${m.seed.explicit ? '' : ' (기준 탭 예전 유지선에서)'}`
  const next = m.next ? ` · 다음 보정까지(${m.next.from}~${m.next.to}) 식단 ${m.next.diet}/${m.next.needDiet}일, 체중 ${m.next.weigh}/${m.next.needWeigh}번${m.next.why === 'odd' ? ' (값이 보통 범위 밖이라 안 씀: 기록 확인)' : m.next.why === 'fat' ? ' (체지방량을 몰라 못 나눔: 인바디나 성별·출생 연도 필요)' : ''}` : ''
  return `${head}. ${why}${next}`
}
const maintSummary = S => modelSummary(energyModel(S))

/* ---------------- 도구 ---------------- */

/** 사용자가 바꿀 수 있는 숫자 기준 (기준 탭의 칸과 같다) */
export const RULE_LABELS = { 'kcal.workout': '운동일 칼로리 목표', 'kcal.rest': '쉬는 날 칼로리 목표', kcalTol: '칼로리 허용',
  'protein.mult': '단백질 하한 배수', 'protein.top': '단백질 범위 위', 'protein.upperMult': '단백질 근거 상한 배수', 'protein.estErr': '추정 오차 비율', 'fat.target': '지방 목표',
  'fat.floorMult': '지방 하한 배수', 'sodium.max': '나트륨 상한', 'sodium.unknownWarn': '나트륨 ? 경고 여유', 'sodium.caution': '나트륨 🔴 기준', deficitPerKgFat: '적자 상한 배수',
  kcalPerKgFat: '지방 1kg 칼로리', 'trend.days': '추세 기간', 'trend.low': '추세 유지 하한', 'trend.high': '추세 상향 기준', scaleOffset: '집 체중계 보정', height: '키',
  fatStart: '시작 체지방', 'lossRate.0': '감량 속도 아래', 'lossRate.1': '감량 속도 위', volumeRef: '기준 볼륨', labelTol: '라벨 일치 허용' }
export const RULE_PATHS = ['kcal.workout', 'kcal.rest', 'kcalTol', 'protein.mult', 'protein.top', 'protein.upperMult', 'protein.estErr',
  'fat.target', 'fat.floorMult', 'sodium.max', 'sodium.unknownWarn', 'sodium.caution', 'deficitPerKgFat', 'kcalPerKgFat', 'trend.days', 'trend.low', 'trend.high',
  'scaleOffset', 'height', 'fatStart', 'lossRate.0', 'lossRate.1', 'volumeRef', 'labelTol']
const getPath = (o, p) => p.split('.').reduce((a, k) => a == null ? a : a[k], o)
function setPath(o, p, v) { const ks = p.split('.'); let a = o; for (const k of ks.slice(0, -1)) a = a[k] = Array.isArray(a[k]) ? [...a[k]] : { ...a[k] }; a[ks[ks.length - 1]] = v }

const n = C.num
const nullNum = { type: ['number', 'null'] }
export const TOOL_DEFS = [
  { name: 'edit_day', description: '하루 식단 바꾸기: 음식 추가(add)·삭제(remove)·양/끼니 변경(change)·운동일 여부(day_type)·일부만 기록 표시(partial). 한 번에 여러 개. 결과로 그날 기록(item_id 포함)·합계·유지선·판정을 돌려줘.',
    input_schema: { type: 'object', properties: {
      date: { type: 'string', description: 'YYYY-MM-DD, 생략하면 화면에서 고른 날짜' },
      day_type: { type: 'string', enum: ['workout', 'rest', 'auto'] },
      partial: { type: 'boolean', description: '그날 먹은 것을 다 기록하지 못했으면 true(유지선 보정과 평균에서 빠짐), 다 채웠으면 false' },
      add: { type: 'array', items: { type: 'object', properties: { food_id: { type: 'string' }, qty: { type: 'number', description: 'g 음식은 그램, ml은 ml, 나머지는 개수' }, meal: { type: 'string', enum: MEALS },
        custom: { type: 'object', description: '목록에 없을 때만. 웹 검색으로 찾은 값이면 est true, 모르는 값은 null', properties: { name: { type: 'string' }, unit: { type: 'string' }, p: nullNum, c: nullNum, f: nullNum, k: nullNum, na: nullNum, cost: nullNum, est: { type: 'boolean', description: '추정값이면 true' }, note: { type: 'string' } } } } } },
      remove: { type: 'array', items: { type: 'string' }, description: '지울 item_id' },
      change: { type: 'array', items: { type: 'object', properties: { item_id: { type: 'string' }, qty: { type: 'number' }, meal: { type: 'string', enum: MEALS },
        set: { type: 'object', description: '목록에 없는 항목(custom)의 값 채우기·고치기. 예: ?로 남은 값을 검색으로 찾았을 때. 목록 음식에는 못 씀', properties: { name: { type: 'string' }, p: nullNum, c: nullNum, f: nullNum, k: nullNum, na: nullNum, cost: nullNum, est: { type: 'boolean', description: '추정값이면 true' }, note: { type: 'string' } } } } } } } } },
  { name: 'get_days', description: '여러 날의 식단 합계와 판정을 읽기. 비교·요약 질문에.',
    input_schema: { type: 'object', properties: { dates: { type: 'array', items: { type: 'string' } } }, required: ['dates'] } },
  { name: 'food', description: '식품 다루기. action: check(라벨 점검만, 저장 안 함) · add(새 식품 저장) · update(값·가격 변경) · alias(별칭 추가). check/add는 name, unit, per, p, c, f, k, na, 가격(price 또는 pack_price+pack_units) 필요.',
    input_schema: { type: 'object', properties: { action: { type: 'string', enum: ['check', 'add', 'update', 'alias'] }, id: { type: 'string', description: 'update·alias 대상 food_id' }, name: { type: 'string' }, unit: { type: 'string', description: 'g, ml, 개, 팩, 캔, 봉 등' }, per: { type: 'number', description: '영양값 기준량(100g이면 100, 1개면 1)' },
      p: nullNum, c: nullNum, f: nullNum, k: nullNum, na: nullNum, price: { type: ['number', 'null'], description: 'per 기준량 가격' }, pack_price: { type: 'number' }, pack_units: { type: 'number', description: '묶음 안 개수(g 음식은 총 g)' },
      pack: { type: 'string', description: '구매 단위 설명' }, cat: { type: 'string', enum: ['base', 'menu', 'soup', 'snack', 'gift'] }, dq: { type: 'number', description: '기본 먹는 양' }, note: { type: 'string' }, word: { type: 'string', description: 'alias: 사용자가 쓰는 말' }, qty: { type: 'number', description: 'alias 기본 양' } }, required: ['action'] } },
  { name: 'body', description: '체중·인바디. action: weight(date, kg, device home|inbody) · inbody(date, values, condition, standard) → 점검 결과 반환 · baseline(date: 그 인바디를 새 기준으로) · trend_skip(date, skip: 추세 계산에서 빼기/되돌리기) · delete(kind weight|inbody, date).',
    input_schema: { type: 'object', properties: { action: { type: 'string', enum: ['weight', 'inbody', 'baseline', 'trend_skip', 'delete'] }, date: { type: 'string' }, kg: { type: 'number' }, device: { type: 'string', enum: ['home', 'inbody'] }, skip: { type: 'boolean' },
      values: { type: 'object', properties: { weight: { type: 'number' }, smm: { type: 'number' }, pbf: { type: 'number' }, fat: { type: 'number' }, ffm: { type: 'number' }, water: { type: 'number' }, protein: { type: 'number' }, mineral: { type: 'number' }, bmr: { type: 'number' }, whr: { type: 'number' }, smi: { type: 'number' }, score: { type: 'number' }, visceral: { type: 'number' } } },
      condition: { type: 'string', description: '예: 오전·공복·운동 전' }, standard: { type: 'boolean', description: '오전·공복·운동 전 조건이면 true' }, kind: { type: 'string', enum: ['weight', 'inbody'] }, note: { type: 'string' } }, required: ['action'] } },
  { name: 'workout', description: 'openGym 운동 기록에 세션 하나 넣기. 사용자가 채팅으로 세트를 불러 주며 기록해 달라고 할 때만. 결과로 무엇으로 저장됐는지(resolved), 볼륨, 세트. problems가 오면 아무것도 저장되지 않은 것.',
    input_schema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD (오늘이나 지난날)' }, start: { type: 'string', description: 'HH:MM, 모르면 생략' }, durationMin: { type: 'number' }, name: { type: 'string' }, note: { type: 'string' },
      exercises: { type: 'array', items: { type: 'object', properties: { exercise: { type: 'string', description: 'openGym 운동 목록의 영어 이름이나 id' }, sets: { type: 'array', items: { type: 'object', properties: { weight: { type: 'number', description: 'kg' }, reps: { type: 'number' }, seconds: { type: 'number' }, rir: { type: 'number' }, warmup: { type: 'boolean' } } } } }, required: ['exercise', 'sets'] } },
      dry_run: { type: 'boolean', description: 'true면 저장하지 않고 미리보기' } }, required: ['date', 'exercises'] } },
  { name: 'rules', description: '판정 기준·지침 바꾸기. 사용자가 분명히 바꿔 달라고 할 때만. action: set(path, value: 숫자 기준 하나) · add_rule(text: 추가 지침 한 줄) · remove_rule(index: 0부터) · defaults(items: 매일 기본 포함 음식 전체를 이것으로) · maintenance(유지선 시작값: kcal 관찰한 평균 유지선, per_session 그때 운동 1회 소모, per_week 그때 주당 운동 횟수, end 그 기간 마지막 날. 넷 다 사용자가 말한 값으로). 결과로 바뀐 기준과 새 파생값(단백질 하한, 유지선 등)을 돌려줘.',
    input_schema: { type: 'object', properties: { action: { type: 'string', enum: ['set', 'add_rule', 'remove_rule', 'defaults', 'maintenance'] },
      path: { type: 'string', enum: RULE_PATHS }, value: { type: 'number' }, text: { type: 'string' }, index: { type: 'number' },
      kcal: { type: 'number' }, per_session: { type: 'number' }, per_week: { type: 'number' }, end: { type: 'string', description: 'YYYY-MM-DD' },
      items: { type: 'array', items: { type: 'object', properties: { food_id: { type: 'string' }, qty: { type: 'number' } }, required: ['food_id', 'qty'] } } }, required: ['action'] } },
  { name: 'import_workouts', description: '첨부한 운동 기록 파일을 openGym 운동 기록으로 가져오기. 앱이 읽는 형식은 그대로 읽고, 못 읽는 형식은 columns로 열을 알려 주면 바꿔 읽는다. 결과: 운동 횟수·세트·날짜 범위, 이름마다 무엇이 되는지(names), 목록에 없는 이름과 후보(unmatched), 예전 가져오기가 이름을 못 맞춰 남긴 기록(earlier_import). dry_run이 아니면 가져오기 화면(예전 기록이 있으면 바꿔 넣기 확인 창)을 연다: 사용자가 확인해야 들어간다.',
    input_schema: { type: 'object', properties: {
      columns: { type: 'object', description: '앱이 못 읽는 형식일 때만: 파일의 열 이름(첫 줄 그대로)', properties: { date: { type: 'string' }, exercise: { type: 'string' }, weight: { type: 'string' }, reps: { type: 'string' }, set: { type: 'string', description: '세트 번호 열' }, workout: { type: 'string', description: '세션 이름 열' }, seconds: { type: 'string' }, distance: { type: 'string' }, rpe: { type: 'string' }, notes: { type: 'string' } }, required: ['date', 'exercise'] },
      names: { type: 'object', description: '파일의 운동 이름 → openGym 목록 운동의 id(unmatched 후보의 id, 예: {"인클라인 덤벨 프레스": "0314"}). 영어 이름도 받지만 id가 정확하다', additionalProperties: { type: 'string' } },
      unit: { type: 'string', enum: ['kg', 'lb'] },
      dry_run: { type: 'boolean', description: 'true면 화면을 열지 않고 읽힌 결과만' } } } },
  { name: 'history', description: '지난 기록 읽기. kind: days(식단 요약) · weights(체중과 추세) · inbody(인바디 목록) · workouts(openGym 운동 요약). from/to(YYYY-MM-DD)로 범위.',
    input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['days', 'weights', 'inbody', 'workouts'] }, from: { type: 'string' }, to: { type: 'string' } }, required: ['kind'] } },
  { name: 'note', description: '사용자가 남겨 달라는 메모(증상, 할 일 등)를 메모 목록에 저장.',
    input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } },
]

function rulesTool(x, ctx) {
  const S = ctx.get(), St = nutriOf(S).settings
  const derivedNow = () => { const D = derivedOf(ctx.get()); return D && { proteinFloor: D.pFloor, fatFloor: D.fatFloor, deficitCap: D.cap, cutline: D.cutline } }
  if (x.action === 'set') {
    if (!RULE_PATHS.includes(x.path)) throw new Error('바꿀 수 없는 기준: ' + x.path)
    const v = n(x.value); if (v == null) throw new Error('value(숫자)가 필요해요')
    const from = getPath(St, x.path)
    ctx.update(s => { const N = draftNutri(s); const o = clone(N.settings); setPath(o, x.path, v); N.settings = o })
    ctx.effects.add('rule:' + (RULE_LABELS[x.path] || x.path) + ' ' + (from ?? '?') + ' → ' + v)
    return { path: x.path, from, to: v, derived: derivedNow() }
  }
  if (x.action === 'add_rule') {
    const text = String(x.text || '').trim().slice(0, 300); if (!text) throw new Error('text가 필요해요')
    ctx.update(s => { const N = draftNutri(s); N.settings = { ...N.settings, extraRules: [...(N.settings.extraRules || []), text] } })
    ctx.effects.add('rule:추가 지침 · ' + text)
    return { added: text, rules: (nutriOf(ctx.get()).settings.extraRules || []).length }
  }
  if (x.action === 'remove_rule') {
    const list = St.extraRules || [], i = n(x.index)
    if (i == null || i < 0 || i >= list.length) throw new Error('index를 확인해 주세요 (0~' + (list.length - 1) + ')')
    ctx.update(s => { const N = draftNutri(s); N.settings = { ...N.settings, extraRules: (N.settings.extraRules || []).filter((_, j) => j !== i) } })
    return { removed: list[i] }
  }
  if (x.action === 'maintenance') {
    const seed = { kcal: n(x.kcal), perSession: n(x.per_session), perWeek: n(x.per_week), end: validDate(x.end) }
    if (!(seed.kcal > 0) || seed.perSession == null || seed.perSession < 0 || seed.perWeek == null || seed.perWeek < 0 || seed.perWeek > 14 || !seed.end)
      throw new Error('kcal, per_session, per_week, end(YYYY-MM-DD)가 모두 필요해요')
    const before = maintSummary(S)
    ctx.update(s => { const N = draftNutri(s); N.settings = { ...N.settings, energy: { ...(N.settings.energy || {}), seed } } })
    const after = maintSummary(ctx.get())
    ctx.effects.add(`rule:유지선 시작값 · 평균 ${seed.kcal} · 운동 ${seed.perSession}×주 ${seed.perWeek}회 · ${seed.end}까지`)
    return { seed, before, after, note: after.source === 'calibrated' ? '지금은 기록으로 보정한 값을 써요. 시작값은 보정할 기록이 모자랄 때 써요.' : '보정할 기록이 쌓이기 전까지 이 시작값으로 계산해요.' }
  }
  if (x.action === 'defaults') {
    const fm = fmapOf(S), items = (x.items || []).map(it => ({ food: String(it.food_id), qty: n(it.qty) }))
    const bad = items.find(it => !fm[it.food] || !(it.qty > 0)); if (bad) throw new Error('목록에 없는 food_id이거나 양이 없어요: ' + bad.food)
    ctx.update(s => { const N = draftNutri(s); N.settings = { ...N.settings, defaults: items } })
    ctx.effects.add('rule:매일 기본 포함 · ' + (items.map(it => (fm[it.food].short || fm[it.food].name) + ' ' + it.qty + fm[it.food].unit).join(', ') || '없음'))
    return { defaults: items, derived: derivedNow(), note: '이미 저장된 날의 기록은 그대로고, 새로 시작하는 날부터 적용돼요' }
  }
  throw new Error('action을 확인해 주세요')
}

/** 도구 하나 실행. ctx: { get(): S, update(fn), date, effects: Set } */
export async function runTool(name, x, ctx) {
  x = x || {}
  const S = ctx.get()
  if (name === 'edit_day') {
    const { day, log } = applyDayEdit(S, x, ctx.date)
    ctx.update(s => putDay(s, day))
    ctx.effects.add('day:' + day.date)
    ctx.status && ctx.status('기록했어요: ' + log.join(', '))
    return compactDay(ctx.get(), day.date)
  }
  if (name === 'get_days') return (x.dates || []).slice(0, 14).map(validDate).filter(Boolean).map(d => nutriOf(S).days[d] || dayWorkouts(S, d).length ? compactDay(S, d) : { date: d, none: true })
  if (name === 'food') return foodTool(x, ctx)
  if (name === 'body') return bodyTool(x, ctx)
  if (name === 'workout') return workoutTool(x, ctx)
  if (name === 'rules') return rulesTool(x, ctx)
  if (name === 'import_workouts') {
    if (!ctx.importWorkouts) throw new Error('이 화면에서는 가져오기를 열 수 없어요')
    return ctx.importWorkouts(x)
  }
  if (name === 'history') return historyTool(x, ctx)
  if (name === 'note') {
    const text = String(x.text || '').slice(0, 500)
    ctx.update(s => { const N = draftNutri(s); N.notes = { ...(N.notes || {}), log: [...((N.notes && N.notes.log) || []), { date: ctx.date, text }] } })
    ctx.effects.add('note:' + text.slice(0, 200))
    return '저장했어요'
  }
  throw new Error('없는 도구: ' + name)
}

function foodTool(x, ctx) {
  const S = ctx.get(), St = nutriOf(S).settings, D = derivedOf(S)
  if (x.action === 'check') { const c = C.labelCheck(x, St, D); ctx.effects.add('food:' + JSON.stringify(c)); return c }
  if (x.action === 'add') {
    if (!x.name || n(x.p) == null || n(x.k) == null) throw new Error('name, p, k는 꼭 필요해요')
    const c = C.labelCheck(x, St, D)
    const foods = nutriOf(S).foods
    let id = 'u' + Math.random().toString(36).slice(2, 8); while (foods.some(f => f.id === id)) id = 'u' + Math.random().toString(36).slice(2, 8)
    const unit = String(x.unit || '개'), per = n(x.per) || (unit === 'g' || unit === 'ml' ? 100 : 1)
    const f = { id, name: String(x.name), short: String(x.name), cat: x.cat || 'menu', unit, per, p: n(x.p), c: n(x.c), f: n(x.f), k: n(x.k), na: n(x.na), price: c.price, pack: String(x.pack || ''), est: [], note: String(x.note || ''), off: false, gift: false, dq: n(x.dq) || per, added: todayISO() }
    ctx.update(s => { const N = draftNutri(s); N.foods = [...N.foods, f] })
    ctx.effects.add('food:' + JSON.stringify(c))
    return { saved: id, ...c }
  }
  if (x.action === 'update') {
    let out = null
    ctx.update(s => {
      const N = draftNutri(s), f = N.foods.find(f => f.id === x.id); if (!f) throw new Error('없는 food_id: ' + x.id)
      for (const k of ['p', 'c', 'f', 'k', 'na', 'per', 'dq']) if (x[k] !== undefined) f[k] = n(x[k])
      for (const k of ['name', 'unit', 'pack', 'note', 'cat']) if (x[k] !== undefined) f[k] = String(x[k])
      if (x.name) f.short = String(x.name)
      if (x.price !== undefined) f.price = n(x.price)
      else if (n(x.pack_price) != null && n(x.pack_units)) f.price = Math.round(n(x.pack_price) / n(x.pack_units) * f.per)
      out = { updated: f.id, price: f.price, metrics: C.foodMetrics(f, N.settings, D) }
    })
    return out
  }
  if (x.action === 'alias') {
    if (!x.word || !fmapOf(S)[x.id]) throw new Error('word와 올바른 id가 필요해요')
    ctx.update(s => { const N = draftNutri(s); N.settings = { ...N.settings, aliases: (N.settings.aliases || []).filter(a => a.w !== x.word).concat([{ w: String(x.word), food: x.id, qty: n(x.qty), note: String(x.note || '') }]) } })
    return { alias: x.word, food: x.id }
  }
  throw new Error('action을 확인해 주세요')
}

function bodyTool(x, ctx) {
  const date = validDate(x.date) || ctx.date
  if (x.action === 'weight') {
    const kg = n(x.kg); if (kg == null || kg <= 0) throw new Error('kg가 필요해요')
    const device = x.device === 'inbody' ? 'inbody' : 'home'
    ctx.update(s => { addWeight(s, { date, kg, device }) })
    const S = ctx.get(), St = nutriOf(S).settings, t = trendOf(S)
    const snap = { kind: 'weight', date, kg, device, adj: device === 'home' ? C.r2(kg - St.scaleOffset) : kg, trend: { lossWk: t.lossWk, rule: t.rule, from: t.from } }
    ctx.effects.add('weight:' + JSON.stringify(snap))
    return snap
  }
  if (x.action === 'inbody') {
    ctx.update(s => { putInbody(s, { date, values: x.values, condition: x.condition, standard: x.standard, note: x.note }) })
    const a = inbodyAnalysis(ctx.get(), date)
    ctx.effects.add('inbody:' + date)
    return { date, flags: a.flags, vsBase: a.vsBase, vsPrev: a.vsPrev, ifBaseline: a.derived && { fmi: a.derived.fmi, proteinFloor: a.derived.pFloor, fatFloor: a.derived.fatFloor, deficitCap: a.derived.cap, cutline: a.derived.cutline }, goal: a.goal }
  }
  if (x.action === 'baseline') {
    ctx.update(s => { setBaseline(s, date) })
    const D = derivedOf(ctx.get())
    ctx.effects.add('inbody:' + date)
    return { baseline: date, proteinFloor: D.pFloor, fatFloor: D.fatFloor, deficitCap: D.cap, fmi: D.fmi, cutline: D.cutline }
  }
  if (x.action === 'trend_skip') {
    ctx.update(s => setTrendSkip(s, date, x.skip !== false))
    const t = trendOf(ctx.get())
    return { date, skip: x.skip !== false, trend: { lossWk: t.lossWk, rule: t.rule, from: t.from } }
  }
  if (x.action === 'delete') {
    if (x.kind === 'weight') ctx.update(s => { removeWeightDay(s, date) })
    else if (x.kind === 'inbody') ctx.update(s => { removeInbody(s, date) })
    else throw new Error('kind를 확인해 주세요')
    return '지웠어요'
  }
  throw new Error('action을 확인해 주세요')
}

function workoutTool(x, ctx) {
  const S = ctx.get()
  const input = { date: validDate(x.date) || ctx.date, ...(x.start ? { start: x.start } : {}), ...(n(x.durationMin) ? { durationMin: n(x.durationMin) } : {}), ...(x.name ? { name: String(x.name) } : {}), ...(x.note ? { note: String(x.note) } : {}), unit: 'kg',
    exercises: (x.exercises || []).map(e => ({ exercise: e.exercise, sets: (e.sets || []).map(s => ({ ...(n(s.weight) != null ? { weight: n(s.weight) } : {}), ...(n(s.reps) != null ? { reps: n(s.reps) } : {}), ...(n(s.seconds) != null ? { seconds: n(s.seconds) } : {}), ...(n(s.rir) != null ? { rir: n(s.rir) } : {}), ...(s.warmup ? { warmup: true } : {}) })) })) }
  const built = buildLoggedWorkout(S, input, { unit: 'kg' })
  if (built.problems) return { logged: false, problems: built.problems, next: '아무것도 저장되지 않았어요. 사용자와 후보를 정하고 다시 불러.' }
  const resolved = (built.resolved || []).map(r => r.name || r.id)
  if (x.dry_run) return { logged: false, dry_run: true, resolved, preview: workoutBrief(built.workout, S) }
  const dup = findDuplicate(S, built.workout)
  if (dup) return { logged: false, duplicate: true, message: '같은 운동이 이미 기록돼 있어요' }
  let res = null
  ctx.update(s => { res = appendLoggedWorkout(s, built) })
  if (!res || !res.added) return { logged: false, message: '저장되지 않았어요' }
  ctx.effects.add('workout:' + res.workout.id)
  const b = workoutBrief(res.workout, ctx.get())
  return { logged: true, date: b.date, resolved, volume: b.vol, sets: b.sets, prs: (res.workout.prs || []).length }
}

function historyTool(x, ctx) {
  const S = ctx.get(), N = nutriOf(S)
  const from = validDate(x.from) || '0000', to = validDate(x.to) || '9999'
  const inR = d => d >= from && d <= to
  if (x.kind === 'days') return Object.keys(N.days).filter(inR).sort().slice(-31).map(d => { const c = compactDay(S, d); return { date: d, type: c.type, total: c.total, judge: c.judge } })
  if (x.kind === 'weights') { const t = trendOf(S); return { list: weightPoints(S).filter(w => inR(w.date)).map(w => `${w.date} ${w.kg}kg ${w.device}${w.trend === false ? ' 추세제외' : ''}`), trend: { lossWk: t.lossWk, rule: t.rule, from: t.from, to: t.to } } }
  if (x.kind === 'inbody') return N.inbody.filter(e => e.v && inR(e.date)).map(e => `${e.date}${e.base ? '(' + e.base + ')' : ''} ${e.cond}${e.std ? '' : '·비교제외'} 체중${e.v.weight} 체지방${e.v.fat ?? '?'} 제지방${e.v.ffm ?? '?'} 골격근${e.v.smm ?? '?'} 체수분${e.v.water ?? '?'}`)
  if (x.kind === 'workouts') return (S.workouts || []).map(w => workoutBrief(w, S)).filter(w => w.date && inR(w.date)).sort((a, b) => a.date < b.date ? -1 : 1).slice(-40).map(w => `${w.date} ${w.name || ''} 볼륨${w.vol}kg ${w.sets}세트: ` + w.ex.map(e => e.name).join(', '))
  throw new Error('kind를 확인해 주세요')
}

/* ---------------- 대화 카드 ---------------- */

export function buildCards(S, effects) {
  const cards = [], seen = new Set()
  for (const e of effects) {
    if (seen.has(e)) continue; seen.add(e)
    const i = e.indexOf(':'), k = e.slice(0, i), v = e.slice(i + 1)
    if (k === 'day') cards.push(daySnapshot(S, v))
    else if (k === 'inbody') { const a = inbodyAnalysis(S, v); if (a) cards.push({ kind: 'inbody', a }) }
    else if (k === 'workout') { const w = (S.workouts || []).find(w => w.id === v); if (w) cards.push({ kind: 'workout', w: workoutBrief(w, S) }) }
    else if (k === 'food') cards.push({ kind: 'food', c: JSON.parse(v) })
    else if (k === 'weight') cards.push(JSON.parse(v))
    else if (k === 'note') cards.push({ kind: 'note', text: '메모 저장: ' + v })
    else if (k === 'rule') cards.push({ kind: 'note', text: '기준 바꿈: ' + v })
  }
  return cards
}

/* ---------------- 사진: lib/nutri/photos.js (열기·줄이기·이 폰에 저장) ---------------- */

/* ---------------- 사용량 ---------------- */

export function costOf(model, u) {
  const p = PRICES[model]; if (!p || !u) return null
  return ((u.input_tokens || 0) * p.in + (u.output_tokens || 0) * p.out + (u.cache_creation_input_tokens || 0) * p.cw + (u.cache_read_input_tokens || 0) * p.cr) / 1e6
}
/** 이번 응답의 사용량을 S.nutri.usage['YYYY-MM']에 더함 (store.update 안에서). */
export function addUsage(s, model, u, { message = false, date = todayISO() } = {}) {
  const N = draftNutri(s), m = date.slice(0, 7)
  const cur = N.usage[m] || { calls: 0, msgs: 0, in: 0, out: 0, cw: 0, cr: 0, searches: 0, cost: 0, days: {} }
  cur.calls++
  if (message) { cur.msgs++; cur.days = { ...(cur.days || {}), [date]: ((cur.days || {})[date] || 0) + 1 } }
  cur.in += u.input_tokens || 0; cur.out += u.output_tokens || 0
  cur.cw += u.cache_creation_input_tokens || 0; cur.cr += u.cache_read_input_tokens || 0
  cur.searches += (u.server_tool_use && u.server_tool_use.web_search_requests) || 0
  const c = costOf(model, u); if (c != null) cur.cost = Math.round((cur.cost + c) * 10000) / 10000
  N.usage = { ...N.usage, [m]: cur }
}
export const messagesToday = (S, date = todayISO()) => ((nutriOf(S).usage[date.slice(0, 7)] || {}).days || {})[date] || 0

/* ---------------- 보내기 ---------------- */

export class ClaudeError extends Error {
  constructor(code, message, status) { super(message || code); this.code = code; this.status = status }
}
export const ERR_KO = {
  no_key: 'Claude API 키가 없어요. 기준 탭 → Claude에서 키를 넣어 주세요.',
  auth: 'API 키가 맞지 않아요. 기준 탭 → Claude에서 키를 다시 넣어 주세요.',
  credit: 'API 크레딧이 없어요. Claude 설정 → 결제(Billing)에서 Max 월 크레딧이 연결됐는지, Console 잔액을 확인해 주세요.',
  rate: '요청이 잠깐 많아요. 조금 뒤에 다시 보내 주세요.',
  overloaded: 'Claude 서버가 바빠요. 조금 뒤에 다시 보내 주세요.',
  network: '연결이 끊겨 답을 받지 못했어요(세 번 보내 봄). 인터넷 연결을 확인하고 다시 보내 주세요.',
  cancelled: '멈췄어요.',
  daily: '오늘 대화 한도에 닿았어요. 기준 탭 → Claude에서 하루 한도를 바꿀 수 있어요.',
  bad_request: '요청을 보내지 못했어요.',
  refusal: 'Claude가 이 요청에는 답하지 않았어요. 표현을 바꿔 주세요.',
}

// 연결이 끊기거나 서버가 잠깐 바쁘면 기다렸다 다시 보낸다. 답이 오기 전에는 폰에서 바뀐 것이 없어 다시 보내도 안전하다.
export const RETRY = { waits: [1500, 4000] }
const RETRY_CODES = ['network', 'overloaded']
function waitFor(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new ClaudeError('cancelled'))
    const t = setTimeout(resolve, ms)
    if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(new ClaudeError('cancelled')) }, { once: true })
  })
}
async function callApi(key, body, signal, onRetry) {
  for (let attempt = 0; ; attempt++) {
    try { return await callOnce(key, body, signal) } catch (e) {
      if (!(e instanceof ClaudeError) || !RETRY_CODES.includes(e.code) || attempt >= RETRY.waits.length) throw e
      onRetry && onRetry(attempt + 1, e)
      await waitFor(RETRY.waits[attempt], signal)
    }
  }
}
async function callOnce(key, body, signal) {
  let res
  try {
    res = await nativeFetch(API_URL, { method: 'POST', signal, body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': API_VERSION, 'anthropic-dangerous-direct-browser-access': 'true' } })
  } catch (e) {
    if (e && e.name === 'AbortError') throw new ClaudeError('cancelled')
    throw new ClaudeError('network', String(e && e.message || e))
  }
  const text = await res.text()
  let data = null; try { data = JSON.parse(text) } catch { /* not JSON */ }
  if (res.ok && data) return data
  const msg = (data && data.error && data.error.message) || text.slice(0, 300)
  const st = res.status
  if (st === 401 || st === 403) throw new ClaudeError('auth', msg, st)
  if (st === 429) throw new ClaudeError('rate', msg, st)
  if (st === 529 || st === 503 || st === 500) throw new ClaudeError('overloaded', msg, st)
  if (/credit balance|billing|credits/i.test(msg)) throw new ClaudeError('credit', msg, st)
  throw new ClaudeError('bad_request', msg, st)
}

/**
 * 메시지 하나를 보내고 도구를 다 돌린 뒤 답을 돌려준다.
 * opts: { key, S0, get, update, date, text, image, history: [{ role, content }], signal, status(text) }
 * → { text, cards, model, sources }
 */
export async function ask({ key, get, update, date, text, image, attachment, importWorkouts, history = [], signal, status }) {
  const S = get(), St = nutriOf(S).settings
  if (!St) throw new ClaudeError('bad_request', '기준 데이터가 없어요. 기준 탭에서 기록 파일을 가져와 주세요.')
  const cap = Number(St.claudeDaily ?? 80)
  if (cap > 0 && messagesToday(S) >= cap) throw new ClaudeError('daily')
  const seen = history.some(h => Array.isArray(h.content) && h.content.some(b => b && b.type === 'image'))
  const model = pickModel(St.model, text, (Array.isArray(image) ? image.length > 0 : !!image) || !!attachment || seen)
  const web = St.webSearch !== false
  const system = [
    { type: 'text', text: stableRules(S), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: liveContext(S, date) },
  ]
  const tools = [...TOOL_DEFS, ...(web ? [webSearchTool(model)] : [])]
  const doc = attachment && attachment.kind === 'pdf'
    ? [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: attachment.data }, title: attachment.name }]
    : attachment && attachment.kind === 'text'
      ? [{ type: 'document', source: { type: 'text', media_type: 'text/plain', data: attachment.digest }, title: attachment.name }]
      : []
  // image: 사진 한 장 { media_type, data } 또는 긴 사진을 나눈 조각들 [..]
  const imgs = !image ? [] : Array.isArray(image) ? image : [image]
  const userContent = [
    ...imgs.map(imageBlock),
    ...doc,
    { type: 'text', text: (text || (attachment ? '이 파일 봐 줘' : '사진을 봐 줘'))
      + (imgs.length ? `\n\n(사진 첨부${imgs.length > 1 ? `: 세로로 긴 사진 한 장을 위에서부터 ${imgs.length}조각으로 나눠 보냄, 조각끼리 조금 겹치니 겹친 줄은 한 번만 세기` : ''}. 영양성분 라벨이나 인바디 결과지일 수 있어요. 숫자를 정확히 읽어 주세요.)` : '')
      + (attachment ? `\n\n(파일 첨부: ${attachment.name}${attachment.kind === 'text' ? `, ${attachment.lines}줄. 위 문서는 앞부분과 열별 값 목록이고, 전체는 앱이 갖고 있어 import_workouts가 모든 줄을 써.` : ''})` : '') },
  ]
  const messages = [...history, { role: 'user', content: userContent }]
  const effects = new Set()
  const ctx = { get, update, date, effects, status, importWorkouts }
  const texts = [], sources = []
  let first = true
  try {
  for (let turn = 0; turn < 10; turn++) {
    const data = await callApi(key, { model, max_tokens: 2048, system, tools, messages }, signal,
      (n, e) => status && status((e.code === 'network' ? '연결이 끊겨 다시 보내는 중' : '서버가 바빠 다시 보내는 중') + ` (${n + 1}번째)…`))
    update(s => addUsage(s, model, data.usage || {}, { message: first, date: todayISO() })); first = false
    const blocks = data.content || []
    for (const b of blocks) {
      if (b.type === 'text' && b.text) {
        texts.push(b.text)
        for (const c of b.citations || []) if (c && c.url && !sources.some(s => s.url === c.url)) sources.push({ url: c.url, title: c.title || c.url })
      }
    }
    messages.push({ role: 'assistant', content: blocks })
    if (data.stop_reason === 'refusal') throw new ClaudeError('refusal')
    if (data.stop_reason === 'pause_turn') { status && status('찾아보는 중…'); continue }
    if (data.stop_reason !== 'tool_use') return { text: texts.join('\n\n').trim(), cards: buildCards(get(), effects), model, sources, truncated: data.stop_reason === 'max_tokens' }
    const results = []
    for (const b of blocks.filter(b => b.type === 'tool_use')) {
      status && status({ edit_day: '식단 기록 중…', food: '식품 확인 중…', body: '몸 기록 중…', workout: '운동 기록 중…', history: '지난 기록 보는 중…', get_days: '지난 기록 보는 중…', note: '메모 중…', rules: '기준 바꾸는 중…', import_workouts: '운동 기록 파일 읽는 중…' }[b.name] || '도구 쓰는 중…')
      try {
        const out = await runTool(b.name, b.input, ctx)
        results.push({ type: 'tool_result', tool_use_id: b.id, content: typeof out === 'string' ? out : JSON.stringify(out) })
      } catch (e) {
        results.push({ type: 'tool_result', tool_use_id: b.id, content: String((e && e.message) || e), is_error: true })
      }
    }
    messages.push({ role: 'user', content: results })
  }
  } catch (e) {
    // 중간에 멈춰도 이미 저장된 기록은 카드로 보여준다
    const err = e instanceof ClaudeError ? e : new ClaudeError('bad_request', String((e && e.message) || e))
    err.cards = buildCards(get(), effects); err.partial = texts.join('\n\n').trim()
    throw err
  }
  return { text: texts.join('\n\n').trim() || '도구를 너무 많이 써서 멈췄어요. 다시 말해 주세요.', cards: buildCards(get(), effects), model, sources }
}

const HIST = 12
const blocksOf = c => (typeof c === 'string' ? [{ type: 'text', text: c }] : c)
const imageBlock = im => ({ type: 'image', source: { type: 'base64', media_type: im.media_type, data: im.data } })
/**
 * 이 날짜 대화에서 API에 보낼 앞선 대화(최근 12개). 글자만 보내되, photos(사진 id → 사진 한 장 또는 조각들)에
 * 있는 사진은 그 메시지에 다시 붙인다: 사진을 보낸 뒤 이어서 묻는 말에도 Claude가 사진을 본다.
 */
export function historyFor(msgs, photos = null) {
  const hist = (msgs || []).filter(m => m.r === 'u' || m.r === 'a').slice(-HIST).map(m => {
    const text = (m.t || '').slice(0, 2000) || (m.img ? '(사진)' : '(빈 메시지)')
    const got = m.r === 'u' && typeof m.img === 'string' && photos ? photos.get(m.img) : null
    const imgs = !got ? [] : Array.isArray(got) ? got : [got]
    return { role: m.r === 'u' ? 'user' : 'assistant', content: imgs.length ? [...imgs.map(imageBlock), { type: 'text', text }] : text }
  })
  while (hist.length && hist[0].role === 'assistant') hist.shift()
  // 같은 역할이 이어지면 합친다 (API는 번갈아 오기를 바란다)
  const out = []
  for (const h of hist) {
    const last = out[out.length - 1]
    if (!last || last.role !== h.role) { out.push({ ...h }); continue }
    if (typeof last.content === 'string' && typeof h.content === 'string') last.content += '\n\n' + h.content
    else last.content = [...blocksOf(last.content), ...blocksOf(h.content)]
  }
  while (out.length && out[out.length - 1].role === 'user') out.pop()
  return out
}
/** 앞선 대화(최근 12개)에서 다시 보낼 사진 id, 최근 것부터 n개 */
export function photoIdsFor(msgs, n = 2) {
  return (msgs || []).filter(m => m.r === 'u' || m.r === 'a').slice(-HIST).filter(m => m.r === 'u' && typeof m.img === 'string').map(m => m.img).reverse().slice(0, n)
}
/** 남아 있는 모든 대화의 사진 id (지난 사진 정리용) */
export function chatPhotoIds(S) {
  const out = []
  for (const day of Object.values(nutriOf(S).chat || {})) for (const m of (day && day.msgs) || []) if (m && typeof m.img === 'string') out.push(m.img)
  return out
}

/** 대화 저장 (store.update 안에서). */
export function putChat(s, date, msgs) {
  const N = draftNutri(s)
  N.chat = trimChat({ ...N.chat, [date]: { msgs } })
}
export const chatOf = (S, date) => ((nutriOf(S).chat || {})[date] || {}).msgs || []
export { HOW_KO, TYPE_KO, SYM, summarizeDay, clone }
