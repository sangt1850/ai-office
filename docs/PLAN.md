# AI Office 진행 계획 (v3: 터미널 관리 + 하네스, v3.1: 운영 관찰 + 원격 접속, P12~P17: 실사용 요청, P18: 하네스 재설계)

현재 상태 (2026-12-10): P1~P17 커밋 완료(최신 72b847d). P18(하네스 재설계 + 전체 점검 수정) 구현 완료·미커밋. 다음 Phase는 미정("나중에" 목록과 남은 확인 참고).

규칙
- 위에서부터 순서대로 진행한다. 현재 Phase의 항목만 작업한다.
- 항목을 끝내면 `[x]`로 바꾸고, 완료 기준을 실제로 확인한 방법을 한 줄로 적는다.
- 설계와 다른 결과가 나오면 진행을 멈추고 `docs/ARCHITECTURE.md`를 고칠지 사용자에게 묻는다.
- **[확인]** 항목은 구현 전에 현재 Claude Code 버전에서 실제로 확인하고 `docs/poc.md`에 기록한다.
- 이전 계획(P0~P4 오케스트레이터)은 `docs/archive/PLAN-v2-orchestrator.md`. 기반(P0) 작업은 그대로 유효하다.

---

## P0'. 방향 전환 정리

- [x] 오케스트레이터·작업 큐·MCP·control 프로토콜·git 작업 코드 삭제 — 작업 트리에서 삭제, typecheck/test 통과
- [x] node-pty 터미널(프로젝트별 탭, 이름 변경, 닫기), xterm.js UI, 이미지 붙여넣기 — TerminalService + TerminalPanel/Terminal
- [x] 계정 관리(API 키 / 로그인 감지·가져오기 / 로그인 pty), 터미널별 계정 선택 — account-service + SettingsView
- [x] 터미널 생성 시 사용자 전역에 `office` MCP를 등록하던 잔재 제거, thread API·서비스·호환 shim 파일 삭제 — typecheck/test 통과 (2026-11-26)
- [x] CLAUDE.md, ARCHITECTURE.md, PLAN.md, UI.md 새 방향으로 재작성, 이전 문서는 `docs/archive/` — 2026-11-26
- [x] 사용자 전역 `~/.claude.json`에 남은 `office` MCP 항목 제거 — 사용자가 `claude mcp remove -s user office` 실행, "Removed MCP server office from user config" 확인 (2026-11-26)
- [x] 현재 작업 트리를 기능별로 커밋 — P1~P11 작업과 함께 기능별 커밋(8c41728 ~ fe517a8, 2026-11-27)

---

## P1. 멀티 프로젝트 터미널 + 상태 + 알림

목표: 여러 프로젝트를 돌릴 때 "어디가 나를 기다리는지" 바로 보인다.

- [x] [확인] 훅 입력 형식: SessionStart, UserPromptSubmit, Notification, Stop, SessionEnd의 stdin JSON을 실제로 받아 `fixtures/hooks/*.json`으로 저장. Notification에서 권한 대기와 입력 대기를 구분할 수 있는지
- [x] [확인] `settings.local.json`의 훅이 프로젝트 settings 훅과 함께 실행되는지(병합), Windows에서 `node "<경로>"` 명령이 공백·한글 경로에서 동작하는지
- [x] `hook-library/status-report.mjs`: env 없거나 서버 응답 없으면 즉시 exit 0, 타임아웃 2초
- [x] 상태 보고 훅 설치/제거 (개인 모드, JSON 병합, 기존 키 보존, gitignore 확인)
- [x] `POST /api/hooks/:event` (localhost 전용, zod 파싱, raw 보관) + `hook_event` 테이블 마이그레이션
- [x] StatusService: 터미널별 상태 머신(idle/working/waiting/done/ended) → WS `terminal.status`
- [x] TerminalService가 env(`AIOFFICE_PROJECT_ID`, `AIOFFICE_TERMINAL_ID`, `AIOFFICE_URL`) 주입, 모델 인자를 config로 이동
- [x] 웹: 터미널 화면은 전체 폭. 사이드바 프로젝트 점·상태 글자·경고/제안 배지 + 터미널 탭 점, `waiting`/`done` 브라우저 알림(보고 있지 않을 때만, 같은 터미널은 확인 전까지 1번), 사이드바 강조는 확인할 때까지 유지, 알림 클릭 시 해당 탭으로 이동
- [x] 등록 화면: 하위 앱 스캔 + 하네스 기본 쓰기 위치(커밋 작성자 수로 개인/팀 추천) + 상태 보고 훅 설치 동의(미리보기) (목업 Register)
- [x] 설정 화면: 알림 항목(권한대기/완료/보고 있는 터미널), 앱 작업 모델, 환경 점검에 claude 버전·훅 형식 호환 (목업 Settings)
- [x] 세션 재개 목록: transcript 폴더에서 최근 세션(첫 사용자 메시지, 시간) → `claude --resume <id>`로 새 탭
- [x] 폐기 테이블 삭제 마이그레이션 + `deleteProject` 정리
- [x] 테스트: report.mjs(서버 없음/있음), 훅 설치 병합(기존 settings 보존), 상태 전이

완료 기준: 프로젝트 3개에서 터미널을 띄우고, 한 곳이 권한을 요청하면 다른 프로젝트를 보고 있어도 알림이 오고 사이드바 점이 바뀐다. 앱을 끈 상태에서 같은 프로젝트에서 `claude`를 직접 써도 아무 영향이 없다.

확인 (2026-11-26): 서버 vitest 100개(훅 파서·상태 전이·설치 병합·보고 스크립트·transcript·API 통합), Playwright E2E 8개(가짜 CLI로 등록·터미널·상태·알림·전환·재개·배너·설정·사이드바 클릭 전체), 실제 claude(haiku) E2E 1개(SessionStart→대기, 작업중→완료, 다른 프로젝트 보는 중 권한대기 알림, Esc 거부, transcript 재개 목록). 앱 밖 실행 영향 없음은 보고 스크립트 단위 테스트(env 없으면 요청 없이 exit 0)로 확인.

---

## P2. 하네스 보기·편집

