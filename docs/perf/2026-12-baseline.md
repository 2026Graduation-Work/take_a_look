# 성능과 사용량 기준선 (2026-12)

측정일: 2026-12-08. **측정만 했고 코드, DB, 설정은 바꾸지 않았다.** 고칠 항목은 다음 작업에서 이 목록을 보고 고른다. 위험도는 "고치다가 기능이 고장 나거나 데이터를 잃을 가능성"이다.

측정 방법

- 프론트 네트워크: 운영 주소(takealook-skku.vercel.app, main 934a129 무렵 배포)를 Playwright Chromium으로 열고 데모를 끝까지 진행한 뒤 경로마다 캐시를 비우고 첫 화면을 불렀다. 390×844, 모바일 터치. 전송량은 Resource Timing `transferSize` 합
- JS 힙과 긴 작업: 같은 조건에 CDP CPU 4배 감속, `Performance.getMetrics`, `longtask` 관찰
- 번들: 이번 Next 버전의 `next build`는 경로별 First Load JS 표를 출력하지 않는다. 대신 위 측정의 경로별 JS 전송량(압축 후)을 쓴다
- 스크립트: `~/graduation/scratch/2026-12-08-audit/`의 측정 기록과 캡처(저장소 밖)

## 요약: 먼저 볼 것

| 순위 | 항목 | 지금 값 | 개선 후보 | 위험도 | 예상 효과 |
| --- | --- | --- | --- | --- | --- |
| 1 | 글꼴 파일 | 첫 방문 전송량의 약 75%(2,010KB / 2,682KB) | Pretendard를 한글 2,350자 등으로 줄인 파일이나 unicode-range 분할본으로 교체 | 낮음(빠진 글자는 시스템 글꼴로 보임) | 첫 방문 전송 약 1.5MB 감소, 휴대폰 데이터 환경에서 체감 큼 |
| 2 | 서빙 정기 실행 지연 | 12/07(월) 저녁 실행(09:47Z 예정)이 측정 시각 18:20Z까지 시작 안 함 | 원인 확인(아래 d) | 확인만 | 신호 날짜가 하루 밀리는 문제 |
| 3 | RLS의 `auth.uid()` | 24곳 모두 감싸지 않음 | `(select auth.uid())`로 감싸기(마이그레이션) | 낮음~중간(정책 문구만, 운영 DB 적용은 팀 확인) | 행마다 함수 호출 대신 한 번. 지금 데이터 규모에선 작음 |
| 4 | `/tips`, `/tips/[id]` 동적 렌더 | 방문마다 함수 호출 | 쿼리 처리를 클라이언트로 옮겨 정적 생성 | 중간(팁 화면 경로, 돌아가기 동작) | Function Invocations 감소 |
| 5 | 서빙 수집 단계 | 2.1~3.7시간(Actions 6시간 한도) | 단계 안 세부 시간 기록부터 | 확인만 | 한도 초과 실패 예방 |

## a. 프론트

### 첫 화면 네트워크(390px, 데모, 운영 주소)

| 화면 | 요청 수 | 전송량 | JS | Supabase 요청 | 같은 화면 안 중복 Supabase 요청 |
| --- | ---: | ---: | ---: | ---: | --- |
| 대시보드 `/` | 43 | 2,682KB | 517KB | 9 | 없음 |
| 종목 상세 `/stocks/005930` | 30 | 2,581KB | 510KB | 3 | 없음 |
| 보유 종목 `/portfolio` | 24 | 2,371KB | 339KB | 2 | 없음 |

