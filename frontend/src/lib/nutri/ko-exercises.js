// Exercise names in Korean, for a workout file from a Korean app ("바벨 스쿼트", "랫 풀 다운").
// The importer's matcher (lib/import-csv.js matchExercise) reads English words only, so every one
// of them became an exercise of your own, with no picture and no muscles. Two ways in, in order:
//
//   KO_NAMES     names from a real export, each checked by hand against the catalogue (the
//                Korean catalogue names in exercise-names/ko.js say the same lift)
//   koToEnglish  the name word by word in English, for the matcher's own aliases and word match
//
// Spaces do not count: "레그프레스" is "레그 프레스". Plain data and string work, no imports, so
// lib/import-csv.js can call it without a cycle.

const compact = s => String(s || '').toLowerCase().replace(/[\s·・()[\]\-_/.,]+/g, '')

// One name, one catalogue id. A lift the app names twice ("레그 프레스" and "머신 레그 프레스")
// stays two exercises here too, so neither history swallows the other.
const NAMES = {
  '바벨 스쿼트': '0043', //                  barbell full squat · 바벨 풀 스쿼트
  '레그 프레스': '0739', //                  sled 45° leg press · 45도 레그프레스
  '머신 레그 프레스': '2267', //             lever seated leg press · 시티드 머신 레그프레스
  '힙 어덕션': '0598', //                    lever seated hip adduction
  '힙 어브덕션': '0597', //                  lever seated hip abduction
  '레그 익스텐션': '0585', //                lever leg extension
  '라잉 레그 컬': '0586', //                 lever lying leg curl
  '바벨 인클라인 벤치 프레스': '0047', //    barbell incline bench press
  '머신 체스트 프레스': '0577', //           lever chest press
  '머신 플라이': '0596', //                  lever seated fly
  '케이블 로우 플라이': '0179', //           cable low fly
  '머신 시티드 딥스': '1451', //             lever seated dip
  '머신 레터럴 레이즈': '0584', //           lever lateral raise
  '케이블 크로스오버 리버스 플라이': '0154', // cable cross-over reverse fly
  '케이블 익스터널 로테이션': '0235', //     cable standing shoulder external rotation
  '케이블 페이스 풀': '5656', //             cable standing face pull (with rope)
  '데드리프트': '0032', //                   barbell deadlift
  '풀 업': '0652', //                        pull-up
  '랫 풀 다운': '2330', //                   cable lat pulldown (the importer's own 'lat pulldown')
  '클로즈 그립 랫 풀 다운': '1047', //       cable close grip front lat pulldown
  '머신 랫 풀 다운': '0579', //              lever front pulldown
  '머신 라잉 티 바 로우': '1194', //         lever lying t bar row
  '케이블 시티드 로우': '0861', //           cable seated row
  '머신 시티드 로우': '1350', //             lever seated row
  '머신 로우 로우': '4214', //               lever low row (plate loaded)
  '케이블 스트레이트 암 풀 다운': '0238', // cable straight arm pulldown
}
export const KO_NAMES = Object.freeze(Object.fromEntries(Object.entries(NAMES).map(([k, v]) => [compact(k), v])))

/** The catalogue id a Korean name is known by, or null. */
export const koreanExercise = name => KO_NAMES[compact(name)] || null

/** True when the name is written in Hangul (and has no English word of its own to match). */
export const isKorean = name => /[가-힣]/.test(String(name || '')) && !/[a-z]{2,}/i.test(String(name || ''))

// Words in English, longest first when one holds another ("풀다운" before "풀"). Two meanings
// where Korean spells two words alike: 로우 is row and low, 풀 pull and full.
const WORDS = Object.entries({
  바벨: 'barbell', 덤벨: 'dumbbell', 케이블: 'cable', 머신: 'machine', 스미스: 'smith', 이지바: 'ez barbell',
  밴드: 'band', 케틀벨: 'kettlebell', 맨몸: 'body weight', 로프: 'rope',
  스쿼트: 'squat', 프론트: 'front', 백: 'back', 핵: 'hack', 고블릿: 'goblet', 런지: 'lunge', 스플릿: 'split',
  불가리안: 'bulgarian', 레그: 'leg', 프레스: 'press', 힙: 'hip', 어덕션: 'adduction', 어브덕션: 'abduction',
  쓰러스트: 'thrust', 스러스트: 'thrust', 브릿지: 'bridge', 글루트: 'glute', 익스텐션: 'extension', 컬: 'curl',
  카프: 'calf', 레이즈: 'raise', 데드리프트: 'deadlift', 루마니안: 'romanian', 스모: 'sumo', 스티프: 'stiff',
  굿모닝: 'good morning', 하이퍼익스텐션: 'hyperextension',
  벤치: 'bench', 인클라인: 'incline', 디클라인: 'decline', 플랫: 'flat', 체스트: 'chest', 플라이: 'fly',
  펙덱: 'pec deck', 크로스오버: 'cross over', 딥스: 'dip', 딥: 'dip', 푸시업: 'push up', 푸쉬업: 'push up',
  숄더: 'shoulder', 오버헤드: 'overhead', 밀리터리: 'military', 아놀드: 'arnold', 레터럴: 'lateral', 사이드: 'side',
  리어: 'rear', 델트: 'delt', 업라이트: 'upright', 슈러그: 'shrug', 페이스: 'face', 리버스: 'reverse',
  익스터널: 'external', 인터널: 'internal', 로테이션: 'rotation',
  풀업: 'pull up', 친업: 'chin up', 풀다운: 'pulldown', 랫: 'lat', 클로즈: 'close', 와이드: 'wide', 내로우: 'narrow',
  그립: 'grip', 티바: 't bar', 하이: 'high', 시티드: 'seated', 스탠딩: 'standing', 라잉: 'lying', 벤트오버: 'bent over',
  원암: 'one arm', 싱글: 'single', 얼터네이트: 'alternate', 스트레이트: 'straight', 암: 'arm', 바: 'bar', 티: 't',
  바이셉스: 'biceps', 바이셉: 'bicep', 트라이셉스: 'triceps', 트라이셉: 'tricep', 해머: 'hammer', 프리처: 'preacher',
  컨센트레이션: 'concentration', 푸시다운: 'pushdown', 푸쉬다운: 'pushdown', 킥백: 'kickback', 스컬크러셔: 'skull crusher',
  크런치: 'crunch', 플랭크: 'plank', 행잉: 'hanging', 어시스티드: 'assisted', 어시스트: 'assisted',
  로우: ['row', 'low'], 풀: ['pull', 'full'], 업: 'up', 다운: 'down',
}).sort((a, b) => b[0].length - a[0].length)

/**
 * The name in English, each way its two-meaning words can be read ("머신 로우 로우" → "machine row
 * row", "machine low row", …), at most 8. Empty when a word is not one we know: half a name in
 * English would match the wrong lift.
 */
export function koToEnglish(name) {
  const s = compact(name)
  if (!s || !isKorean(name)) return []
  const parts = []
  let i = 0
  while (i < s.length) {
    const hit = WORDS.find(([k]) => s.startsWith(k, i))
    if (!hit) return []
    parts.push(Array.isArray(hit[1]) ? hit[1] : [hit[1]])
    i += hit[0].length
  }
  let out = ['']
  for (const opts of parts) out = out.flatMap(a => opts.map(b => (a ? a + ' ' : '') + b)).slice(0, 8)
  return out
}