- [x] [확인] settings 병합 규칙(배열 병합, 우선순위), transcript·사용자 설정 위치(`CLAUDE_CONFIG_DIR` 반영)
- [x] [확인] 훅·settings·CLAUDE.md 변경이 실행 중 세션에 반영되는지(세션 시작 때만 읽는지), 같은 이름 agent/skill의 범위 우선순위
- [x] [확인] agents(`name`, `description`, `tools`, `model`), skills(`SKILL.md`) frontmatter 필드
- [x] HarnessService 읽기: 메모리, agents, skills, settings 3종, MCP
- [x] 최종 설정 보기(값별 출처 표시), 권한 규칙 판정 보기("이 명령은 어느 규칙 때문에 막히나")
- [x] 검증: JSON 오류, 훅 실행 파일 존재, CLAUDE.md 길이·토큰 경고, 적힌 명령 존재 여부, frontmatter
- [x] 쓰기: diff 미리보기 → 승인 → 해시 확인 → 백업 → `harness_change` 기록
- [x] 개인/팀 모드 프로젝트 설정
- [x] 폼 편집기(키·필드 보존): 권한 규칙 표, 모델·env, agents frontmatter + 본문, skills, CLAUDE.md(개요, 규칙 한 줄 추가, 미리보기/원문)
- [x] 변경 이력 화면 + 이 변경 되돌리기(새 변경으로 기록)
- [x] 변경 확인 다이얼로그: 적용 시점 안내(실행 중 터미널 수, 적용 후 새 터미널 열기), 팀 파일 커밋 경고
- [x] 범위 이동·승격 전 이름 충돌 검사 — 충돌하면 이동을 막고 안내(409). 합치기 화면은 P6 승격과 함께
- [x] 내 하네스: 계정 선택(계정별 `CLAUDE_CONFIG_DIR`), 프로젝트 화면 전역 층은 실행 계정 기준
- [x] 사용 통계 칸(에이전트·스킬 최근 사용, 권한 거부)은 "실행기록 준비 후 표시"로 두고 P4에서 채움. 훅 발동 수는 `hook_event`로 표시
- [x] Claude에게 수정 요청: 대화 패널, oneshot `{reply, draft}` 계약, `proposal_message` 저장, haiku/sonnet 선택
- [x] 웹: 하네스 탭(개요, CLAUDE.md, 에이전트, 스킬, 설정·권한, 변경 이력), 내 하네스(전역), 변경 확인 다이얼로그 (목업 Harness/Editor/Agents/Skills/Effective/History/Global/ApplyDialog)

완료 기준: smbtax의 하네스를 한 화면에서 보고, CLAUDE.md 한 줄을 앱에서 고쳐 diff 승인 후 반영. 그 사이 외부에서 파일을 고치면 쓰기가 중단된다.

확인 (2026-11-26): 서버 vitest 151개(권한 매칭 표·병합·검증·파일 키 경로 차단·쓰기 해시 충돌 409·백업·이력·되돌리기·이동 충돌·규칙 미리보기·assist 파싱), Playwright E2E P2 8개(개요 카드·경고 링크·모드 토글, CLAUDE.md 빠른 규칙·미리보기·되돌리기·저장·충돌·CLAUDE.local.md, 대화 패널, 에이전트 템플릿·폼·원문·복제·전역 이동·삭제, 스킬, 권한 추가·검사·삭제·원문 JSON 검증, 이력 되돌리기, 내 하네스), 실제 claude assist 1개(초안만 바뀌고 파일은 그대로).

---

## P3. Bootstrap + 훅 라이브러리

- [x] [확인] 차단·피드백 방식(exit 2 + stderr, JSON decision), Stop 훅의 `stop_hook_active`
- [x] Bootstrap: 스캔 → 명령 수집 → CLAUDE.md 초안(60줄 이내) → 하위 앱별 서브에이전트 → 기본 deny → 파일별 diff 승인
- [x] 훅 라이브러리: guard-dangerous, guard-secrets, auto-check, test-gate. 프로젝트별 토글
- [x] role agent(planner/tester/reviewer)를 `.claude/agents` 템플릿으로 대체, unit의 role 행 정리 마이그레이션
- [x] 테스트: 스택별 스캔 fixture, 훅 스크립트 단위 테스트(입력 JSON → exit code/출력)

완료 기준: 하네스가 없는 새 프로젝트를 등록하고 5분 안에 CLAUDE.md, 서브에이전트, deny, 훅 2개가 적용된다.

확인 (2026-11-26): 서버 vitest 197개(위험 명령·비밀 파일 판정 표, 훅 스크립트 종료 코드·출력, 자동 검사 확장자 필터, 테스트 게이트 1회 차단·stop_hook_active, 명령 base64 왕복, 기본 명령 감지, Bootstrap 계획·기존 파일 건너뛰기·deny 병합, API), Playwright E2E P3 3개(등록 후 Bootstrap → 파일 선택·Claude 다듬기·적용·재실행 시 빠진 것만, 훅 토글·명령 변경·발동 횟수·직접 만든 훅 표, 이미 하네스가 있는 경우), 실제 claude -p 실험(위험 명령 차단이 git push를 막고 이유 전달, 테스트 게이트가 한 번 막고 두 번째 Stop에서 풀림). 등록부터 적용까지 E2E 기준 약 4초.

---

## P4. 실행 기록 + 통계

- [x] [확인] transcript JSONL 형식(메시지, 도구, 서브에이전트, compaction) 샘플 녹화
- [x] TranscriptReader(스트리밍, zod, raw 보존), 세션 목록
- [x] 웹: 실행기록 탭(타임라인, 도구 호출 상세, 소요 시간)
- [x] 통계: 토큰, 도구 오류율, 많이 읽은 파일, 권한 거부, compaction
- [x] 하네스 화면의 사용 통계 칸 채우기(에이전트·스킬 최근 사용, 권한 거부)

확인 (2026-11-26): 실제 transcript 17MB를 0.22초에 분석(모르는 줄 타입 0개), 형식을 재현한 fixture(`fixtures/transcripts/make-sample.mjs`)로 vitest 6개(통계·토큰 중복 제거·타임라인·도구 소요 시간·거부 종류·도구 상세·캐시·API), Playwright E2E P4 3개(주간 통계·세션 상세·시간 막대·필터·도구 상세·새로고침, 에이전트 최근 사용·이번 주 거부, 빈 상태).

## P5. 래칫

- [x] 감지 신호 수집(반복 오류, 반복 거부, 정정 발화, 게이트 실패, guard 차단)
- [x] 후보 → haiku 분류·초안 → 검토 → 적용 → 이력. 거절 후보 재제안 안 함
- [x] 제안함: 상세 + 대화 패널로 초안 다듬기(P2의 대화 패널 재사용), 버튼은 거절 / 승인하고 적용, 거절 이유 기록 (목업 Proposals)

확인 (2026-11-26): vitest 11개(정정 발화 판정, 한글 규칙 섹션 끼워 넣기, 신호 추출, 반복 기준·멱등 스캔, 현재 파일 기준 초안 재계산·사용자 초안 보존, 훅 처방 미리보기, 모델 분류·잘못된 응답 502, 거절 후 재제안 없음, 적용 기록, 가드 보고 반복, 프로젝트 삭제 시 정리), Playwright E2E P5 2개(사이드바·프로젝트 배지, 근거 → 실행기록 이동, 대화로 초안 수정, 승인 적용, 훅 처방 적용, Claude로 다시 쓰기, 거절 이유, 처리됨 탭, 재분석, 필터, 이력 출처, 빈 상태), 실제 haiku 분류 1개(정정 → "몰라서 틀림" + pnpm 규칙 한 줄).

## P6. 점검과 공유

- [x] 하네스 상태 점검(비대화, 모순, 미사용 agent/skill, 미발동 훅, 전역 승격 후보) → 제안 만들기 / 무시 / 전역으로 올리기 (목업 Health)
- [x] 내 라이브러리 저장(에이전트·스킬·규칙) → 다른 프로젝트에 diff 승인 후 복사

확인 (2026-11-26): vitest 6개(규칙 정규화, 비대화·미사용 에이전트·미발동 훅·전역 승격 탐지, 무시, 삭제·편집 제안 변환, 모델 충돌 탐지·잘못된 응답 502, 라이브러리 저장·중복·검증·복사 미리보기·삭제), Playwright E2E P6 2개(점검 항목·Claude 충돌 찾기·무시 유지·전역 승격 3개 파일·미사용 에이전트 삭제 제안·비대화 대화 편집 제안 / 에디터에서 라이브러리 저장·규칙 저장·다른 프로젝트 복사·중복 거부·삭제), 실제 haiku 충돌 탐지 1개.

