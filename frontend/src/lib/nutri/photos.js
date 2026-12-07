// AI 탭 대화에 붙인 사진. 말풍선에 보일 작은 사본과, 그날 뒤이은 질문에 Claude에게 다시 보낼 사본을
// 이 폰의 IndexedDB에 둔다. S(백업·동기화·내보내기)에는 사진 id만 들어간다: 사진은 크고, 대화 기록은
// 45일씩 남으니까. IndexedDB를 못 쓰면(테스트 등) 이번 실행 동안만 메모리에 둔다.
//
// 기록: { thumb: 'data:…'(말풍선용, 480×960 안), view: 'data:…'(크게 보기, 너비 1080 안) | null,
// full: [{ media_type, data }](API로 보낸 사본, 긴 사진은 여러 조각) | null, date, ts }.
// 다시 보낼 사본(full)과 크게 보기(view)는 하루가 지나면 지우고 작은 사본만 남긴다.
//
// 사진은 고르자마자 한 번만 읽는다(readPicked): 안드로이드에서는 고른 파일을 나중에 다시 읽으면 실패할 때가
// 있다(미리 보기는 되는데 보낼 때 '사진을 열지 못했어요'). 그래서 고를 때 사본을 다 만들어 두고, 보낼 때는
// 파일을 다시 열지 않는다.

const DB_NAME = 'opengym-diet', STORE = 'photos'
export const FULL_PX = 1568          // Claude가 줄이지 않고 읽는 긴 변
export const TILE_AREA = 1150000     // 조각 하나의 화소 수: Claude가 줄이지 않는 크기(약 115만)
export const MAX_TILES = 4
const OVERLAP = 48                   // 조각 경계에 걸린 줄이 한쪽에는 온전히 보이게
const THUMB_BOX = [480, 960], VIEW_BOX = [1080, 4320]
const RAW_MAX = 5 * 1024 * 1024      // 그대로 보낼 수 있는 사진 크기 (API 한 장 5MB)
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
        else if (rec && (rec.full || rec.view) && rec.date && rec.date < today) { const slim = { ...rec, full: null, view: null }; c.update(slim); mem.set(id, slim) }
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
  im.onload = () => (im.naturalWidth > 0 ? res(im) : rej(new Error('empty')))
  im.onerror = () => rej(new Error('decode'))
  im.src = url
})

/** w×h를 box[0]×box[1] 안에 (키우지는 않음) */
const fit = (w, h, [bw, bh]) => { const s = Math.min(1, bw / w, bh / h); return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))] }

/**
 * 세로로 긴 사진(표 캡처 등)을 나누는 계획. 너비를 살려 위에서부터 겹치는 조각 n개(최대 4)로:
 * { s(배율), W, T(조각 높이), ys(조각 위치, 줄인 좌표) }. 한 장이면 되면 null.
 */
export function tilePlan(w, h) {
  if (!(w > 0 && h > 0) || h / w <= 1.6) return null
  let s = Math.min(1, FULL_PX / w)
  for (let i = 0; i < 60; i++) {
    const W = Math.round(w * s), H = Math.round(h * s)
    const T = Math.min(FULL_PX, Math.floor(TILE_AREA / W))
    if (H <= T) return null
    const n = Math.ceil((H - OVERLAP) / (T - OVERLAP))
    if (n <= MAX_TILES) {
      const step = (H - T) / (n - 1)
      return { s, W, T, ys: Array.from({ length: n }, (_, k) => Math.round(k * step)) }
    }
    s *= 0.9
  }
  return null
}

function canvas(w, h) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; return cv }
const jpeg = (cv, q) => cv.toDataURL('image/jpeg', q)
const b64of = url => String(url).split(',')[1] || ''

