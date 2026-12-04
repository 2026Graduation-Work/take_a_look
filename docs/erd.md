# Supabase ERD

저장소의 `supabase/migrations/` 0001~0016 기준이다. 운영에는 0014까지 2026-10-07에 적용을 확인했고 0015는 2026-10-20에 적용했다. 0016은 운영 적용 전이다. 아래 그림은 사용자·예측 테이블(0001~0004)이다. 이후 테이블은 그림 다음 표에 있다. 스키마가 바뀌면 이 문서와 해당 프론트 타입을 함께 고친다.

> 0004(2026-09-22): `portfolio_holdings.avg_buy_price` nullable. 비어 있으면 화면은 기준일 종가 × 수량으로 비중을 세고 "현재가 기준"으로 표시한다. RLS 정책은 그대로(3개).
> 8축은 별도 컬럼 없이 `profile_payload.style_axes`에 저장하므로 0003 없이도 앱은 동작한다(8축만 null).

```mermaid
erDiagram
  auth_users ||--o| users : "auth_user_id"
  users ||--o| ips_profiles : "user_id (unique)"
  users ||--o{ avoided_assets : "user_id"
  users ||--o{ portfolio_holdings : "user_id"
  users ||--o{ watchlist : "user_id"
  stocks ||--o{ portfolio_holdings : "stock_code"
  stocks ||--o{ predictions : "stock_code"
  predictions ||--o{ prediction_features : "prediction_id"

  users {
    text id PK
    uuid auth_user_id UK,FK
    text display_name
    text avatar_label
    timestamptz created_at
    timestamptz updated_at
  }

  stocks {
    text code PK
    text name
    text market "KOSPI | KOSDAQ"
    smallint risk_grade "1 매우 위험 ~ 5 매우 안전"
    text_array risk_flags "avoided_assets enum과 동일"
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }

  ips_profiles {
    uuid id PK
    text user_id UK,FK
    text session_id
    timestamptz surveyed_at
    text profile_type "stable | aggressive"
    smallint max_risk_tier "1~5, 저장 시 profile_type에서 자동 파생"
    smallint risk_score "0~100"
    smallint fomo_score "0~100"
    smallint horizon_score "0~100"
    float8 risk_tolerance
    integer time_horizon_months
    float8 liquidity_need_ratio
    float8 target_return_annual
    float8 investment_experience_years
    float8 fomo_index
    float8 panic_sell_tendency
    float8 herding_score
    float8 self_confidence
    float8 current_market_anxiety
    float8 overheating_caution
    text_array preferred_sectors
    text free_text_raw
    jsonb extracted_signals
    boolean conflict_with_survey
    jsonb confidence_per_field
    text target_ticker
    bigint investment_amount_krw
    text action_intent
    text market_regime_hint
    text benchmark_index
    text schema_version "1.0.0 | 1.1.0 (0003)"
    text source "profiling_block"
    float8 confidence
    jsonb profile_payload "profiling_output 원본. v1.1이면 style_axes 포함"
    timestamptz created_at
    timestamptz updated_at
  }

  avoided_assets {
    text user_id PK,FK
    text asset_type PK "spac | managed_stock | low_liquidity | penny_stock | high_volatility | preferred_stock"
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }

  portfolio_holdings {
    text user_id PK,FK
    text stock_code PK,FK
    integer quantity
    integer avg_buy_price "nullable (0004) — 모름"
    smallint display_order
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }

  watchlist {
    text user_id PK,FK
    text stock_code PK "stocks FK 없음"
    smallint display_order
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }

  predictions {
    uuid id PK
    text stock_code FK
    date prediction_date
    date data_asof
    text model_type "stable | aggressive"
    text horizon "h5 | h10 | h20"
    float8 prob_up
    float8 rank_percentile
    text signal_light
    float8 return_low
    float8 return_high
    float8 return_ci_level
    text calibration_bucket
    float8 bucket_hit_rate
    integer similar_case_count
    float8 uncertainty
    text horizon_h5
    text horizon_h10
    text horizon_h20
    text horizon_agreement
    jsonb factor_exposures
    text benchmark_index
    integer expected_holding_days
    text schema_version "1.0.0"
    text source "chart_block"
    text model_version
    text prediction_hash
    text disclaimer
    boolean is_recommended
    boolean is_holding_alert
    text caution
    smallint display_order
    timestamptz created_at
    timestamptz updated_at
  }

  prediction_features {
    uuid prediction_id PK,FK
    text feature PK
    text label_ko
    float8 contribution
    smallint display_order
    timestamptz created_at
  }

  market_status {
    date status_date PK
    text condition "stable | caution | high_volatility"
    smallint volatility_score
    smallint volume_score
    jsonb index_quotes "0002"
    timestamptz created_at
    timestamptz updated_at
  }
```

## 0005 이후 테이블 (2026-10-07)