## 전체 검증 (2026-11-26, P1~P6 완료)

- `pnpm typecheck` 통과, `pnpm test` 서버 vitest 220개 통과(3회 연속), `pnpm --filter web build` 통과
- `pnpm e2e` Playwright 26개(가짜 CLI, 격리 데이터 폴더·포트 4100/5180) 통과
- `pnpm e2e:live` 실제 claude(haiku) 4개 통과: 상태 훅·알림·transcript, Claude에게 수정 요청, 래칫 분류, 충돌 규칙 탐지

## 변경 (2026-11-26, 실사용 피드백)

- 하네스 탭 메뉴 위 프로젝트 전환 칩 삭제(전환은 사이드바에서만)
- 명령(`.claude/commands/*.md`, `~/.claude/commands/*.md`)을 스킬 화면에서 함께 보고 편집. frontmatter 없는 명령은 본문만 고쳐도 머리말을 붙이지 않음
- 에이전트 기능 삭제: 에이전트 메뉴·편집 화면·역할 템플릿, Bootstrap의 하위 앱별 에이전트, 미사용 에이전트 점검, 라이브러리의 에이전트 항목. `.claude/agents`는 더 이상 하네스 파일로 다루지 않음(쓰기 요청은 400). 실행기록의 서브에이전트 사용 통계는 유지
- "Claude에게 수정 요청" 패널에 읽을 폴더 지정(읽기 전용, 프로젝트별로 기억). 방식은 ARCHITECTURE 9.4
- 편집기 로드 경쟁 수정: 늦게 온 파일 응답이 사용자가 입력 중인 내용을 덮어쓰지 않음(스킬·CLAUDE.md·설정 원문)
- 훅 실행 실패 → 제안함: transcript의 `hook_non_blocking_error`·`stop_hook_summary.failedHookErrorIndexes`를 읽어 2회 이상 실패한 훅을 "훅 삭제(unhook)" 제안으로 만든다. 스크립트 파일이 없으면 그 스크립트의 모든 등록을 한 제안으로 묶고, 전역 훅은 프로젝트마다 중복 제안하지 않는다. 플러그인 훅처럼 설정 파일에 없는 훅은 제안하지 않는다. 응답이 끝날 때(Stop) 15초 뒤 백그라운드 분석, 서버 시작 시 1회 분석
- node-pty `1.2.0-beta.18`로 고정(1.1.0 동시 종료 크래시, docs/poc.md)

## P7. 원격 접속 보안 (ARCHITECTURE 19)

- [x] 마이그레이션 `011_auth.sql`: `admin_auth`, `auth_session`, `auth_event`, `app_setting`
- [x] 관리자 계정 설정·변경(scrypt), 로그인·로그아웃·다른 세션 끊기, 실패 5회 10분 잠금
- [x] 허용 IP(CIDR, `net.BlockList`), 로컬도 로그인 요구, 프록시 뒤에서 실행, 원격 허용 모드(host 저장 + 재시작 안내)
- [x] 요청 검사 재구성(onRequest) + `/ws` 인증·Origin 확인 + `/api/hooks/*` 실제 로컬 전용
- [x] 웹: 로그인 화면, 설정 > 보안·원격 접속, 원격 접속 배너(로그아웃, http 경고)
- [x] 빌드된 웹 정적 제공(`packages/web/dist`, `server.webDir`), `pnpm start`, `pnpm admin:reset`, `docs/deploy-linux.md`

확인 (2026-11-27): vitest 17개(CIDR·IPv6·매핑 주소, 루프백, 프록시 XFF 신뢰 조건·위조, WS Origin, 원격 401 → 로그인 → 쿠키 → 로그아웃, 원격 비밀번호 변경은 현재 비밀번호 필요, Bearer 토큰 유지, 5회 잠금·다른 IP 영향 없음, 허용 IP가 로그인 경로까지 막음·자기 IP 차단 저장 거부, 로컬 로그인 요구·훅은 계속 수신, 프록시 경유 요청은 로컬 아님·훅 거부, 모드 저장·재시작 필요, 다른 세션 끊기, 외부 Origin WS 403·원격 WS 401, 관리자 초기화, 정적 제공·SPA·경로 탈출 차단), Playwright E2E `p7-auth`(계정 만들기·불일치, 원격 허용 재시작 안내, 잘못된 IP 거부, 허용 IP 저장, 유지 기간, 로컬 로그인 요구 → 로그인 화면 → 실패·성공, 기록·세션 끊기, 끄기), 전체 E2E 29개 통과, 실제 `pnpm build` 결과물을 서버가 제공하는지 임시 포트로 확인.

## P8. 시스템과 대시보드 (ARCHITECTURE 14, 15)

- [x] `platform/` sysinfo(CPU·메모리·온도·프로세스), disk(마운트·용량), Linux `/proc` 파서는 fixture 테스트
- [x] 메트릭 수집기(5초 링버퍼, `metric_minute` 7일), 보는 동안만 무거운 수집(WS `ops.watch`), 터미널별 사용량
- [x] 경고 규칙과 상태 전환 알림(Notifier에 운영 경고 토스트·브라우저 알림, 설정 > 알림에 끄기)
- [x] 사이드바 운영/하네스 그룹, 대시보드(PC 카드·경고·프로젝트 표·상위 프로세스), 시스템 화면(개요·프로세스 / 디스크 / 경고 기준)

확인 (2026-11-27): vitest 13개(meminfo·스왑, `/proc/pid/stat` 괄호 이름, Windows CIM JSON 숫자·문자열·한글·잘못된 행, macOS ps, `/proc/mounts` 실제 FS·중복 장치·공백 경로, 온도 센서 선택, CPU 비율, 프로세스 트리, 호스트 샘플·개요, 앱 프로세스 표시, 경고 켜짐·중복 없음·해소·범위 검증, 폴더 크기·무거운 폴더 분류·잘림·스캔 저장·중복 실행 409, 분 단위 기록), Playwright E2E `p8-dashboard` 2개(카드·경고 없음·프로젝트 표·상위 프로세스 5개·사이드바 수치 이동·프로젝트 이동 / 추이 범위·프로세스 검색·정렬·드라이브·폴더 크기 계산·분류·정리 안내·경고 기준 검증·운영 경고 토스트 → 대시보드·해소 토스트). 사이드바 하단 doctor 표시는 새 "시스템" 메뉴와 겹치지 않게 "환경 정상/환경 점검 필요"로 바꿈. 실제 Linux에서의 확인은 아직(로컬 WSL 배포판이 깨져 있어 fixture로만 검증) — 미니 PC 배포 후 확인 필요.

## P9. 개발 서버·포트 (ARCHITECTURE 16)

- [x] `run_profile` CRUD + 명령 추천(Maven `mvnw spring-boot:run -Dspring-boot.run.profiles=local`, Gradle `bootRun`, Node `dev` 스크립트·패키지 매니저, Spring `server.port`·Vite/Next 기본 포트)
- [x] `spawnProcess`(Linux 프로세스 그룹, Windows UTF-8 코드 페이지·CP949 출력 복구), 시작·중지·재시작, 출력 링버퍼·화면, 상태(시작 중 → 포트 열림 = 실행 중, 비정상 종료 코드), 앱 종료·프로젝트 삭제 시 정리
- [x] 리스닝 포트 목록(Linux `ss`→`/proc/net/tcp`, Windows `netstat`, macOS `lsof`), 소속 추정(개발 서버·터미널 트리·cwd), 확인 후 종료(PID 재확인), 앱 서버·상위 프로세스·앱 웹 화면 보호, 시작 전 충돌 검사 → "그 프로세스 종료 후 시작"

