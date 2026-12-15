# 백업 위치·규칙

- **무엇을**: 운영에서 지우기 전의 데이터(Storage 입력 파일·DB 덤프 등)와 대용량 산출물. 레포에는 넣지 않는다.
- **어디에**(2026-12-15부터): 중현 개인 gmail 계정 Google Drive `내 드라이브/Take a Look Data Storage/<항목>/`(Windows Drive 앱에서 I:, WSL에서는 `cmd.exe /c robocopy … "I:\내 드라이브\Take a Look Data Storage\…"`). 팀원 공유는 요청이 올 때 한다. 팀 공유 폴더의 `Chart/`, `News/`, 팀원 파일은 그대로 둔다. 로컬 `~/graduation/backups/`는 Drive로 옮기기 전 잠깐만 둔다.
- **소유 계정**: 2026-12-15부터 중현 gmail 계정(I:)으로 올린다. hafs 계정(H:)은 사진, 굿노트 전용이라 졸작, 코딥 파일을 두지 않는다. 계정 간 이동은 H: → I: 복사 뒤 대조로 한다. 2026-10-11~12-14에는 hafs 계정(H:)을 썼다(12/15 I:로 이전). 공유 폴더에 올린 파일은 올린 계정 소유라 졸업 후 사라질 수 있는 학교 계정은 쓰지 않는다.
- **누가**: 지우는 작업을 하는 사람이 백업하고, 같은 폴더에 `SHA256SUMS`(또는 `MANIFEST.json`)를 남긴다. 대용량 백업은 앞으로 Drive로만.
- **검증**: Drive에 복사한 뒤 `sha256sum -c`로 전부 맞을 때만 로컬 사본을 지운다. 운영 원본은 백업 해시가 운영 기록(DB `feature_sha256` 등)과 맞을 때만 지운다.
- **하지 않는 것**: GitHub Actions에서 Drive로 자동 업로드(계정 토큰 위임 보류). 비밀 값(.env·키)은 백업 폴더에 두지 않는다.
- **이전 경로·매니페스트**(2026-10-09, 경로 2026-10-11, 12/15 I:로 이전): Drive `내 드라이브/Take a Look Data Storage/take_a_look_backups/`(바로가기, WSL에서는 개인 계정 드라이브를 H:로 연결해 `/mnt/h/.shortcut-targets-by-id/1QzP9xjw3oqUix__0GyTgNcafIPThsvag/Take a Look Data Storage/take_a_look_backups/` — 상위 두 폴더는 목록 권한이 없는 게 정상). 백업마다 원본 기준 상대 경로 sha256 목록 `backups-manifest-YYYYMMDD.sha256`을 로컬(`~/graduation/`)과 Drive 폴더에 함께 두고, 복사는 `rsync -rt`(`--delete` 금지, Drive가 시각 설정을 막아 code 23이 나도 `sha256sum -c` 통과면 정상), 로컬 삭제는 매니페스트로 원본을 다시 대조해 통과한 경로만 하나씩 지운다.
- **검증(I:)**: robocopy `/E /Z`(끊겨도 같은 명령으로 이어짐)로 복사하고, PowerShell `Get-FileHash`로 I: 쪽 sha256을 로컬 `SHA256SUMS`와 대조한다. 키 파일은 값을 열지 않고 sha256만 비교한다.