| 마이그레이션 | 테이블·함수 | 주요 열 | 공개 읽기 | 보존 |
|---|---|---|---|---|
| 0005 | `news_sentiment_tracks`·`news_sentiment_daily`·`news_articles`, `financial_snapshots`·`financial_metrics` | 종목·트랙(historical/live)·일별 감성, 재무 6지표·근거 | ✅ | 기사 목록 기본 90일, 전환안 120일(일별 집계는 유지) |
| 0006 | `stock_notes` | 사용자·종목·메모 | 본인만 | — |
| 0007 | `chart_releases`·`chart_batches`·`chart_signal_snapshots`·`chart_universe`·`chart_prices`·`chart_feature_snapshots`, 뷰 `latest_chart_signal_snapshots` | 게시 배치·H5/H20 payload·종목 목록·가격·입력 파일 경로 | 게시분만 | 게시 배치 최근 5개, 입력 파일 30일 |
| 0008 | 함수 `delete_my_account()` | — | 로그인 사용자 실행 | — |
| 0009 | `chart_prediction_log`, 함수 `log_chart_predictions()`·`prune_chart_batches(p_keep)` | 종목·as_of·기간·클래스 확률·신호·batch_id | 서비스 롤만 | **영구** |
| 0010 | 함수 `budget_usage()` | DB·Storage 크기, 마지막 게시 as_of | 서비스 롤만 | — |
| 0011 | `disclosures` | 접수번호·종목·제목·유형·공시일(원문 본문 없음) | ✅ | 기본 90일, 전환안 120일 |
| 0012 | `financial_snapshots.report_code` | 정기보고서 종류(1분기·반기·3분기·사업) | ✅ | — |
| 0013 | `supply_demand` | 종목·거래일·개인·외국인(`foreign_investor`)·기관 순매수(주) | ✅ | 60영업일 |
| 0014 | `stocks.volatility_annual`·`volatility_percentile`·`risk_as_of` | 1년 변동성·코스피 내 백분위·기준일 | ✅ | — |
| 0015 | 함수 `budget_usage()` 확장, 뷰 권한 | RLS 꺼진 public 테이블, 24시간·7일 가입 수. 최신 신호 뷰는 SELECT만 | 서비스 롤만 | — |
| 0016 | `decision_records`, `decision_reviews` | 당시 판단·체크·자료와 점검·정정 이력 | 본인만 | 판단 삭제 시 본문과 점검 제거. 계정 삭제 시 ID 표식까지 제거 |

- `stocks`는 차트 서빙 universe(코스피 전 종목 + 에코프로비엠)로 매일 insert·update된다(`stock_master.py`, 삭제 없음). 위험 표시 규칙은 [stock-master-rules.md](stock-master-rules.md).
- 0007 스냅샷 가드 트리거는 staging 배치의 스냅샷만 지우게 한다. 보존 정리는 `prune_chart_batches`가 한 트랜잭션 안에서 staging으로 돌린 뒤 스냅샷 → 배치 순서로 지운다.

## 판단 기록과 돌아보기 (0016)

- `decision_records`의 키는 `(user_id, id)`다. `user_id`는 `users.id`를 참조하며 계정 삭제 시 함께 지운다. 기대, 반대 상황, 재점검 조건, 질문과 자기신고 답, 자료 스냅숏은 최초 저장 값을 보존한다.
- `decision_reviews`의 키는 `(user_id, decision_id, id)`다. `(user_id, decision_id)`가 판단을 참조하며 부모를 지우면 점검도 지운다. 한 판단 안의 `ordinal`은 고유하다. 원천 가격을 정정한 점검은 같은 판단의 앞선 항목을 `corrects_id`로 참조한다. 한 항목에는 직계 가격 정정을 한 번 붙일 수 있다. 사용자가 문구를 정정할 때도 새 점검에 대상과 이유를 남긴다.
- 로그인 사용자는 RLS를 거쳐 본인의 활성 행과 허용 열을 읽는다. 직접 쓰기 권한은 없다. 쓰기 RPC는 예상 Auth UID와 세션을 대조하고 사용자 행, 판단 행 순서로 잠근다. 전용 롤 `decision_review_writer`는 로그인하거나 RLS를 우회할 수 없다. 비공개 `request_uid()`가 해당 롤에 세션 UID만 반환한다.
- 기존 메모는 사용자가 복사를 선택한 경우 원천 종목·수정 시각을 확인해 새 판단에 담는다. 기록일은 새로 부여한다. 판단을 지우면 삭제 표식에 판단 ID와 사용자 ID만 남기고 지연 요청으로 되살아나는 것을 막는다.
- 가격 비교는 동일 게시 배치의 수정종가 두 점을 사용한다. 코스피, 회사 보고서 수치, 원천 철회 판정은 원천 계약 확인이 필요하다. 0016의 기본 설정은 신규 쓰기를 닫는다. 운영 한도와 활성화는 팀이 확인한 후 별도 마이그레이션으로 적용한다.

## `ips_profiles.profile_payload.style_axes` 형태

`schema/profiling_output.schema.json` v1.1 `style_axes` ↔ `frontend/lib/types.ts` `StyleAxes`.

```json
{
  "assessment_mode": "quick | detailed",
  "axes": [
    { "axis_id": "turnover", "ratio": -0.25, "confidence": 0.95, "answered_count": 3, "question_count": 3 }
  ]
}
```

- `axes`는 8축을 모두 담는다: `market_participation`, `loss_tolerance`, `turnover`, `concentration`,
  `rule_adherence`, `information_reliance`, `urgency`, `drawdown_reaction`.
- `ratio` -1~+1, `confidence` 0~1. 극성은 `frontend/lib/profiling/style-questions.json` `axes`가 SSOT다.
- `rule_adherence`는 -1이 사전 규칙 준수, +1이 상황별 재량이다. 이름과 극성 방향이 반대로 읽히니 주의한다.
