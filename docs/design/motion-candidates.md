# 모션 후보 조사 (2026-12-14)

**조사와 후보 정리만 했다. 코드는 바꾸지 않았다.** 넣을지는 중현이 고르고, 넣을 때 DESIGN.md 5장과 e2e에 기준을 고정한다.

## 지금 규칙(frontend/DESIGN.md 5장, app/globals.css)

- 150~200ms `ease-out`(`--ease-out: cubic-bezier(0.2, 0, 0, 1)`). 펼치기/닫기, 눌림 피드백, 넘겨 보기에만 쓴다
- 처음 화면에 들어올 때의 등장 애니메이션과 스크롤 연동은 없다
- `transform`, `opacity`만 움직인다. 예외는 팁 띠의 위로 바뀌는 모션과 접히는 높이
- 동작 줄이기(`prefers-reduced-motion: reduce`)는 전역에서 모든 애니메이션과 전환 시간을 0.01ms로 줄인다
- 이미 있는 것: 버튼 눌림 `transform 120ms`, 접기 화살표 회전 180ms, 세그먼트 배경색 180ms, 넘겨 보기 `swap-in` 200ms, 팁 `tip-rise`

## 참고 자료에서 가져온 원칙

| 출처 | 내용 | 우리에게 주는 기준 |
| --- | --- | --- |
| Apple Human Interface Guidelines, Motion | 모션은 무엇이 어떻게 바뀌는지, 누르면 무슨 일이 생기는지 보여 줄 때 쓴다. 짧고 정확한 모션을 고른다. 자주 하는 동작에는 모션을 더하지 않는다. 동작 줄이기가 켜져 있으면 모션을 줄이거나 없앤다 | 피드백 목적이 분명한 곳에만, 200ms 안쪽, 자주 누르는 곳은 더 짧게 |
| App Store Connect, Reduced Motion 평가 기준 | 크기 바꾸기, 회전, 화면 가장자리의 움직임은 어지럼을 일으킬 수 있다 | 동작 줄이기에서는 이동과 크기 변화를 없애고 투명도만 남기거나 바로 바꾼다 |
| W3C WCAG 2.3.3 Animation from Interactions(AAA), 기법 C39 | 상호작용으로 생기는 모션은 꼭 필요한 경우가 아니면 끌 수 있어야 한다. CSS `prefers-reduced-motion`으로 끈다 | 지금 전역 처리로 충족. 새 후보도 이 처리 안에 둔다 |
| 토스 피드 「모션, 금융을 즐겁고 쉬운 경험으로 만드는 방법」(고현선) | 글을 읽지 않아도 상태를 알게 하는 모션. 송금, 결제 대기 중 로딩과 끝난 뒤 체크 표시, 화면 개편을 알릴 때 바뀌는 지점을 보여 주는 전환 | 기다림과 완료처럼 **상태가 바뀌는 순간**에만. 축하 연출(색종이)은 투자 판단 화면에 맞지 않아 뺀다 |
| Material Design 3, 이징과 시간 토큰 | 짧은 것 50~200ms, 긴 것 최대 1,000ms의 이름 붙은 시간 토큰과 표준, 강조 이징 | 우리도 시간을 토큰 2~3개로 묶는다(아래 `--dur-*` 제안) |

숫자를 굴리며 올리는 효과(카운트업)는 공개 자료에서 금융 앱 기준을 찾지 못했다. 이 서비스에서는 숫자가 커지는 연출이 '오른다'는 인상을 줄 수 있어(AGENTS.md: 상승 확률 단정 금지) 후보에서 뺐다.

## 후보(5~8개)

시간 제안: `--dur-press` 120ms, `--dur-short` 160ms, `--dur-base` 200ms. 이징은 지금 `--ease-out` 하나.