확인 (2026-11-27): vitest 9개(ss·netstat·`/proc/net/tcp` 파서, Maven·Gradle·Node 추천과 포트, 프로필 검증, 가짜 HTTP 서버 시작 → 포트 감지 → 한글 출력·증분 출력 → 포트 소속, 같은 포트 충돌 409와 점유자, PID 불일치 409·종료·보호, 재시작·중지·비정상 종료 코드·stderr, 프로젝트 삭제 시 프로필 삭제), Playwright E2E `p9-devservers`(추천 → 저장 → 환경 변수 검증 → 시작·실행 중·출력 → 대시보드 1/1 → 충돌 대화상자 취소 → 포트 탭 보호 표시·소속·종료 → 다시 시작 → 종료 후 시작 → 중지·편집·삭제). 실제 CRM `web-api`에서 6301·local 프로필, event-craft `api`에서 8090을 읽는 것 확인(읽기만).

## P10. 헬스체크와 Git 현황 (ARCHITECTURE 18)

- [x] `probe` CRUD(http/https만), 주기 실행, `probe_result` 1분 집계(7일), 두 번 연속 실패 시 다운·운영 경고(`ext:` 키라 경고 기준 저장에 지워지지 않음)·복구 시 해소, 일시정지, 실행 프로필 + Actuator 의존성으로 추천
- [x] Git 현황(status v2, 마지막 커밋, stash, 루트 + 바로 아래 저장소 + git 하위 앱), fetch 버튼(원격 있을 때, `GIT_TERMINAL_PROMPT=0`), 갱신(화면 60초·새로고침·터미널 완료 1.5초 뒤)
- [x] 대시보드 프로젝트 표에 개발 서버·헬스체크·Git 칸

확인 (2026-11-27): vitest 5개(status v2 파서·detached, 검증, 정상·느림·1회 실패 유지·다운·경고·경고 기준 저장 후 유지·복구·가용률, 키워드 없음·연결 거부·일시정지·삭제·대시보드 집계, Actuator 추천, 루트·하위 저장소·마지막 커밋·대시보드 요약·fetch 범위 제한), Playwright E2E `p10-probes-git` 2개(추천 → URL 검증 → 정상 → 서버 끔 → 다운·오류·운영 경고 토스트 → 대시보드 → 복구·해소 토스트 → 일시정지·다시 켜기·편집·삭제 / 루트·하위 저장소, ↑1, 수정·새 파일, 원격 없음 fetch 비활성, 필터·변경만, fetch, 외부 커밋 후 새로고침, 대시보드 Git 칸).

## P11. 오류 이슈 (ARCHITECTURE 17)

- [x] `log_source` 등록(파일 경로, 종류: 에러 전용·SQL 로그·일반 로그, 지금부터 / 최근 2MB), 프로젝트 안 `.log` 파일 추천(이름으로 종류 추정), 테일러(2초 폴링, 오프셋·inode, 롤링·잘림, 덜 쓴 줄 대기)
- [x] 파서: 시작 줄·꼬리 줄(CRM `%m | %d level logger`) 기준 레코드 조립, 꼬리 뒤 스택 붙이기, Java 예외(루트 원인·첫 앱 프레임), 시작 실패, SQL 실패(log4jdbc `FAILED`·SQLException 계열·SQL 추출), Node 오류, ERROR 줄(타임스탬프·위치 제거), 조회 결과 표·정상 SQL 버림
- [x] 지문·이슈·샘플(20개, 가림 후 저장)·재발(해결 시각 이후 발생만)·30일 정리, 개발 서버 출력도 수집, 프로젝트 삭제 시 정리
- [x] 오류 이슈 화면(주의 배너 접기, 종류·상태·프로젝트·검색, 목록·상세·샘플·시간별), 사이드바 메뉴 배지·프로젝트 행 "오류 N", 대시보드 오류 칸, 새 오류·재발 토스트·브라우저 알림
- [x] Claude 분석 패널(보내기 전 미리보기, SQL 값 가리기 기본, 읽기 전용 폴더 표시, haiku/sonnet, 대화 지우기), 새 터미널로 열기(가린 내용을 `.aioffice/issues/issue-N.md`에 쓰고 첫 메시지로 시작), 프롬프트 복사

확인 (2026-11-27): vitest 13개(마스킹·SQL 값·지문 정규화, CRM 에러 로그 6건 → 4묶음·루트 원인·위치·가림·시작 실패, jdbc 로그 실패 2건 → 1묶음·SQL·스택·결과 표 제외, 일반 로그 무시·Node 오류, 로그 추천·node_modules 제외, 등록 이후만 읽기·중복 409·없는 파일 400, 롤링·덜 쓴 줄, 해결 → 재발·무시, 미리보기·값 가림·Claude 프롬프트·읽기 폴더·잘못된 폴더 400·대화 지우기, 터미널 프롬프트 파일·한 줄, 개발 서버 출력 수집·프로젝트 삭제 정리), Playwright E2E `p11-issues`(배너 닫기·다시 보기, 출처 추천·추가·잘못된 경로, 5묶음·횟수·종류 필터·검색, 상세 가림, 미리보기 값 가림 토글, Claude 대화·읽은 폴더·지우기, 해결 → 파일에 새 실패 추가 → 재발 토스트 → 보기 → 3회, 사이드바·대시보드 배지, 무시, 새 터미널 열기·파일 생성). 실제 CRM 로그를 로컬에서 읽기만 해서 확인: error.log 25건 → 8묶음, jdbc.log 666레코드 → 실패 18건 1묶음, spring.log 0건.
설계와 다른 점: 로그 출처는 glob이 아니라 파일 경로 하나씩 등록한다(롤링 파일은 inode로 따라감). 대화 패널은 하네스 `AssistPanel`을 쪼개지 않고 오류 전용 패널을 따로 만들었다(대화 저장·읽기 전용 실행은 같은 코드 재사용).

## 전체 검증 (2026-11-27, P7~P11 완료)

- `pnpm typecheck`, `pnpm lint` 통과, `pnpm test` 서버 vitest 287개 통과
- `pnpm e2e` Playwright 35개 통과(4100/5180 대신 4110/5190: 5180을 event-craft의 Vite가 쓰고 있어 `E2E_API_PORT`/`E2E_WEB_PORT`로 바꿔 실행)
- `pnpm build` 결과물을 서버가 한 포트로 제공하는 것 확인
- 하지 않은 것: `pnpm e2e:live`(실제 haiku로 오류 분석), 실제 Linux(미니 PC)에서의 `/proc`·`ss`·온도 동작 확인

## P12. 화면·터미널 테마 (사용자 요청 2026-12-01, ARCHITECTURE 20)

