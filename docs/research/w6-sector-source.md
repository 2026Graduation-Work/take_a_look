# 업종 분류 원천과 저장 계약 제안

상태는 제안입니다. 공식 문서와 참고 자료 확인일은 2026-12-04입니다.

[#525 2단계](https://github.com/2026Graduation-Work/take_a_look/issues/525)에서는 보유 비중과 코스피 비중을 업종별로 나란히 봅니다. 회사 상태에서는 같은 업종 회사의 재무 수치를 비교합니다. 두 화면에 같은 분류 체계와 기준일을 쓰면 같은 회사가 다른 업종으로 보이는 일을 줄일 수 있습니다.

## 무료로 검토할 수 있는 원천

| 후보 | 분류와 갱신 | 접근과 호출 한도 | 이용 조건과 과거 분류 |
| --- | --- | --- | --- |
| KRX Data Marketplace 업종분류 현황 | 거래소가 집계한 종목별 업종입니다. 유가증권 상장업무 해설서는 한국표준산업분류에 기반한 거래소 업종코드와 정기·수시 재분류를 설명합니다. 통계표의 화면 라벨과 그 코드의 대응, 게시 주기·시각은 미확인입니다. | 통계 메뉴는 공개되어 있습니다. 데이터 응답의 로그인 필요 여부와 웹 조회 호출 한도는 미확인입니다. 별도 KRX OPEN API는 인증키와 서비스 승인 후 키당 하루 10,000회까지 요청할 수 있습니다. 공식 서비스 목록에서 같은 업종분류 표는 미확인입니다. | 웹 약관 10·12조는 무단 자동 수집과 사전 허락 없는 복제·배포를 제한합니다. 별도 OPEN API 약관 제6조 ②는 비상업 목적의 이용만 허용하고, 이용 결과의 대가를 제3자에게 청구하는 것을 금지합니다. 제10·11조는 화면 출처 표시와 제공받은 정보의 제3자 제공 제한을 정합니다. 업종표의 과거 조회 범위와 당시 분류 반환 여부는 미확인입니다. [통계 메뉴][krx-market] · [상장업무 해설서][krx-class] · [웹 약관][krx-terms] · [API 목록][krx-api-list] · [API 이용방법][krx-api-start] · [API 약관][krx-api-terms] |
| KIND 상장법인목록 | 시장별 상장법인의 ‘업종’ 이름과 주요제품을 공개합니다. 세부 코드와 판본, 게시 갱신 주기는 미확인입니다. | 공개 화면 조회와 Excel 메뉴에 API 키 입력이 없습니다. 자동 수집의 정량 한도는 미확인입니다. | 공개 화면에서 현재 목록을 조회할 수 있습니다. 과거 기준일을 지정하는 입력과 자동 수집·재제공 허용 조건은 미확인입니다. [KIND 상장법인목록][kind] |
| 금융감독원 OpenDART 기업개황 | 법인별 업종코드 `induty_code`를 반환합니다. 공개 명세에는 코드 체계의 판본과 갱신 주기가 없습니다. 둘 다 미확인입니다. | 인증키와 `corp_code`가 필요합니다. 한 회사당 한 요청입니다. 오류 `020` 안내는 일반적으로 20,000건 이상의 요청에서 제한되며 다르게 설정될 수 있다고 설명합니다. 프로젝트 예산은 일 20,000회 기준으로 계산합니다. | 금융감독원 FAQ는 공익과 타인의 권리를 침해하지 않는 범위에서 공개와 활용을 허용한다고 안내합니다. 재배포와 재가공의 책임은 이용자에게 있습니다. 약관 제16조는 저작권법과 공공데이터법 적용을 안내합니다. 명세에 과거 기준일 요청 필드가 없습니다. [기업개황 명세][dart-company] · [이용약관][dart-terms] · [금융감독원 FAQ 9번][dart-faq] · [프로젝트 무료 한도](../ops/free-tier-budget.md) |
| FinanceDataReader `StockListing('KRX-DESC')`의 `Sector` | 라이브러리의 직접 수집 구현은 KIND의 ‘업종’을 `Sector`로, ‘주요제품’을 `Industry`로 바꿉니다. 공개 함수는 최근 거래일 기준 CSV 캐시를 읽습니다. 캐시가 항상 그날 갱신되는지는 미확인입니다. | 공개 코드 경로에 키 입력은 없습니다. KRX 응답과 공개 CSV에 의존하며 각 원천의 정량 한도는 미확인입니다. | 라이브러리의 코드와 데이터 이용 조건은 별개입니다. 상류 데이터 재제공 권한과 과거 CSV 보존 범위는 미확인입니다. `KRX-DESC` 호출 경로는 과거 날짜 인자를 쓰지 않습니다. [참고 자료의 공개 함수][fdr-data] · [FinanceDataReader 목록 조회 코드][fdr-listing] |

1차 검토는 KRX 업종표의 저장·가공·화면 제공이 무료 범위에서 가능한지 확인하는 일입니다. 허용 범위가 맞으면 거래소 집계 분류를 우선 검토합니다. 허용 범위가 맞지 않으면 OpenDART 기업개황의 업종코드를 후보로 검토합니다. 서비스에 표시할 코드와 업종명에 제3자 권리가 있는지 확인하고, 코드 판본과 매핑을 표본으로 대조합니다. KIND와 FinanceDataReader는 현재 분류 대조 후보입니다. KRX 업종표를 기존 세션으로 받을 수 있는지와 해당 취득 경로의 저장·가공·화면 제공 허용 범위는 미확인입니다.

## 저장 계약 두 안

현재 [`stocks`](../../supabase/migrations/0001_init.sql)는 종목 코드, 이름, 시장, 위험 표시와 활성 상태를 보관합니다. [종목 마스터 배치](../stock-master-rules.md)의 대상은 코스피 전 종목과 에코프로비엠입니다. [블록 간 JSON 계약](../../schema/)의 `preferred_sectors`는 설문 결과의 선호 업종입니다. 종목 분류는 별도 계약이 필요합니다.

| 안 | 제안하는 저장 위치와 필드 | 읽기와 비용 |
| --- | --- | --- |
| A. 현재 분류를 `stocks`에 추가 | `sector_scheme`, `sector_version`, `sector_code`, `sector_name`, `sector_source`, `sector_as_of`, `sector_observed_at`을 추가합니다. 원천 코드가 없다면 판본이 고정된 팀 매핑 코드의 출처를 남깁니다. | 현재 분류를 종목과 함께 읽습니다. 변경을 덮어쓰므로 과거 비교를 재현하려면 별도 스냅샷이 필요합니다. |
| B. 종목별 분류 이력 테이블 | `stock_sector_assignments`에 `stock_code → stocks.code`, `scheme`, `version`, `sector_code`, `sector_name`, `source`, `effective_from`, `effective_to`, `observed_at`을 둡니다. `stock_code, scheme, version, effective_from`을 키로 삼고 같은 종목·체계·판본의 유효 구간이 겹치지 않게 합니다. | 기준일이 속하는 반개방 구간 `[effective_from, effective_to)`을 읽어 변경 전후를 구분합니다. 원천 효력일이 없으면 최초 관측일부터 적용하고 그보다 앞선 기간은 미분류로 둡니다. 읽기 조인과 이력 관리가 추가됩니다. |

현재 화면부터 시작하면 A를 검토할 수 있습니다. 과거 회사 상태까지 같은 기준으로 다시 읽는 요구가 먼저 확정되면 B가 맞습니다. 어느 안이든 수집 경계에서 중복 종목, 매핑 판본, 기준일을 확인하고 불완전한 목록을 확정본으로 게시하지 않습니다. 종목 연결은 문자열 코드와 필요할 때 확인된 발행사·종목 매핑을 씁니다. 회사명이나 코드 끝자리로 우선주나 복수 주식 종류를 추정하면 다른 업종으로 묶일 수 있습니다.

## 두 화면에서 읽는 방법

- 보유 비중은 #525의 가격 확인 범위를 따릅니다. 종가가 없는 종목 수를 따로 밝히고, 종가가 있으나 업종을 모르는 종목의 평가금액은 분모에 포함해 ‘업종 미확인’으로 표시합니다. 비교할 코스피 비중은 같은 날 코스피 대상 종목의 업종별 시가총액 합을 전체 대상 시가총액으로 나누는 안입니다. 보통주·우선주·스팩 포함 범위, 미분류 비중, 일치하는 날짜가 없을 때의 표시를 먼저 정해야 합니다.
- 회사 상태는 같은 업종·시장·분류 판본의 유효한 관측값을 회사당 하나씩 비교합니다. 기존 화면 규칙은 같은 업종이 10개사 이상이면 업종 중간값, 그보다 적거나 분류가 없으면 코스피 중간값을 씁니다. 현재 코스피 중간값 배치처럼 지표별 중간값과 표본 수를 미리 계산하고, 10개사 기준은 해당 지표에 값이 있는 회사에 적용하는 안입니다. 비교 집단, 시점, 재무기간과 재무제표 범위를 표시합니다. 현 텍스트 수집기의 `sector_per`·`sector_pbr` 샘플값은 동종 회사 집계에서 제외합니다. [화면 규칙](../../frontend/DESIGN.md) · [중간값 배치](../../backend/analysis/text/value_pipeline/kospi_medians.py) · [텍스트 수집기](../../backend/analysis/text/value_pipeline/collectors.py)
- 가상 보유 평가금액이 두 종목 각각 60만 원·40만 원이고 세 번째에 종가가 없다면, 첫 두 종목의 비중은 60%·40%입니다. 두 번째의 업종이 비어 있으면 ‘업종 미확인 40%’와 ‘종가가 없는 1종목 제외’를 함께 보여 주는 안입니다. 우선주 연결 실패, 분류 개정 전후, 전 종목 종가 결측도 구현 검증에 포함하는 것이 좋겠습니다.

## 팀 합의가 필요한 항목

- 무료로 저장·가공·제공할 수 있는 원천, 분류 깊이와 판본, 두 화면의 종목·발행사 범위를 결정합니다.
- 현재 열과 이력 테이블 중 하나를 고릅니다. Supabase와 동결된 `schema/` 및 프론트 타입에 연결할 계약은 팀 전원 합의가 필요합니다. 새 테이블을 고르면 RLS·정책, 공개 읽기 범위, 배치 역할의 최소 권한도 정합니다.

[krx-market]: https://data.krx.co.kr/
[krx-class]: https://kind.krx.co.kr/external/dst/reference/10827/%EC%9C%A0%EA%B0%80%EC%A6%9D%EA%B6%8C%EC%8B%9C%EC%9E%A5%20%EA%B3%B5%EC%8B%9C_%EC%83%81%EC%9E%A5%20%EC%97%85%EB%AC%B4%ED%95%B4%EC%84%A4%EC%84%9C.pdf#page=143
[krx-terms]: https://data.krx.co.kr/contents/MDC/INFO/informationController/MDCINFO003.cmd
[krx-api-list]: https://openapi.krx.co.kr/contents/OPP/INFO/service/OPPINFO004.cmd
[krx-api-start]: https://openapi.krx.co.kr/contents/OPP/INFO/OPPINFO003.jsp
[krx-api-terms]: https://openapi.krx.co.kr/contents/OPP/INFO/OPPINFO002.jsp
[kind]: https://kind.krx.co.kr/corpgeneral/corpList.do?method=loadInitPage
[dart-company]: https://opendart.fss.or.kr/guide/detail.do?apiGrpCd=DS001&apiId=2019002
[dart-terms]: https://opendart.fss.or.kr/intro/terms.do
[dart-faq]: https://opendart.fss.or.kr/cop/bbs/selectArticleList.do?bbsId=B0000000000000000002
[fdr-data]: https://github.com/FinanceData/FinanceDataReader/blob/master/src/FinanceDataReader/data.py#L164
[fdr-listing]: https://github.com/FinanceData/FinanceDataReader/blob/master/src/FinanceDataReader/krx/listing.py#L94-L176
