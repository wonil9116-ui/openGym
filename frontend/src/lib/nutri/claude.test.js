import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as NS from './state.js'
import { ask, pickModel, webSearchTool, MODELS, RETRY, ClaudeError } from './claude.js'

// 지어낸 기준값: 요청이 어떻게 나가는지만 본다.
const settings = {
  height: 170, kcal: { workout: 1450, rest: 1250 }, maint: { workout: 1700, rest: 1500 },
  protein: { mult: 2.3, top: 125, upperMult: 3.1, estErr: 0.1 }, fat: { target: 32, floorMult: 0.5, estErr: 0.1 },
  sodium: { max: 2000, unknownWarn: 500, caution: 670 }, kcalTol: 50, deficitPerKgFat: 48, kcalPerKgFat: 7000,
  bmr: { a: 370, b: 21.6 }, lossRate: [0.19, 0.23], scaleOffset: 0, trend: { days: 28, low: 0.2, high: 0.4 },
  volumeRef: 8000, labelTol: 0.1, defaults: [], aliases: [], goals: [], claudeDaily: 0,
}
function profile(extra = {}) {
  const S = { unit: 'kg', bodyweight: [], workouts: [], routines: [], week: {}, dayPlan: {}, queue: { ids: [] } }
  NS.importNutri(S, { kind: 'opengym-nutri', v: 1, settings: { ...settings, ...extra }, foods: [], days: [] })
  return S
}
const reply = text => ({ ok: true, status: 200, text: async () => JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }) })
const dropped = () => Promise.reject(new TypeError('Failed to fetch'))
function run(S, text, fetchMock, extra = {}) {
  vi.stubGlobal('fetch', fetchMock)
  const status = vi.fn()
  const p = ask({ key: 'sk-ant-test', get: () => S, update: f => { f(S) }, date: '2026-12-08', text, status, ...extra })
  return { p, status }
}
const sent = (fetchMock, i = 0) => JSON.parse(fetchMock.mock.calls[i][1].body)

describe('Claude in the diet tab', () => {
  const waits = RETRY.waits
  beforeEach(() => { RETRY.waits = [1, 1] })
  afterEach(() => { RETRY.waits = waits; vi.unstubAllGlobals() })

  it('sends eating-out meals and search requests to Sonnet, plain records to Haiku', () => {
    expect(pickModel('auto', '점심에 식당에서 닭곰탕 먹었어')).toBe(MODELS.sonnet)
    expect(pickModel('auto', '저녁은 배달 짜장면')).toBe(MODELS.sonnet)
    expect(pickModel('auto', '검색해서 하나 넣어')).toBe(MODELS.sonnet)
    expect(pickModel('auto', '점심에 현미밥 함박 먹었어')).toBe(MODELS.haiku)
  })
  it('lets Claude call web search directly, without the slower code-run filtering', () => {
    expect(webSearchTool(MODELS.sonnet)).toEqual({ type: 'web_search_20260209', name: 'web_search', max_uses: 3, allowed_callers: ['direct'] })
    expect(webSearchTool('claude-haiku-4-5')).toEqual({ type: 'web_search_20250305', name: 'web_search', max_uses: 3 })
  })
  it('tells Claude to look a dish up before asking, and to fill a ? item in place', async () => {
    const f = vi.fn(async () => reply('네'))
    await run(profile(), '점심에 식당 닭곰탕', f).p
    const body = sent(f), rules = body.system[0].text
    expect(rules).toContain('사용자에게 묻기 전에 먼저 웹 검색')
    expect(rules).toContain('change의 set으로 채워')
    expect(body.tools.find(t => t.name === 'web_search')).toMatchObject({ allowed_callers: ['direct'] })
    const g = vi.fn(async () => reply('네'))
    await run(profile({ webSearch: false }), '점심에 식당 닭곰탕', g).p
    expect(sent(g).system[0].text).not.toContain('먼저 웹 검색')
    expect(sent(g).tools.some(t => t.name === 'web_search')).toBe(false)
  })
  it('sends again when the connection drops, and says so while it waits', async () => {
    const f = vi.fn().mockImplementationOnce(dropped).mockImplementationOnce(dropped).mockImplementation(async () => reply('찾았어요'))
    const { p, status } = run(profile(), '검색해서 넣어', f)
    const out = await p
    expect(out.text).toBe('찾았어요')
    expect(f).toHaveBeenCalledTimes(3)
    expect(sent(f, 2)).toEqual(sent(f, 0))
    expect(status.mock.calls.map(c => c[0])).toEqual(['연결이 끊겨 다시 보내는 중 (2번째)…', '연결이 끊겨 다시 보내는 중 (3번째)…'])
  })
  it('gives up after three tries with the reason, and does not resend a request the API refused', async () => {
    const f = vi.fn(dropped)
    const err = await run(profile(), '검색해서 넣어', f).p.catch(e => e)
    expect(err).toBeInstanceOf(ClaudeError)
    expect(err.code).toBe('network')
    expect(err.message).toContain('Failed to fetch')
    expect(f).toHaveBeenCalledTimes(3)
    const g = vi.fn(async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'bad tool' } }) }))
    const bad = await run(profile(), '안녕', g).p.catch(e => e)
    expect(bad.code).toBe('bad_request')
    expect(g).toHaveBeenCalledTimes(1)
  })
  it('stops waiting to resend when the person cancels', async () => {
    RETRY.waits = [60000, 60000]
    const ac = new AbortController()
    const f = vi.fn(dropped)
    const { p, status } = run(profile(), '검색해서 넣어', f, { signal: ac.signal })
    await vi.waitFor(() => expect(status).toHaveBeenCalled())
    ac.abort()
    const err = await p.catch(e => e)
    expect(err.code).toBe('cancelled')
    expect(f).toHaveBeenCalledTimes(1)
  })
})

describe('filling values into an item already in the day', () => {
  it('sets the values of an item that is not from the food list, and refuses one that is', () => {
    const S = profile()
    NS.importNutri(S, { kind: 'opengym-nutri', v: 1, foods: [{ id: 'rice', name: '현미밥', unit: '개', per: 1, p: 3, c: 47, f: 1, k: 195, na: 5, price: 998, est: [] }], days: [] })
    let { day } = NS.applyDayEdit(S, { add: [{ meal: '점심', custom: { name: '식당 닭곰탕 1그릇', cost: 12000 } }, { meal: '점심', food_id: 'rice' }] }, '2026-12-08')
    NS.putDay(S, day)
    const soup = day.items.find(i => !i.food)
    expect(soup.k).toBeNull()
    day = NS.applyDayEdit(S, { change: [{ item_id: soup.id, set: { p: 30.04, c: 8, f: 12, k: 290, na: 1650.4, est: true, note: '식약처 외식 1인분' } }] }, '2026-12-08').day
    const now = day.items.find(i => i.id === soup.id)
    expect(now).toMatchObject({ name: '식당 닭곰탕 1그릇', p: 30, c: 8, f: 12, k: 290, na: 1650, cost: 12000, est: ['p', 'c', 'f', 'k', 'na'], note: '식약처 외식 1인분' })
    NS.putDay(S, day)
    expect(NS.summarizeDay(S, '2026-12-08', '2026-12-08').tot.k).toBe(290 + 195)
    const rice = day.items.find(i => i.food === 'rice')
    expect(() => NS.applyDayEdit(S, { change: [{ item_id: rice.id, set: { k: 100 } }] }, '2026-12-08')).toThrow(/food update/)
  })
})