- [x] 화면 테마: 다크 / 라이트 / 시스템(OS 따라감), 포인트 색 4종(보라·파랑·초록·분홍). Tailwind 색 변수(zinc·violet·red 등)를 `<html>`에서 덮어써 화면 코드 수정 없이 전환(라이트는 색 단계를 뒤집음). 설정 > 화면 테마
- [x] 터미널 색상: 화면 테마 따라가기 + 프리셋 8종(기본 다크·라이트, Dracula, Tokyo Night, One Dark, Solarized Dark·Light, Monokai). 열려 있는 터미널에 즉시 반영, 미리보기 포함. 설정 > 터미널 모양
- [x] 브라우저 localStorage에만 저장(서버·DB 변경 없음). 첫 렌더 전에 적용해 깜빡임 없음

확인 (2026-12-01): Playwright E2E `p12-theme` 3개(모드·포인트·터미널 프리셋 전환과 새로고침 유지, 열린 터미널 즉시 반영, 시스템 모드가 OS 설정 변경을 따라감, 라이트 모드 주요 화면 스크린샷 확인).

## P13. 실사용 개선 (2026-12-01~03, 실사용 중 요청)

- [x] 사이드바 재구성: 운영·하네스를 그룹 메뉴 하나 + 탭 화면으로(`web/src/lib/nav.ts`), 탭·메뉴 배지, 그룹별 마지막 탭 기억 (UI 2절)
- [x] 프로젝트 화면 "서버" 탭: 개발 서버 화면을 그 프로젝트로 한정 (ARCHITECTURE 16)
- [x] 외부 실행 서버 감지: 프로필 포트가 앱 밖 프로세스(IntelliJ 등)에 열려 있으면 `external` 상태, PID·프로세스 이름 표시, 시작·중지 숨김
- [x] 포트 추정 강화: Spring `config/`·bootstrap·`${PORT:n}`·CRLF, `vite.config.*`의 `server.port`, `.env*`의 `PORT=`, 추천에 포트 출처 표시
- [x] 터미널 탭 우클릭 메뉴 + 다른 계정으로 이어서 하기(`POST /api/terminals/:ptyId/switch-account`, transcript를 덮어쓰지 않고 복사, 같은 세션 재개, 탭 이름 유지) (ARCHITECTURE 4.1)
- [x] 세션 재개 목록 제목(transcript `ai-title`/`custom-title`, 없으면 첫 프롬프트에서)
- [x] pty env 정리(`platform.ptyEnv()`): `NO_COLOR`·`FORCE_COLOR`·`TERM_PROGRAM*` 제거, `TERM=xterm-256color`·`COLORTERM=truecolor`
- [x] 백그라운드 실행 스크립트 `pnpm dev:bg`/`dev:stop`(`scripts/dev-bg.js`, pid 파일, `logs/dev-*.log`), Windows 바로가기 생성(`scripts/make-shortcut.ps1`, `dev-bg.vbs`)
- [x] 문서 정리(2026-12-03): CLAUDE.md·ARCHITECTURE·UI·PLAN·feedback을 현재 구현에 맞춤(에이전트 잔재 제거, 테마 범위 수정, 테이블·API·WS 표 갱신)
- [x] 커밋 (2026-12-04 이후 P14~P17과 함께 커밋됨)

- [x] 버그 수정(2026-12-03, 문서 정리 중 E2E로 발견): 같은 포트를 앱이 띄운 다른 프로필이 쓰고 있으면 `external`로 잘못 표시되어 충돌 대화상자가 안 뜨던 문제 → 앱 프로필이 쓰는 포트는 `external`에서 제외. 프로세스 스냅샷(Windows 15초 캐시, 조회에 약 1초)이 막 시작한 개발 서버보다 먼저 찍혀 포트 소속이 "알 수 없음"이 되던 경쟁 → 포트 목록·충돌 검사에서 포트 PID가 스냅샷에 없으면 한 번 다시 읽고, `statusesWithExternal`은 외부 포트가 있을 때만 프로세스 목록을 읽음

확인 (2026-12-03): `pnpm typecheck`, `pnpm lint` 통과. `pnpm e2e` Playwright 39개 전부 통과(4110/5190, P13 수정 후. 수정 전에는 `p9-devservers` 2개 실패). vitest 299개 중 297개 통과: 실패 2개(헬스체크 "느림" 판정, test-gate 5초 타임아웃)는 전체 실행 부하에서만 나는 타이밍 문제로, 해당 파일 단독 실행 시 46개 모두 통과. 실행기록 주간 합계 테스트 2개는 날짜 의존(fixture mtime)으로 실패해 테스트를 고쳐 통과. 새 vitest: `transcript.test.ts`(제목 우선순위·큰 파일 꼬리 읽기·첫 프롬프트 제목), `session-service.test.ts`(transcript 복사·덮어쓰지 않음·원본 없음), `platform/env.test.ts`(pty env), `devserver.test.ts`(외부 실행·CRLF yml·vite·.env 포트). `dev:bg`와 계정 전환은 실제 앱에서 수동 확인 기록 없음.

## P14. 프로젝트 Git 탭 (사용자 요청 2026-12-04, IntelliJ Git 기능처럼)

- [x] 서버 `core/ops/git-ops.ts` + `/api/ops/git/{changes,file,log,commit,pull,push,fetch}`: 변경 목록, 변경 전/후 내용, 커밋 로그, 커밋 상세·파일별 diff, 선택 파일만 커밋(+선택적 push), pull, push(upstream 없으면 428 `no-upstream`으로 먼저 확인), fetch
- [x] 웹 `components/git/GitPanel.tsx`(프로젝트 화면 "Git" 탭): 변경 탭(체크박스·전/후 diff·커밋 메시지·커밋·커밋 후 푸시·풀·푸시), 로그 탭(레인 그래프·커밋 상세·파일별 diff), fetch 버튼, 새 브랜치 푸시 확인창
- [x] `lib/diff.ts`: 공통 머리·꼬리를 먼저 맞춰 큰 소스 파일도 빠르게 diff
- [x] 버그 수정: 터미널 탭을 닫으면 사라졌다 다시 나타났다 사라지던 문제(닫은 터미널의 늦은 `terminal.status`가 탭을 되살림 → `closedRef`로 무시)
- [x] 래칫 정정 발화 신호에서 "아니/아냐/그게 아니" 시작 문장 제외(일반 문장이 제안으로 쏟아짐)

### P14-2. IntelliJ 수준 Git 상세 (사용자 요청 2026-12-04)

