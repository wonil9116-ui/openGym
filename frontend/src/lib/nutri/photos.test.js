import { describe, it, expect } from 'vitest'
import { historyFor, photoIdsFor, chatPhotoIds } from './claude.js'
import { putPhoto, getPhoto, peekPhoto, prunePhotos, newPhotoId } from './photos.js'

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
