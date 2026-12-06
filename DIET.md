# openGym 식단 (diet 브랜치)

openGym v1.4.6에 **식단 탭**을 더한 개인 빌드예요. 원래 openGym 옆에 따로 설치돼요(앱 이름 "openGym 식단", 패키지 `ch.duartesantos.opengym.diet`).

## 무엇이 들어 있나

- 아래 탭 줄: 홈 · 계획 · **식단** · 시작 · **AI** · 통계 · 운동 (시작이 가운데)
- **식단 탭** (사과 아이콘)
  - 오늘: 영양 라벨(칼로리·단백질·지방·나트륨 판정), 7칸 표, AI 탭으로 가는 줄
  - 기록: 날짜별 합계와 판정, 최근 7일 평균
  - 몸: 체중 추세(집 체중계 보정, 추세 제외), 인바디 점검(기준·직전 대비, BIA 오차, 수분 변동), 목표
  - 식품: 원/g, kcal/g 커트라인, 라벨 역산, 별칭
  - 기준: 계산값(고칠 수 없음, 계산식 표시), 직접 정하는 값(눌러서 고침), 추가 지침, 매일 기본 포함, Claude 설정과 사용량, 기록 파일 가져오기·내보내기
- **AI 탭** (반짝이 아이콘): Claude 대화창. 말·사진으로 기록하고 묻기, 날짜별 대화
  - + 버튼으로 사진이나 파일(CSV·텍스트·JSON·PDF)을 붙일 수 있어요.
  - 다른 앱의 운동 기록 CSV(Strong, Hevy, FitNotes, 한국 운동 앱 등)는 openGym 가져오기 화면이 바로 열려요. Claude를 쓰지 않아요.
  - 한글 운동 이름도 openGym 운동 목록에 연결돼요. 실제 내보내기에서 하나씩 확인한 이름은 정해 둔 운동으로, 나머지는 영어로 옮겨 openGym의 이름 맞추기로 찾아요. 모르는 낱말이 있는 이름은 억지로 맞추지 않고 '확인하고 고르기'에 남겨요.
  - UTC로 적힌 시간(…Z)은 폰의 시간대로 바꿔 읽어요. 그대로 읽으면 한국 아침 운동이 하루 앞 날짜로 들어가요.
  - 예전에 이름을 못 맞춰 '내 운동'으로 들어간 기록이 있으면, 같은 파일을 다시 붙일 때 바른 이름과 날짜로 바꿔 넣을지 물어요. 그 운동은 목록 운동으로 합쳐지고(이름은 다른 이름으로 남음), 알림의 되돌리기로 원래대로 돌릴 수 있어요.
  - openGym이 모르는 형식(한글 엑셀 등)은 Claude가 열 이름을 맞춰 바꾼 뒤 같은 가져오기 화면을 열어요. 목록에 없는 이름은 Claude가 후보 중에서 골라 주고, 가져오기 화면에서 확인할 수 있어요.
  - 기록 탭의 **운동량과 칼로리**: 날짜마다 먹은 칼로리와 그날 유지선(기준 탭의 운동일·쉬는 날 값)의 차이, 그날 운동 볼륨(기준 볼륨 대비)
- **통계 탭**에 더한 것
  - 체중: 체중 그래프 아래 체지방률·골격근량 그래프 (식단 탭 인바디 중 기준 조건 측정만)
  - 3대중량: 스쿼트·데드리프트·벤치(인클라인 포함)만 고르는 운동별 진행 카드와 3대 합계(종목별 최고 추정 1RM의 합)
  - 개별운동과 3대중량 차트에 총운동량(세트마다 무게×횟수의 합)
  - 강도: 달력이 먼저 (옆으로 밀면 다른 달, 진할수록 실패에 가까웠던 날, 숫자는 운동 시간), 기간별 그래프는 그 아래 접힘
  - 더 보기(신체 측정, 진행 사진, 일지, 도구 …)는 맨 끝
- AI 탭에서는 맨 위로 가기 버튼이 나오지 않아요 (보내기 버튼과 겹쳐서).
- 입력하는 곳마다 고칠 수 있는 칸(채워진 상자)과 자동 계산 값(점선 안, 고칠 수 없음)이 나뉘어 있어요.
- 운동일 여부는 그날 openGym 운동 기록이나 계획된 루틴으로 자동으로 정해져요.
- 체중은 openGym 체중 기록과 같은 기록이에요.

기록은 모두 폰 안의 openGym 저장소(S.nutri)에 있고 openGym 자동 백업에도 같이 들어가요. 개인 기록은 이 저장소(GitHub)에 올리지 않아요.

## 설치와 업데이트

1. diet 브랜치에 커밋이 올라가면 GitHub Actions(`.github/workflows/diet-apk.yml`)가 APK를 만들어 [Releases](../../releases/latest)에 올려요.
2. 폰에서 Releases의 `openGym-diet-…apk`를 받아 설치해요. 처음 한 번은 "출처를 알 수 없는 앱 설치"를 허용해야 해요.
3. 새 버전은 그 위에 덮어 설치하면 돼요. 같은 키로 서명해서 기록이 그대로 남아요.

서명 비밀번호는 저장소 Secret `DIET_KEYSTORE_PASSWORD`에 있어야 해요. 키 파일 `frontend/android/diet-release.p12`는 그 비밀번호로 잠겨 있어요.

## Claude 대화창

기준 탭 → Claude → API 키에 Anthropic API 키를 넣어요. 키는 폰의 보안 저장소에만 있고 백업·내보내기에는 들어가지 않아요. Max 구독의 월 API 크레딧은 claude.ai 설정 → 결제(Billing)에서 Console 조직을 연결하면 쓸 수 있어요.

## 코드

- `frontend/src/lib/nutri/calc.js`: 판정 규칙 (테스트: `calc.test.js`)
- `frontend/src/lib/nutri/state.js`: 기록 다루기, 운동일, 체중, 인바디, 가져오기·내보내기 (테스트: `state.test.js`)
- `frontend/src/lib/nutri/claude.js`: Messages API, 도구, 사용량
- `frontend/src/lib/nutri/ko-exercises.js`: 한글 운동 이름 → openGym 운동 목록 (테스트: `ko-exercises.test.js`)
- `frontend/src/lib/nutri/stats-extra.js`: 3대 운동과 합계, 날짜별 강도·시간, 인바디 추이, 운동량과 칼로리 (테스트: `stats-extra.test.js`)
- `frontend/src/lib/nutri/workout-import.js`: 예전 가져오기 바꿔 넣기, Claude의 운동 기록 가져오기 요약 (테스트: `workout-import.test.js`)
- `frontend/src/views/Nutrition.jsx`, `frontend/src/components/NutriCards.jsx`: 화면