- [x] 브랜치 팝업(`BranchPopup`): 로컬·원격 목록, 검색, ↑↓·추적 대상 표시, 체크아웃(원격 브랜치는 추적 브랜치 생성), 새 브랜치, 이름 변경, 삭제(안 합쳐졌으면 강제 삭제 확인), 원격 브랜치 삭제, 추적 대상 변경·해제. 변경 파일 때문에 막히면 이유를 그대로 표시(자동 stash 없음)
- [x] 푸시 대화상자(`PushDialog`): `현재 브랜치 → 원격/브랜치` 선택, 나갈 커밋 목록→커밋별 파일→전/후 diff, 원격에 없는 브랜치 표시, 추적 대상으로 설정 체크, 원격이 앞서면 거부 안내, 강제 푸시는 `--force-with-lease`만 + 확인창, 원격이 없으면 주소 추가
- [x] 풀 대화상자(`PullDialog`): 받을 원격/브랜치 선택, merge·rebase·ff-only, 들어올 커밋 미리보기, 갈라짐·변경 있음 경고, 충돌 시 배너(`operation`)와 변경 탭에서 해결(내 쪽/받은 쪽/직접 고침→해결됨), merge는 변경 탭에서 커밋(MERGE_MSG 미리 채움)·rebase 계속·취소(abort)
- [x] 로그 탭: 브랜치·메시지·작성자 필터, HEAD·로컬·원격·태그 배지 색 구분
- [x] 여러 저장소: 프로젝트 루트·아래 2단계 폴더·git 단위를 각각 저장소로 인식(루트와 be/fe/mobile 병용 가능, 루트의 변경 목록에서 중첩 저장소 폴더는 제외), 저장소 칩(브랜치·변경·↑↓·진행 중 작업), 전체 fetch, 마지막 선택 기억, 저장소가 없으면/추가로 `git init`(루트 또는 하위 폴더 여러 개 선택)
- [x] Git 계정(`AccountsDialog`, 마이그레이션 017 `git_account`): 계정 이름·커밋 작성자·호스트·로그인 계정·토큰·ssh 키. 선택한 저장소에 적용하면 그 저장소의 `--local` git config만 씀(`user.name/email`, `credential.https://호스트.username`, `core.sshCommand`), 지우기, 연결 테스트(`ls-remote`). 토큰은 `git credential approve`로 자격 증명 저장소에 넘기고 앱 DB에는 저장하지 않음(삭제 시 선택해서 `reject`)
- [x] (2026-12-09 사용자 요청) 프로젝트 상단 바 폴더 경로 옆 현재 브랜치 칩(`ProjectBranch`, 모든 탭에서 보임, 폰에서는 오른쪽 고정). 누르면 IntelliJ식 팝업: 풀·커밋(Git 탭으로 이동)·푸시 바로가기, 최근 브랜치(reflog의 `checkout: moving from`), 로컬 브랜치를 `hotfix/…` 폴더로 묶어 접기(검색 중엔 펼친 목록). 헤더에서 바꾼 결과는 Git 탭에 바로 반영
- [x] 경합 정리: 서버 전체 스캔이 그 사이 작업 결과를 옛 상태로 덮지 않음(`storedAt`), 강제 새로고침은 시작 전에 돌던 스캔에 합류하지 않음. 웹은 작업 결과 뒤에 도착한 옛 응답을 버림. merge 마무리 커밋은 해결 후 목록에서 빠진 파일이 넘어와도 진행
- 구조 결정: 계정은 전역 목록(DB), "어느 저장소가 어느 계정인가"는 저장소 자신의 git config가 기준(앱이 따로 매핑을 저장하지 않음 → 터미널에서 바꿔도 어긋나지 않음)

확인 (2026-12-04): Playwright E2E `p14-git-tab` 2개 + `p14-git-branch` 5개(원격 브랜치 체크아웃·변경 때문에 막힘 메시지·새 브랜치·이름 변경·삭제 / 푸시 대상 변경·새 원격 브랜치·거부→강제 푸시 / 갈라진 pull→ff-only 막힘·merge 충돌→abort·내 쪽 해결→merge 커밋 / 루트+be+fe 저장소 칩·중첩 폴더 제외·mobile `git init`·계정 적용·지우기 / 저장소 없는 프로젝트에서 만들기), `p10-probes-git` 통과, `p1-terminals` 닫기 후 3초간 탭 유지. vitest `git-ops.test.ts`, `git-branch.test.ts`(track·ref 검증·log 파싱·임시 credential store로 토큰 저장/삭제). 4110/5190 격리 포트.
확인 (2026-12-09): 헤더 브랜치 칩 E2E 1개 추가(`p14-git-branch` 6개, 풀 충돌 테스트 4회 반복 통과), vitest `recentBranches`·merge 마무리 커밋 추가, 전체 E2E 53개 통과, 데스크톱 1440·폰 390 스크린샷 확인.
남은 확인: 실제 원격(GitHub·사내 GitLab)에서 토큰·ssh 로그인과 Git Credential Manager 연동(테스트는 로컬 bare 원격과 `credential.helper=store`만 사용), 충돌 파일 3-way 편집기(없음, 마커는 외부 편집기에서 지움), stash·변경 되돌리기(reset/revert)·cherry-pick·태그는 아직 없음.

## P15. 프로젝트 문서 탭 (사용자 요청, ARCHITECTURE 21)

- [x] 프로젝트 화면 "문서" 탭: 루트·한 단계 아래 `docs/` 폴더와 루트 마크다운 목록, 마크다운·PDF·이미지·텍스트 보기(읽기 전용, `core/docs.ts`)

확인: Playwright `p15-docs`, vitest `api/docs.test.ts`. (이 절은 2026-12-10 문서 점검에서 빠진 것을 보충해 적었다.)

## P16. 오피스 화면 (사용자 요청 2026-12-08, living-scene)

- [x] 엔진(`living-scene/src`)을 `web/src/components/office/living-scene/`로 옮기고 최소 확장: `set({paused})`(다른 화면·reduced-motion에서 멈춤), `ensureAgent`/`removeAgent`(10명이 넘는 터미널은 캐릭터를 더 붙임. 빈 자리가 없으면 제자리에 서 있음), `fit: 'room'`(방 둘레 빈 여백을 넘어 확대), 대기 이름표 '대기열'→'대기'
- [x] 사이드바 "프로젝트" 위에 `오피스` 메뉴(작업중 수, 입력 대기 빨간 점)
- [x] 오피스 화면: 씬 전체 화면 + 좌석표(캐릭터·프로젝트·터미널·상태·행동, 입력 대기 맨 위)
- [x] 캐릭터 1명 = 터미널 1개. 자리 배정은 브라우저 localStorage에 기억(새로고침해도 같은 캐릭터). 상태 변환: working→running, waiting→waiting_input, done(안 봄)→success, done(봄)·idle·starting→queued(이름표 '대기', 커피·소파), ended·닫힘→idle(자리 비움)
- [x] 설정 > 오피스: 테마(사무실·강아지·고양이, 선택한 것만 실시간 미리보기), 시간대(자동·낮·밤), 표시할 프로젝트(전체/선택), 이름표(프로젝트만/프로젝트·터미널). localStorage 저장, 서버 변경 없음
- [x] (2026-12-09) 움직임 설정(항상 움직임 기본·시스템 설정 따름·멈춤): Windows 애니메이션 효과가 꺼진 PC는 reduced-motion으로 보고돼 1.5초 뒤 멈추던 문제
- [x] (2026-12-09) 이름표를 1줄 필로(상태 색 점 + `프로젝트·번호`, 실행 중엔 얇은 진행 바), 크기는 방 배율을 따름(좁은 패널에서 캐릭터를 덮지 않음), 겹치면 위로 밀기
- [x] (2026-12-09) 캐릭터·이름표·좌석표를 누르면 그 터미널이 오른쪽에서 슬라이드로 덮어 열림(장면 크기는 그대로, ✕나 장면의 빈 곳 클릭으로 닫기, 다른 캐릭터 클릭은 그 터미널로 전환, "프로젝트에서 열기"로 이동. 터미널 없는 캐릭터는 클릭 대상 아님)
- [x] (2026-12-09) 시작 배치: 화면을 열거나 테마를 바꾸면 첫 프레임에 캐릭터마다 서로 다른 오브젝트 슬롯에 바로 앉힘(상태 반영: 작업 중은 자기 책상, 대기는 커피·소파 등, 입력 대기는 서서 손 흔듦, 쉬는 시간은 0.3~1배로 흩어 한꺼번에 일어나지 않게)
- [x] (2026-12-09) 시작 직후 1.5초 안에 상태가 도착하면 걸어가지 않고 다시 앉힘. 고양이 테마 스크래처 `post1`이 캣타워 A와 화면상 같은 세로줄(x−y=0)에 있어 하나의 긴 탑처럼 보이던 것을 (64,120)으로 옮김(`_check()` 세 테마 모두 이상 없음)
- [x] (2026-12-09) 고양이 캣타워 A를 벽 모서리 기둥 하나 + 양쪽 벽을 따라 엇갈려 튀어나온 발판(중간층은 오른쪽 벽, 꼭대기는 왼쪽 벽)으로 다시 그림. 두 층의 고양이가 서로 가리지 않음
- [x] (2026-12-09) 터미널 드로어 폭 조절: 왼쪽 가장자리 드래그(최소 360px, 장면 160px은 남김), ←/→ 키, 더블클릭으로 기본 폭. 고른 폭은 localStorage(`ai-office:office:drawer-width`)에 기억. 폰은 전체 폭 유지
- [x] (2026-12-09) 고양이 테마 캣휠은 시작할 때 항상 한 마리가 탐(`startPin`): 작업 중 고양이 우선, 없으면 터미널 없는 고양이. 대기 중 터미널 고양이는 올리지 않음. 첫 회는 시간 단축 없이 끝까지
- [x] (2026-12-09) 캣휠 질주: 웅크림(pounce 0)→도약(pounce 1)→착지(walk 2) 14fps 갤럽, 도약 프레임에서 몸이 뜸, 뒤쪽 속도선, 발판은 달리는 반대 방향으로 빠르게 회전. 달리는 동안 고양이를 바퀴 원통 안쪽으로 잘라 그려(clip) 발이 테 밖으로 나오지 않게 하고, 발판 높이를 안쪽 면(lift 5)에 맞춤
- 나중에: 10명 넘는 캐릭터의 자리·외형 다듬기
- [x] 버그 수정: `index.css`의 `.screen-bar`가 일반 클래스 `no-scrollbar`를 `@apply`해 Tailwind v4 빌드 오류로 화면 전체가 안 뜨던 문제 → `@utility no-scrollbar`로 선언