| # | 위치 | 효과 | 길이 | 동작 줄이기 | 비고, 지금 규칙과의 관계 |
| --- | --- | --- | --- | --- | --- |
| 1 | 1주/4주, 모델 성적 필터(`.segmented`) | 선택 배경 흰 면이 고른 칸으로 미끄러진다(iOS 세그먼트와 같은 모양) | 200ms | 바로 옮김 | 지금은 배경색만 바뀜. `transform`만 써서 규칙 안 |
| 2 | 1주/4주를 바꿀 때 대시보드 요약 숫자, 보유 행의 신호 단어 | 옛 값이 흐려지고 새 값이 나타난다(교차 흐림). 숫자를 굴리지 않는다 | 160ms | 바로 바꿈 | 무엇이 바뀌었는지 보여 주는 용도. `opacity`만 |
| 3 | 목록 행 누름(보유 종목 행, 강한 신호 행, 관심 종목) | 누르는 동안 바탕이 살짝 어두워진다 | 120ms | 바로 바뀜(색은 남김) | 버튼에는 이미 있음. 행 전체 링크에 같은 기준 |
| 4 | ⓘ 설명 팝오버(`MarketDetail`), 계정 메뉴 | 투명도 0→1과 위로 4px 떠오름 | 160ms 열기, 120ms 닫기 | 투명도만, 또는 바로 | 열기/닫기라 규칙 안. 닫기를 더 짧게(HIG: 짧고 정확하게) |
| 5 | 보유 종목에 새 종목을 넣었을 때 그 행만 | 새 행이 투명도 0→1로 나타난다 | 200ms | 바로 | **결정 필요**: 첫 화면 등장 모션 금지 규칙과 구분해 "사용자가 넣은 행만"으로 좁혀야 함 |
| 6 | 저장하고 끝났을 때(보유 저장, 메모 저장) | '저장했어요' 글자와 체크가 투명도로 나타난다 | 160ms | 바로 | 토스의 '완료 체크'와 같은 목적. 축하 연출은 하지 않음 |
| 7 | 시세나 신호를 다시 불러올 때(새 기준일) | 불러오는 동안 자리 표시 → 내용으로 교차 흐림. 기준일 글자만 바뀐 사실을 보여 준다 | 200ms | 바로 | 당겨서 새로 고침 제스처는 웹에서 브라우저와 겹쳐 넣지 않음 |
| 8 | 접기(`details.disclosure`) 내용 | 높이 0→내용 높이로 펼침(`grid-template-rows` 0fr→1fr) | 200ms | 바로 | **결정 필요**: 높이 모션은 지금 팁 띠만 예외. 넣으면 예외 목록에 추가 |

## 넣지 않을 것

- 첫 화면 등장, 스크롤에 따라 움직이는 효과(지금 규칙)
- 숫자 카운트업, 가격이나 확률을 그리며 늘어나는 선(미래 가격 곡선 금지와 같은 이유)
- 색종이 같은 축하 연출, 반복해서 흔들리는 주목 효과
- 회전과 크기 확대(동작에 민감한 사람에게 어지럼)

## 넣을 때 할 일

1. 시간 토큰 `--dur-*`를 `globals.css`에 두고 하드코딩한 120, 180, 200ms를 바꾼다
2. DESIGN.md 5장에 고른 후보를 적고, "사용자가 한 일에 대한 피드백만" 한 문장을 기준으로 둔다
3. e2e: 동작 줄이기를 켠 화면에서 계산된 `transition-duration`이 0.01ms인지, 등장 애니메이션이 없는지 확인

## 출처

- Apple, Human Interface Guidelines, Motion: https://developer.apple.com/design/human-interface-guidelines/motion
- Apple, App Store Connect Help, Reduced Motion evaluation criteria: https://developer.apple.com/help/app-store-connect/manage-app-accessibility/reduced-motion-evaluation-criteria
- W3C, Understanding SC 2.3.3 Animation from Interactions: https://www.w3.org/WAI/WCAG21/Understanding/animation-from-interactions
- W3C, Technique C39(CSS reduced motion query): https://www.w3.org/WAI/WCAG22/Techniques/css/C39
- 토스 피드, 「모션, 금융을 즐겁고 쉬운 경험으로 만드는 방법」: https://toss.im/tossfeed/article/why-motion-in-finance
- Material Design 3, Easing and duration: https://m3.material.io/styles/motion/easing-and-duration

조사 한계: 웹 검색 결과의 요약과 발췌로 읽었다. Apple HIG 문장 일부는 미러 사이트 발췌라 넣기 전에 원문 문장을 다시 확인한다. 토스 글은 원칙과 사례 위주이고 시간 값은 없다.