/** 열린 사진 → API 사본(한 장, 또는 긴 사진이면 조각들), 말풍선 사본, 크게 보기 사본 */
export function copiesOf(img) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height
  const plan = tilePlan(w, h)
  const full = []
  if (plan) {
    for (const y of plan.ys) {
      const cv = canvas(plan.W, plan.T)
      cv.getContext('2d').drawImage(img, 0, y / plan.s, w, plan.T / plan.s, 0, 0, plan.W, plan.T)
      full.push({ media_type: 'image/jpeg', data: b64of(jpeg(cv, 0.88)) })
    }
  } else {
    const [fw, fh] = fit(w, h, [FULL_PX, FULL_PX])
    const cv = canvas(fw, fh); cv.getContext('2d').drawImage(img, 0, 0, fw, fh)
    full.push({ media_type: 'image/jpeg', data: b64of(jpeg(cv, 0.85)) })
  }
  const draw = (box, q) => { const [a, b] = fit(w, h, box); const cv = canvas(a, b); cv.getContext('2d').drawImage(img, 0, 0, a, b); return jpeg(cv, q) }
  return { full, thumb: draw(THUMB_BOX, 0.8), view: draw(VIEW_BOX, 0.82), w, h }
}

/** 파일 앞부분으로 형식 알아내기: API가 받는 JPEG·PNG·GIF·WebP만 */
export function sniffType(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif'
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp'
  return null
}
const isHeic = file => /hei[cf]/i.test(`${file && file.type} ${file && file.name}`)
const toDataUrl = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('read')); r.readAsDataURL(blob) })

/**
 * 고른 사진을 지금 한 번만 읽어 사본을 만든다 (보낼 때 파일을 다시 열지 않게).
 * 1) 미리 보기와 같은 길(파일의 blob 주소를 그림으로), 2) 바이트로 읽어 메모리에서 다시,
 * 3) 그래도 못 열면 API가 받는 형식(JPEG·PNG·GIF·WebP, 5MB까지)은 그대로 보낸다.
 * → { full: [{ media_type, data }], thumb, view, w?, h?, raw? }
 */
export async function readPicked(file) {
  let url = null
  try {
    url = URL.createObjectURL(file)
    return copiesOf(await loadImage(url))
  } catch { /* 아래 길로 */ } finally { if (url) URL.revokeObjectURL(url) }
  let buf = null
  try { buf = await file.arrayBuffer() } catch { /* 읽기도 실패 */ }
  if (!buf) throw new Error(isHeic(file) ? 'HEIC 사진은 열 수 없어요. JPG로 바꿔서 붙여 주세요.' : '사진 파일을 읽지 못했어요. 사진을 다시 골라 주세요.')
  const type = sniffType(new Uint8Array(buf, 0, Math.min(16, buf.byteLength)))
  const blob = new Blob([buf], { type: type || file.type || 'image/jpeg' })
  const u2 = URL.createObjectURL(blob)
  try { return copiesOf(await loadImage(u2)) } catch { /* 그대로 보내기 */ } finally { URL.revokeObjectURL(u2) }
  if (type && buf.byteLength <= RAW_MAX) {
    const dataUrl = await toDataUrl(blob)
    return { full: [{ media_type: type, data: b64of(dataUrl) }], thumb: dataUrl, view: dataUrl, raw: true }
  }
  throw new Error(isHeic(file) || !type ? 'HEIC 같은 형식은 열 수 없어요. JPG로 바꿔서 붙여 주세요.' : '사진이 너무 커서 열지 못했어요 (5MB까지).')
}

/** 저장된 기록의 API 사본 목록 (예전 기록은 한 장짜리 객체) */
export const fullOf = rec => (!rec || !rec.full ? [] : Array.isArray(rec.full) ? rec.full : [rec.full])

/** 고를 때 만든 사본을 이 폰에 저장하고 { id, full }을 돌려준다 */
export async function storePhoto(copies, date) {
  if (!copies || !copies.full || !copies.full.length || !copies.full[0].data) throw new Error('사진을 열지 못했어요')
  const id = newPhotoId()
  await putPhoto(id, { thumb: copies.thumb, view: copies.view || null, full: copies.full, date, ts: Date.now() })
  return { id, full: copies.full }
}