- 12/14 후속: 공식 글자 범위 분할본(`app/fonts/pretendard-dynamic-subset/`)으로 바꿈. 같은 방법 로컬 운영 빌드에서 대시보드 전송량 2,566KB → 847KB, 글꼴 2,010KB(1개) → 276KB(11개)
- 가장 큰 파일은 `PretendardVariable.woff2` 2,010KB다(`frontend/app/layout.tsx`의 `next/font/local`, 원본 `app/fonts/PretendardVariable.woff2` 2.06MB, 12/14 삭제. #618 뒤로는 글자 범위별 분할본만 쓴다). 한 번 받으면 브라우저 캐시를 쓰지만 첫 방문은 매번 이 크기다
- JS 중 가장 큰 덩어리는 대시보드 75KB, 상세 139KB(차트 포함 추정) 한 개씩
- 화면을 옮길 때마다 `market_status`와 `latest_chart_signal_snapshots`(종가) 요청이 다시 나간다. 한 화면 안 중복은 아니다. 개선 후보: 세션 동안 메모리 캐시. 위험도 낮음(기준일이 바뀌는 시각 처리 필요), 효과 화면 이동당 요청 2개
- 대시보드 Supabase 9건: 시장 상태, 종가, 배치 2개, 신호 스냅숏, 뉴스 점수, 수급, 공시, 종목 위험 태그. 공시, 수급, 뉴스 점수 3건은 보유와 관심 종목 코드로 한 번에 묶어 부른다(N+1 아님)

### CPU 4배 감속 대시보드(390px)

| 지표 | 값 |
| --- | ---: |
| 불러오기(networkidle까지) | 4.4초 |
| JS 힙 사용 / 전체 | 11.4MB / 21.8MB |
| 긴 작업(50ms 이상) | 0개 |
| DOM 노드 | 855 |

긴 작업과 힙은 지금 문제 없음. 고칠 것 없음.

### 큰 목록

- 종목 목록(`lib/stock-catalog.ts`): 검색 때 `stocks`를 1,000행씩 나눠 전부 받는다(코드, 이름만). 한 번 받으면 탭 안에서 다시 쓴다
- 캡처 불러오기(`app/portfolio/screenshot-import.tsx:27`)도 같은 목록을 따로 1,000행씩 받는다. 개선 후보: `loadStockCatalog` 재사용. 위험도 낮음, 효과 캡처 화면에서 요청 2~3건 감소
- 화면에 그리는 목록은 최대 4행 수준(보유, 강한 신호). 가상 스크롤 필요 없음

## b. Supabase

### 코드의 쿼리 목록

브라우저와 서버 코드에서 `.from()`을 부르는 곳 64개. 표의 "인덱스"는 마이그레이션 파일 기준이다(운영 DB에 직접 만든 인덱스가 있으면 빠질 수 있다).

| 테이블 | 호출 위치(화면) | 필터와 정렬 | select | 인덱스 |
| --- | --- | --- | --- | --- |
| users | auth.ts:74, queries.ts:121/176, save-holdings.ts:26, save-profile.ts:34, stock-marks.ts:64(로그인 사용자 화면 전부) | `auth_user_id` = | `id`(+이름) | `idx_users_auth_user_id` 있음 |
| users | queries.ts:308/384(상세, 대시보드) | `id` = | `id,display_name,avatar_label` | 기본 키 |
| ips_profiles | auth.ts:95, queries.ts:313/389/433(설문 결과, 대시보드, 상세) | `user_id` = | 필요한 열만 | 기본 키 |
| avoided_assets | queries.ts:396/438(대시보드) | `user_id`, `is_active` | `asset_type` | 기본 키 `(user_id, asset_type)` |
| portfolio_holdings | queries.ts:497, save-holdings.ts:38(보유, 대시보드) | `user_id`, `is_active`, 정렬 `display_order` | 필요한 열만 | `idx_portfolio_holdings_user_order` 있음 |
| watchlist, stock_notes | stock-marks.ts:77/78(대시보드, 상세) | `user_id`(+`is_active`) | 필요한 열만 | 기본 키 `(user_id, stock_code)` |
| predictions | queries.ts:197/235/274/337(계정 대시보드, 상세) | `model_type`, `stock_code`, 정렬 `prediction_date` | 상수 열 목록 | `idx_predictions_dashboard`, 유일 `(stock_code, prediction_date, model_type)` |
| prediction_features | queries.ts:352(상세) | `prediction_id`, 정렬 `display_order` | 상수 열 목록 | 기본 키 |
| stocks | queries.ts:320/472/485, page.tsx:21, stock-catalog.ts:15, screenshot-import.tsx:27, strong-signals.ts:57, stock-marks.ts:84, save-holdings.ts:82 | `code` =/in, `is_active` | 필요한 열만 | 기본 키 `code`. `is_active`만 거는 전체 조회(472, 485)는 인덱스 없이 전체 읽기, 수천 행이라 영향 작음 |
| latest_chart_signal_snapshots(뷰) | chart-public.ts:180, latest-closes.ts:14, supabase-insights.ts:468/578, strong-signals.ts:47(대시보드, 상세) | `horizon`, `stock_code` in | JSON 경로 골라 받음. chart-public.ts:180은 `payload` 전체 | 기본 테이블 키 `(batch_id, stock_code, horizon)` |
| chart_batches, chart_signal_snapshots | daily-changes.ts:112/119(대시보드 변화) | `status`, 정렬 `as_of` / `batch_id` in, `horizon`, `stock_code` in | 필요한 열만 | 유일 인덱스와 기본 키 |
| news_articles | supabase-insights.ts:279/314, price-event-context.ts:190(상세) | `stock_code`, `track`, 정렬 `published_at` | 필요한 열만 | `(stock_code, track, article_date)`. `published_at` 정렬은 인덱스 밖 |
| news_sentiment_daily | daily-changes.ts:122, supabase-insights.ts:303/326 | `stock_code`, `track`, `sentiment_date` | 필요한 열만 | 있음 |
| news_sentiment_tracks | supabase-insights.ts:296(상세) | `stock_code` | **`*`** | 기본 키 |
| financial_snapshots, financial_metrics | supabase-insights.ts:415/437(상세) | `stock_code` 정렬 `as_of` / `snapshot_id` | 필요한 열만 | 있음 |
| disclosures | daily-changes.ts:126, price-event-context.ts:175, supabase-insights.ts:523 | `stock_code`, `filed_on` | 필요한 열만 | `idx_disclosures_stock_date` 있음 |
| supply_demand | daily-changes.ts:124, supabase-insights.ts:535 | `stock_code`, `trade_date` | 필요한 열만 | 기본 키 `(stock_code, trade_date)` |
| market_status | market-status.ts:23, price-event-context.ts:206(모든 화면 시장 바) | 정렬 `status_date` limit / `status_date` in | 필요한 열만 | 기본 키 |

### 점검 결과

| 항목 | 지금 값 | 개선 후보 | 위험도 | 예상 효과 |
| --- | --- | --- | --- | --- |
| RLS `auth.uid()` 감싸기 | 0001_init.sql 20곳, 0006_stock_notes.sql 2곳(정책), 0008은 함수 안 2곳. 감싼 곳 0 | 정책의 `auth.uid()`를 `(select auth.uid())`로(새 마이그레이션). 0008 함수 안은 대상 아님 | 낮음~중간. 정책 문구만 바뀌지만 운영 DB 적용은 팀 확인, 런북 절차 | 행마다 호출하던 것을 쿼리당 한 번. 사용자 행이 적어 지금은 작음 |
| `select *` | 1곳(news_sentiment_tracks, supabase-insights.ts:296) | 쓰는 열만 적기 | 낮음 | 작음(종목당 행 2개) |
| N+1 | 없음. 반복문 안 쿼리는 1,000행 단위 페이지 읽기 2곳뿐 | 없음 | | |
| 순차 요청(폭포) | 계정 상세 `queryStockDetail`: 예측 → 근거 피처 → 종가가 차례로 | 종가 조회를 첫 묶음으로 올리기 | 낮음 | 계정 상세 왕복 1회 감소 |
| 인덱스 밖 정렬 | news_articles `published_at` 정렬 | 지금 규모에선 불필요 | | |
| 대시보드 Advisor | 접근 불가 | **중현 확인 필요**: Supabase 대시보드 Advisors(Performance, Security) 경고 목록 | | |

## c. Vercel 사용량(30일: Function Invocations 2.4K, ISR Writes 3.3K, Build CPU 8h56m)

대시보드 경로별 내역은 볼 수 없어 코드와 배포 기록으로 추정했다. **경로별 실측은 중현 확인 필요**(Vercel Usage, Observability).

| 사용량 | 나오는 곳(코드 근거) | 개선 후보 | 위험도 | 예상 효과 |
| --- | --- | --- | --- | --- |
| ISR Writes 3.3K | `app/stocks/[code]/page.tsx`의 `revalidate = 3600`. 미리 만든 4종목 외 모든 종목 코드가 첫 방문 때 만들어지고, 1시간이 지난 뒤 방문마다 다시 만들어 저장한다. sitemap에는 4종목만 있다 | 데이터가 하루 한 번 바뀌므로 `revalidate`를 서빙 주기(예: 6~24시간)에 맞추기, 또는 서빙 끝에 on-demand 재검증 | 낮음(뉴스 반영이 늦어질 수 있음) | ISR Writes 수 분의 1 |
| Function Invocations 2.4K | ISR 재생성 자체, `/tips`와 `/tips/[id]`(searchParams 때문에 동적), `/api/profiling`(설문 제출), `/api/lab/backtest`(실험 화면) | `/tips` 정적화(위 요약 4), ISR 주기 조정 | 중간 | 수백 회 단위 |
| Build CPU 8h56m | 30일 배포 169회(Production 52, Preview 117, GitHub 배포 기록). 회당 약 3.2분 | #594 `ignoreCommand`가 이미 프론트 변경 없는 커밋을 건너뜀(12/04부터). 문서만 바꾼 PR도 빌드되는지 확인 | 낮음 | 문서 PR 수만큼 |

## d. 서빙 파이프라인(chart-serving.yml)

최근 실제로 게시까지 간 정기 실행 5회(나머지는 예비 실행이 guard에서 바로 끝남).

| 실행(UTC 시작) | 수집, 보관, 게시 | 종목 마스터 동기화 | 보존 정리 | 의존성 설치 |
| --- | ---: | ---: | ---: | ---: |
| 12-04 18:25 | 2시간 9분(7,744초) | 42초 | 15초 미만 | 18초 |
| 12-03 12:04 | 2시간 42분(9,742초) | 42초 | 17초 | 18초 |
| 12-02 16:47 | 2시간 18분(8,259초) | 3분 16초 | 16초 | 16초 |
| 11-30 22:56 | 3시간 44분(13,465초) | 2분 26초 | 15초 | 19초 |
| 11-27 19:11 | 2시간 7분(7,617초) | 2분 11초 | 15초 미만 | 16초 |

- 가장 긴 단계는 언제나 "Collect, archive and publish confirmed daily results"다(전체의 95% 이상). GitHub Actions 작업 한도 6시간 중 최대 3.7시간을 썼다
- 개선 후보: 이 단계 안의 하위 단계(KRX 수집, 피처, 추론, 업로드) 시간을 로그에 남겨 어디가 긴지부터 본다. 위험도 낮음(로그만), 효과는 다음 판단 근거
- **확인 필요(측정 중 발견):** 12-07(월) 09:47Z 저녁 실행이 측정 시각(12-07 18:20Z, 8시간 반 뒤)까지 시작되지 않았다. 12-04(금) 저녁, 예비 실행은 정상이고 주말은 예약이 없다. 워크플로는 `active`다. 예약 실행이 5~7시간 늦은 적은 있었다(파일 주석). 예비 실행(21:17Z)이 이어받을 수 있어 운영 설정은 손대지 않았다. 12-08 아침 최신 게시 날짜를 확인할 것

## e. 로컬 디스크(삭제하지 않음)

| 위치 | 크기 |
| --- | ---: |
| `backend/analysis/chart/workspace`(전부 experiments) | 9.5GB |
| `~/.cache/pip` | 9.4GB |
| `~/.npm` | 8.5GB |
| `~/.local/share/pnpm`(저장소) | 6.9GB |
| `~/graduation/scratch` | 2.3GB(가장 큰 것 2026-11-27-model-plan 1.6GB) |
| `~/.cache/ms-playwright` | 2.0GB |
| `~/.cache/uv` | 1.9GB |
| `frontend/node_modules`, `frontend/.next` | 543MB, 423MB |
| 디스크 전체 | 251GB 중 111GB 사용(47%) |

개선 후보: `~/.cache/pip`, `~/.npm`은 다시 받을 수 있는 캐시라 비워도 데이터 손실은 없다(위험도 낮음, 약 18GB). 실험 workspace는 원본 데이터라 H: 백업 대조 전에는 지우지 않는다(12/15 I:로 이전).