확인 (2026-12-08): Playwright E2E `p16-office` 3개(메뉴 위치·씬 표시·좌석표 2개·훅으로 작업중/권한대기 반영·HUD·사이드바 작업중 수와 빨간 점·새로고침 후 같은 자리·좌석 클릭→그 터미널·터미널 닫으면 자리 비움 / 터미널 11개→11번 자리에 추가 캐릭터 / 설정: 테마·시간대·이름표·프로젝트 선택 저장, 고른 프로젝트만 표시, 강아지 테마 캐릭터). 전체 E2E 52개 통과(4110/5190). `pnpm typecheck`·`pnpm lint`·웹 빌드 통과. 데스크톱(1440)·폰(390) 스크린샷 확인. vitest는 서버 변경 없음, 타이밍 테스트 4개가 전체 실행에서만 실패하고 단독 실행 시 통과.
확인 (2026-12-09): `p16-office` 4개(reduced-motion 에뮬레이션에서 기본은 계속 움직이고 '시스템 설정 따름'은 멈춤, 좌석·캐릭터 클릭→터미널 드로어·닫기·프로젝트에서 열기), 1400×800·900×800·1400×500 이름표 스크린샷, 드로어 슬라이드 스크린샷. 웹 typecheck·lint 통과.
남은 확인: 실제 Claude 터미널로 장시간 사용, 강아지·고양이 테마에서 10명 넘는 캐릭터의 움직임.

## P17. 스킬 옮기기 (사용자 요청 2026-12-09, 다른 PC로 이전)

- [x] 새 clone 환경 점검으로 찾은 설치 문제 수정: `.gitattributes`(LF 고정, UTF-16 `dev-bg.vbs`는 binary), `.gitignore`의 `logs/`·`transcripts/`를 루트 한정으로(테스트 fixture 4개 커밋 대상), 루트 `prepare`로 shared 빌드(pnpm 12는 루트 `postinstall`을 실행하지 않음)
- [x] 하네스 키에 스킬 하위 파일(`skill-file`, 예: `skills/<name>/references/x.md`, 깊이 6, 숨김 파일 제외) 추가. 목록에는 따로 나오지 않고 쓰기 경로(백업·이력)만 같이 쓴다
- [x] `POST /api/harness/export`: 고른 스킬(폴더의 텍스트 파일 전체, 1MB·200개 한도, 바이너리·`node_modules` 등은 제외 목록으로)과 명령을 JSON 묶음으로. 기기 경로는 담지 않는다
- [x] `POST /api/harness/import-preview`: 묶음을 zod로 검사하고 넣을 곳(계정 전역 또는 프로젝트)과 파일별로 비교(새로 추가·같음·내용 다름·가져올 수 없음). 경로 탈출·SKILL.md 없음·이름 오류는 그 항목만 막는다. 그 PC에만 있는 파일은 지우지 않고 알려준다
- [x] 스킬 보관함(사용자 요청 2026-12-09): AI Office 저장소의 `skill-store/` 폴더(`skills/<name>/…`, `commands/…` 일반 파일, `AI_OFFICE_SKILL_STORE`로 변경)에 올리기·받기·삭제. 올리기·삭제는 diff 확인 후 기존 `writeFile`(보관함 폴더를 config dir처럼 넘김: 해시 검사·백업·이력, `source: store`)로 쓰고, 받기는 보관함을 묶음으로 읽어 기존 가져오기 미리보기·쓰기 경로를 쓴다. 보관함은 스킬·명령 키만 받는다(CLAUDE.md·settings 거부). 삭제로 빈 폴더가 남지 않게 `writeFile`이 정리한다
- [x] `GET /api/skill-store`, `POST /api/skill-store/{bundle,upload-preview,write}`
- [x] 설정 > 스킬 옮기기 > "보관함 (git으로 공유)": 목록(파일 수·크기, 삭제) / 보관함에 올리기(원본 선택, 항목 체크, diff) / 보관함에서 받기(넣을 곳 선택, 새 항목만 기본 체크). 앞서 만든 파일 방식은 "파일로 주고받기"로 남김
- [x] 설정 > 스킬 옮기기 > "파일로 주고받기": 내보내기(원본 선택, 항목 체크, 파일 다운로드, 담지 못한 파일 표시) / 가져오기(파일 열기, 넣을 곳, 새 항목만 기본 체크, 내용 다름은 직접 골라야 함) → 변경 확인 다이얼로그 → 기존 쓰기 경로(`source: import`, 변경 이력 '가져오기')

확인 (2026-12-09, 보관함): vitest `skill-store.test.ts` 8개(없는 폴더에서 빈 목록·폴더 미생성, 올리기→파일 배치·같음, 목록·해시, 고친 원본은 내용 다름, 낡은 해시 409·스킬/명령 외 키 거부, 다른 PC 전역으로 받기, id별 묶음, 파일별 삭제→백업 확인·빈 폴더 정리). Playwright `p17-skill-transfer` 보관함 1개(올리기 diff 경로·취소 시 미기록·올리기 후 파일·같음 안내·고친 원본 덮어쓰기는 승인 후에만, 프로젝트로 받기 1개만, 삭제 취소/삭제·목록 갱신·받아 간 스킬은 그대로·원본 PC 파일 그대로). 데스크톱·삭제 다이얼로그·폰(390) 스크린샷 확인. 실제 용량: 이 PC 스킬 `graphify` 10개 파일 86KB, 명령 7개 28KB.

