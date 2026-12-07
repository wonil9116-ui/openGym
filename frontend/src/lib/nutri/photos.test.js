import { describe, it, expect } from 'vitest'
import { historyFor, photoIdsFor, chatPhotoIds } from './claude.js'
import { putPhoto, getPhoto, peekPhoto, prunePhotos, newPhotoId, tilePlan, sniffType, fullOf, storePhoto, FULL_PX, TILE_AREA, MAX_TILES } from './photos.js'

// 지어낸 대화: 사진 메시지에는 사진 id만 있고, 사진은 이 폰의 저장소에 있다.
const msgs = [
  { r: 'u', t: '', ts: 1, img: 'ph1' },
  { r: 'a', t: '라벨을 읽었어요.', ts: 2 },
  { r: 'u', t: '이거 두 개 먹으면?', ts: 3 },
  { r: 'a', t: '두 개면 240kcal예요.', ts: 4 },
  { r: 'u', t: '고마워', ts: 5 },
]
const pic = { media_type: 'image/jpeg', data: 'AAAA' }

describe('photos in the conversation', () => {
  it('sends an earlier photo again with the message it came in, so a follow-up question still sees it', () => {
    const h = historyFor(msgs.slice(0, 4), new Map([['ph1', pic]]))
    expect(h[0]).toEqual({ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } }, { type: 'text', text: '(사진)' }] })
    expect(h.map(x => x.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  })
  it('falls back to text when the photo is not on this phone, and never ends on the user', () => {
    const h = historyFor(msgs, null)
    expect(h[0]).toEqual({ role: 'user', content: '(사진)' })
    expect(h[h.length - 1].role).toBe('assistant')
  })
  it('merges two user turns in a row even when one carries a photo', () => {
    const h = historyFor([{ r: 'u', t: '봐 줘', img: 'ph1' }, { r: 'u', t: '그리고 이것도' }, { r: 'a', t: '네' }], new Map([['ph1', pic]]))
    expect(h).toHaveLength(2)
    expect(h[0].content.map(b => b.type)).toEqual(['image', 'text', 'text'])
  })
  it('picks the latest photos to send again and lists every photo still in the chats', () => {
    expect(photoIdsFor([...msgs, { r: 'u', t: '', img: 'ph2' }, { r: 'u', t: '', img: true }], 2)).toEqual(['ph2', 'ph1'])
    const S = { nutri: { chat: { '2026-03-01': { msgs }, '2026-03-02': { msgs: [{ r: 'u', img: 'ph9' }, { r: 'u', img: true }] } } } }
    expect(chatPhotoIds(S).sort()).toEqual(['ph1', 'ph9'])
  })
  it('keeps photos in memory when the phone storage is not there, and forgets the ones no chat holds', async () => {
    const a = newPhotoId(), b = newPhotoId()
    expect(a).not.toBe(b)
    await putPhoto(a, { thumb: 'data:image/jpeg;base64,x', full: pic, date: '2026-03-01', ts: 1 })
    await putPhoto(b, { thumb: 'data:image/jpeg;base64,y', full: pic, date: '2026-03-01', ts: 2 })
    expect(peekPhoto(a).thumb).toBe('data:image/jpeg;base64,x')
    await prunePhotos([a], '2026-03-02')
    expect(await getPhoto(a)).not.toBeNull()
    expect(await getPhoto(b)).toBeNull()
  })
})

describe('tall screenshots', () => {
  it('keeps an ordinary photo as one image', () => {
    expect(tilePlan(4000, 3000)).toBeNull()
    expect(tilePlan(800, 1200)).toBeNull()
  })
  it('splits a tall table into overlapping slices at full width, each small enough for Claude to read as is', () => {
    const p = tilePlan(800, 2340)
    expect(p.s).toBe(1)
    expect(p.W).toBe(800)
    expect(p.ys).toHaveLength(2)
    expect(p.W * p.T).toBeLessThanOrEqual(TILE_AREA)
    expect(p.ys[0]).toBe(0)
    expect(p.ys[1] + p.T).toBe(2340)            // 끝까지 덮는다
    expect(p.ys[0] + p.T - p.ys[1]).toBeGreaterThanOrEqual(48)   // 경계는 겹친다
  })
  it('scales a very long capture down until it fits in four slices', () => {
    const p = tilePlan(1080, 8000)
    expect(p.ys.length).toBeLessThanOrEqual(MAX_TILES)
    expect(p.T).toBeLessThanOrEqual(FULL_PX)
    expect(p.s).toBeLessThan(1)
    const H = Math.round(8000 * p.s)
    expect(p.ys[p.ys.length - 1] + p.T).toBe(H)
    for (let i = 1; i < p.ys.length; i++) expect(p.ys[i - 1] + p.T).toBeGreaterThan(p.ys[i])
  })
  it('tells the formats the API takes from the first bytes', () => {
    expect(sniffType([0xff, 0xd8, 0xff, 0xe0])).toBe('image/jpeg')
    expect(sniffType([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])).toBe('image/png')
    expect(sniffType([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])).toBe('image/webp')
    expect(sniffType([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])).toBeNull()   // HEIC
  })
  it('sends every slice of an earlier tall photo again with a follow-up, and reads older one-image records', async () => {
    const slices = [{ media_type: 'image/jpeg', data: 'A' }, { media_type: 'image/jpeg', data: 'B' }]
    const h = historyFor([{ r: 'u', t: '', img: 'ph7' }, { r: 'a', t: '읽었어요' }], new Map([['ph7', slices]]))
    expect(h[0].content.map(b => b.type)).toEqual(['image', 'image', 'text'])
    expect(fullOf({ full: pic })).toEqual([pic])
    expect(fullOf({ full: null, thumb: 'x' })).toEqual([])
    const { id, full } = await storePhoto({ full: slices, thumb: 'data:image/jpeg;base64,t', view: 'data:image/jpeg;base64,v' }, '2026-03-01')
    expect(full).toBe(slices)
    expect((await getPhoto(id)).view).toBe('data:image/jpeg;base64,v')
    await expect(storePhoto({ full: [] }, '2026-03-01')).rejects.toThrow()
  })
})
