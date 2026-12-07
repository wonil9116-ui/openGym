// AI 탭 대화에 붙인 사진. 말풍선에 보일 작은 사본과, 그날 뒤이은 질문에 Claude에게 다시 보낼 사본을
// 이 폰의 IndexedDB에 둔다. S(백업·동기화·내보내기)에는 사진 id만 들어간다: 사진은 크고, 대화 기록은
// 45일씩 남으니까. IndexedDB를 못 쓰면(테스트 등) 이번 실행 동안만 메모리에 둔다.
//
// 기록: { thumb: 'data:image/jpeg;base64,…'(긴 변 480px), full: { media_type, data }(API로 보낸 긴 변
// 1568px JPEG) | null, date, ts }. 다시 보낼 사본(full)은 하루가 지나면 지우고 작은 사본만 남긴다.

const DB_NAME = 'opengym-diet', STORE = 'photos'
export const THUMB_PX = 480, FULL_PX = 1568
const mem = new Map()
let dbp = null

export const newPhotoId = () => 'ph' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

function openDb() {
  if (dbp) return dbp
  dbp = new Promise(res => {
    try {
      if (typeof indexedDB === 'undefined' || !indexedDB) { res(null); return }
      const rq = indexedDB.open(DB_NAME, 1)
      rq.onupgradeneeded = () => { const d = rq.result; if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE) }
      rq.onsuccess = () => res(rq.result)
      rq.onerror = () => res(null)
      rq.onblocked = () => res(null)
    } catch { res(null) }
  })
  return dbp
}

/** 한 번의 거래: fn(store)가 돌려준 요청의 결과 (실패하면 null) */
async function run(mode, fn) {
  const db = await openDb()
  if (!db) return null
  return new Promise(res => {
    try {
      const tx = db.transaction(STORE, mode)
      const rq = fn(tx.objectStore(STORE))
      tx.oncomplete = () => res(rq ? rq.result ?? null : true)
      tx.onerror = () => res(null)
      tx.onabort = () => res(null)
    } catch { res(null) }
  })
}

/** 이번 실행에서 이미 읽은 사진: 말풍선이 처음부터 그림을 그리게 */
export const peekPhoto = id => mem.get(id) || null

export async function putPhoto(id, rec) {
  mem.set(id, rec)
  await run('readwrite', st => st.put(rec, id))
  return rec
}

export async function getPhoto(id) {
  if (!id || typeof id !== 'string') return null
  if (mem.has(id)) return mem.get(id)
  const rec = await run('readonly', st => st.get(id))
  if (rec) mem.set(id, rec)
  return rec || null
}

/**
 * 대화에 남은 사진만 두고 지운다. 하루가 지난 사진은 다시 보낼 사본을 빼고 작은 사본만.
 * keep: 대화에 있는 사진 id들, today: 'YYYY-MM-DD'
 */
export async function prunePhotos(keep, today) {
  const keepSet = new Set(keep)
  for (const id of [...mem.keys()]) if (!keepSet.has(id)) mem.delete(id)
  const db = await openDb()
  if (!db) return
  await new Promise(res => {
    try {
      const tx = db.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE)
      const cur = st.openCursor()
      cur.onsuccess = () => {
        const c = cur.result
        if (!c) return
        const id = String(c.key), rec = c.value
        if (!keepSet.has(id)) c.delete()
        else if (rec && rec.full && rec.date && rec.date < today) { const slim = { ...rec, full: null }; c.update(slim); mem.set(id, slim) }
        c.continue()
      }
      tx.oncomplete = () => res()
      tx.onerror = () => res()
      tx.onabort = () => res()
    } catch { res() }
  })
}

const loadImage = url => new Promise((res, rej) => {
  const im = new Image()
  im.onload = () => res(im)
  im.onerror = () => rej(new Error('사진을 열지 못했어요. HEIC 같은 형식이면 JPG로 바꿔서 붙여 주세요.'))
  im.src = url
})
function drawJpeg(img, max, quality) {
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale))
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h
  cv.getContext('2d').drawImage(img, 0, 0, w, h)
  return cv.toDataURL('image/jpeg', quality)
}

/** 사진 파일 하나 → API로 보낼 사본(긴 변 1568px)과 말풍선용 작은 사본(480px), 한 번만 열어서 */
export async function photoCopies(file) {
  const url = URL.createObjectURL(file)
  try {
    const img = await loadImage(url)
    const full = drawJpeg(img, FULL_PX, 0.85)
    return { full: { media_type: 'image/jpeg', data: full.split(',')[1] || '' }, thumb: drawJpeg(img, THUMB_PX, 0.8) }
  } finally { URL.revokeObjectURL(url) }
}

/** 사진을 열어 저장하고 { id, full }을 돌려준다 */
export async function savePhoto(file, date) {
  const { full, thumb } = await photoCopies(file)
  if (!full.data) throw new Error('사진을 열지 못했어요')
  const id = newPhotoId()
  await putPhoto(id, { thumb, full, date, ts: Date.now() })
  return { id, full }
}
