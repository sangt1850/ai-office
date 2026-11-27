# AI Office 진행 계획 (v3: 터미널 관리 + 하네스)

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
- [ ] 현재 작업 트리를 기능별로 커밋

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

## 나중에

분할 화면, 커맨드 팔레트, pm2/부팅 자동 시작, 다크/라이트 테마 전환, PWA 푸시.