확인 (2026-12-09): vitest `harness-transfer.test.ts` 7개(키 분류, 내보내기·제외, 다른 전역 폴더로 새로 추가→쓰기→같음, 고친 스킬은 내용 다름+그 PC에만 있는 파일, 프로젝트 범위, 잘못된 묶음·항목). Playwright `p17-skill-transfer` 1개(내보내기 2개 선택→다운로드 파일 내용, 프로젝트로 1개만 가져오기→다이얼로그 키·파일 생성·이미 같음, 고친 SKILL.md는 내용 다름·기본 해제·diff에 바뀐 파일만·취소 시 그대로, 변경 이력 source import, 묶음이 아닌 파일 오류). 데스크톱·폰(390) 스크린샷 확인.

## P18. 하네스 재설계 + 전체 점검 수정 (2026-12-10, 사용자 요청 "하네스쪽이 이상하다")

근거(실사용 2주, 11-26~12-10 DB 조회): 앱으로 쓴 하네스 변경 2건(둘 다 11-26), 자동 제안 54건 중 53건 거절·1건 적용, 내 라이브러리 0건, 사용자는 하네스를 터미널의 Claude에게 직접 고치게 함(smbc는 BE·FE 하위 CLAUDE.md만 있어 앱이 하네스를 0으로 봄, 직접 친 `/commit-msg` 69회가 통계에서 0회). 방향: 앱은 **관찰(지도) + 터미널로 넘기기**, 편집기·diff 승인은 보조 경로로 유지.

- [x] 하네스 지도(ARCHITECTURE 5.1.1): `core/harness/map.ts`, `GET /api/harness/map`. 지시문(전역→루트→하위 폴더, `@import`), 스킬·명령(이름·설명 토큰, 30일 사용), 훅(파일별, 발동 수), 권한, MCP, 플러그인, "앱 밖에서 수정됨". 개요 화면을 지도로 교체(메뉴 이름 "지도")
- [x] 하위 폴더 CLAUDE.md를 하네스 파일로(키 `project:<dir>/CLAUDE.md`, 깊이 3, 의존성·빌드·숨김 폴더 제외): 목록·편집·쓰기·지도
- [x] 직접 친 슬래시 명령(`<command-name>`)을 스킬 사용으로 집계(지도, 스킬 화면, 점검)
- [x] 터미널에서 맡기기(ARCHITECTURE 5.7): `core/harness/ask.ts`, `POST /api/harness/ask-terminal`, `AskDialog`. 지도 항목·편집기·스킬·제안 상세·루트 CLAUDE.md 없음 배너에서 사용
- [x] 래칫 정밀도(ARCHITECTURE 9): 열린 제안은 `hook-error`·`health`·`manual`만, 나머지는 `pattern`(참고 패턴 탭, 배지 없음, "제안으로 올리기"). 잡음 걸러내기(거부·`tool_use_error`·`cd`, Esc 중단 제외). 실행기록 "규칙으로" 버튼(`POST /api/ratchet/manual`)
- [x] 점검: 미사용 판정에 명령 포함, 전역 스킬·명령은 config dir 단위로 모든 프로젝트 사용을 합쳐 판정
- [x] 내 라이브러리 삭제(`core/library.ts`, `LibraryView`, `/api/library/*`, 스킬 화면 "라이브러리에 저장"). 스킬 옮기기는 설정에서 하네스 메뉴 "스킬 공유" 탭으로 이동
- [x] 계정 비교(ARCHITECTURE 5.8): `core/harness/accounts.ts`, `GET /api/harness/accounts-compare`, 내 하네스 > 계정 비교(내용 묶음, 다른 계정 내용으로 맞추기 = diff 승인 쓰기)
- [x] 버그: 계정 config dir 링크가 서버 시작마다 계정 데이터(전역 CLAUDE.md·settings, 링크 대상 폴더)를 지우고 다시 복사하던 문제 → 없을 때만 링크·복사(`platform/paths.ts` `linkDir`)
- [x] 보안: WS·CORS Origin을 서버 포트·`server.webPort`의 루프백으로 한정, 훅 payload 비밀 마스킹(`core/secret-mask.ts`, 이슈 마스킹과 공용), 연결된 화면 없는 터미널 출력은 로그인 pty만 브로드캐스트, 로그인 pty resize 검증
- [x] 규칙 위반 정리: API 입력 zod(accounts·projects·units·ratchet 목록), 자식 프로세스는 `platform/process.ts`(`execFileText`/`execFileTextSync`)로, 경로 비교는 `samePath`
- [x] 웹: 재연결 대기 상한 15초, 오피스 좌석 병합 정리
- [x] 테스트: vitest 전체 `testTimeout` 15초(부하 시 타이밍 실패 완화)

확인 (2026-12-10): `pnpm typecheck`·`pnpm lint` 통과, vitest 358개 전부 통과(새 `harness/map.test.ts` 8개: 하위 폴더 키·`@import` 찾기·직접 친 명령·지도 순서와 토큰·앱 밖 수정 표시·맡기기 요청 파일/짧은 요청/잘못된 키·계정 비교, `ratchet.test.ts` 패턴·올리기·장면·잡음, `account-service.test.ts` 기존 데이터 보존). Playwright(4110/5190) p2·p3·p4·p5·p6·p17 + 새 `p18-harness-map` 3개(하위 폴더만 있는 모노레포 지도·node_modules 제외·편집기 열기·"Claude로 만들기"→요청 파일·새 터미널 첫 메시지·만든 뒤 배너 사라짐 / 실행기록 장면→열린 제안→터미널에서 고치기 / 계정 비교·스킬 공유 메뉴 이동) 24개 통과. 다른 서브에이전트가 p1·p7·p9·p16·p14-git-tab 22개 통과 확인. 실행 중인 앱 서버(4000)는 재시작하지 않았으므로 실제 앱 반영은 사용자가 재시작한 뒤 확인 필요.

## 나중에

분할 화면, 커맨드 팔레트, pm2/부팅 자동 시작(`dev:bg`와 역할 정리, Linux는 `docs/deploy-linux.md`의 systemd), PWA 푸시, 설정 내보내기/가져오기(스킬·명령은 P17에서 됨, 남은 것: 전역 CLAUDE.md·settings), 연결된 인스턴스(여러 기계를 한 대시보드에서).

남은 확인: vitest 타이밍 테스트 2개(헬스체크 느림 판정, test-gate)가 전체 실행 부하에서 간헐 실패 — 기준 시간 완화 검토, 실제 Linux 미니 PC 배포(`/proc`·`ss`·온도·프로세스 그룹 종료·원격 로그인), `pnpm e2e:live`(오류 분석), macOS, node-pty 정식 1.2.0 재확인. 변경 확인 다이얼로그의 적용 시점 문구는 CLAUDE.md / 그 밖으로만 나뉘어 있고 근거가 문서 확인뿐이라, 항목별(권한·훅·env·model·스킬·명령·MCP·하위 폴더 CLAUDE.md) 실측 후 문구를 세분할지 결정(ARCHITECTURE 5.4).
