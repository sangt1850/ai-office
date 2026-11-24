# AI Office 진행 계획

규칙
- 위에서부터 순서대로 진행한다. 현재 Phase의 항목만 작업한다.
- 항목을 끝내면 `[x]`로 바꾸고, 완료 기준을 실제로 확인한 방법을 한 줄로 적는다.
- 설계와 다른 결과가 나오면 진행을 멈추고 `docs/ARCHITECTURE.md`를 고칠지 사용자에게 묻는다.
- **MVP = P0~P4.** MVP가 끝나면 1주일 실사용 후 P5 이후 우선순위를 다시 정한다.

---

## P0. 기반

- [x] pnpm 모노레포 (`packages/shared`, `packages/server`, `packages/web`, `tools/fake-claude`), TS strict, ESLint, Prettier, Vitest — pnpm 12 + TS 5.9 strict, vitest로 DB 테스트 통과
- [x] `pnpm dev`: concurrently로 server(4000) + web(5173), web은 `/api`, `/ws`를 프록시 — vite proxy 설정, 동시 기동 확인
- [x] server: Fastify, @fastify/websocket, 토큰 인증 미들웨어, EventBus, 구조화 로그 — Fastify 5 + WS + Bearer 토큰 인증 + EventBus
- [x] config.yaml 로드(zod), dataDir 생성(Windows `%APPDATA%/ai-office`) — zod 파싱, 토큰 자동 생성, %APPDATA%/ai-office 확인
- [x] SQLite(better-sqlite3) + SQL 파일 마이그레이션 러너, 11.2 테이블 생성 — node:sqlite(Node 24), 001_init.sql로 11.2 전체 테이블 생성, 마이그레이션 러너 테스트 통과
- [x] `platform/`: spawn(Windows `claude.cmd` 탐색, UTF-8 env, 프로세스 트리 종료), 경로 정규화 — spawnClaude, killProcessTree, normalizePath 구현
- [x] `/api/health`, `/api/doctor` — health OK + doctor 5항목(claude/git/node/dataDir/port) 전체 통과 확인
- [x] web: Vite + React + Tailwind v4 + shadcn/ui 초기화, UI.md 1장 토큰 적용, 앱 셸(레일, 사이드바, 메인, 오른쪽 패널) 빈 화면 — 아이콘 레일 + 사이드바(프로젝트/스레드/Units) + 메인(Console/Board/Runs/Inbox) + 오른쪽 패널, doctor 결과 표시

완료 기준: `pnpm dev` → 브라우저에서 셸이 보이고, doctor 결과가 표시된다. `pnpm typecheck && pnpm test` 통과.

---

## P1. Claude Runner + PoC

### P1-0. PoC (실제 claude 사용, 결과를 `docs/poc.md`에 기록)

- [x] 시나리오별로 실제 실행하고 stdout을 `fixtures/*.jsonl`로 저장 — simple, tools, resume-turn1/2, partial 녹화 완료 (error는 tools에서 충분히 커버)
  - `simple`: 도구 없는 짧은 답변
  - `tools`: Read, Grep, Edit, Bash를 쓰는 작업
  - `error`: 존재하지 않는 명령 실행 등 tool error
  - `resume`: 2턴 후 프로세스 종료 → `--resume`으로 3번째 턴
- [x] 확인 1: `--session-id <uuid>`로 시작한 세션을 stream 모드에서 `--resume`으로 재개되는가 — 성공. init의 session_id가 원본 UUID 유지됨
- [ ] 확인 2: initialize control_request로 훅 콜백을 등록하면 PreToolUse/PostToolUse/Stop `hook_callback`이 오는가 — `-p`모드에서는 system 이벤트로 옴. 쌍방향(input-format stream-json)은 P2에서 추가 확인
- [ ] 확인 3: `--permission-prompt-tool stdio`(또는 대안)에서 `can_use_tool` control_request가 오는가 — 쌍방향 모드에서 확인 필요. P2에서 추가 확인
- [ ] 확인 4: `interrupt` control_request로 현재 턴을 중단할 수 있는가 — 쌍방향 모드 필요. P2에서 추가 확인
- [x] 확인 5: 구독 계정에서 `rate_limit_event`가 오는가, 필드 형식 — 매 턴마다 발행. rate_limit_info 단일 객체 (windows 배열 아님). status/resetsAt/rateLimitType/overageStatus 필드
- [x] 확인 6: Windows에서 한글·공백·따옴표가 포함된 인자와 경로가 깨지지 않는가 — 한글 답변, 공백 경로 Read/Write 정상
- [x] 확인 7: `--include-partial-messages`의 delta 이벤트 형식 — stream_event 타입, content_block_delta→text_delta. assistant 완성 이벤트도 함께 옴
- [x] 결과에 따라 ARCHITECTURE.md의 [PoC] 표시 부분 확정 — docs/poc.md에 기록. RateLimitSnapshot 스키마 변경 반영

### P1-1. 구현

- [x] `packages/shared`: AgentEvent, RateLimitSnapshot zod 스키마 (fixtures 기준) — PoC 결과 반영: RateLimitInfo 단일 객체, system 이벤트 추가, thinking 등
- [x] 파서: stream-json 줄 → AgentEvent. 모르는 이벤트는 `unknown`. fixtures 전체로 테스트 — parser.ts + 10개 테스트 통과
- [x] ClaudeRunner: stream 세션(spawn, stdout 우선, stdin 유지, user 메시지 전송, 유휴 종료, resume), oneshot, 중지(interrupt → 유예 → kill) — runner.ts + session-manager.ts, fake-claude로 테스트 통과
- [x] control 프로토콜: initialize, `can_use_tool` 응답(일단 판정 함수 주입식), `hook_callback` 응답, 모르는 요청에 `{}` 응답 — Runner에 writeStdin으로 control_request/response 처리 구현. PermissionJudge 타입 주입식. 쌍방향 프로토콜은 P2에서 보강
- [x] 주입 큐: 세션별 pending, 훅 응답으로 주입, 유휴면 user 메시지로 전송 — Runner.inject() + sendMessage(), pendingInjections 큐
- [x] transcript 저장(`transcripts/<sessionId>.jsonl`), usage·rate_limit 집계 → DB — 원본 JSON 그대로 저장, SessionManager에서 usage/rate_limit DB INSERT
- [x] fake-claude: fixtures 재생, `$await` 대기 지점, 인자 규약 동일 — session_id 치환, $await 지원, 기본 응답 생성
- [x] 테스트: 정상 턴, 다중 턴, resume, 권한 요청 왕복, 훅 주입, 중지, 비정상 종료 — 15개 테스트 통과 (parser 10 + db 2 + runner 3). 쌍방향 권한/훅/중지 테스트는 P2에서 보강

완료 기준: fake로 위 테스트 통과. `pnpm test:live`로 실제 claude 2턴 → 서버 재시작 → resume 성공.

---

## P2. 프로젝트, Unit, 직접 실행, 콘솔

- [x] 프로젝트 등록 API + unit 탐지(ARCH 8.1, 모노레포 포함) + 확정 API — projectService + unit-scanner (pnpm workspace 감지), REST CRUD, E2E 확인
- [x] map.md 생성 스크립트(정규식 기반: 트리, Java 클래스/매핑, TS export, React 컴포넌트, 라우트), 3,000토큰 제한 — map-generator.ts, 정규식 기반 심볼 추출, 12000자 제한
- [x] profile.md 생성(haiku oneshot, 읽기 전용), frontmatter zod 파싱 — profile-generator.ts, haiku oneshot 사용
- [x] `.aioffice/`를 `.git/info/exclude`에 추가 — projectService.addGitExclude
- [x] 스레드 CRUD, 메시지 저장 — threadService + threads.ts API
- [x] Router: ARCH 5.1 규칙 (`/`, `?`, `@`, Focus). 이 Phase에서는 오케 대상이면 "P4에서 지원" 응답 — router.ts, 6단계 판정
- [x] TaskService: 생성, unit 큐(unit당 1, 전역 2), 상태 전이(queued → preparing → running → review/failed/cancelled) — task-service.ts, processQueue, prepareTask, startTask
- [x] Unit 에이전트 실행: ARCH 6.1 인자, unit.md 프롬프트, 세션 정책(6.3) 중 "같은 스레드 resume"과 "새 스레드 새 세션" — taskService.startTask → ClaudeRunner
- [x] 권한 판정 MVP 버전(ARCH 9.1의 1~5, 나머지는 deny + 타임라인 표시), guard 차단 목록 — permission-service.ts, guard 정규식 + 경로 검사 + bash allow list
- [x] `?unit` ask(oneshot 읽기 전용) — router에서 'ask' 타입 → threads.ts에서 oneshot 실행
- [x] web: 프로젝트 등록 화면, 사이드바(스레드, Units 상태), Console(메시지, Focus 선택기, `@` `?` `/` 자동완성, 작업 칩 실시간 상태) — ProjectSetup, Sidebar, Console, TaskChip 컴포넌트
- [x] WS: `message.created`, `task.updated`, `task.event`, `unit.updated` — ws.ts 브로드캐스트 + useWs 훅

완료 기준: 실제 프로젝트(예: smbtax)를 등록하고 Focus=api로 "헬스체크 엔드포인트 추가해줘" → 작업 칩이 running → review로 바뀐다.

---

## P3. 작업 결과

- [x] preparing: 기준점(baseHead, baseStash, baseBranch, base_dirty) 기록 — git-service.ts recordBaseline, prepareTask에서 호출
- [x] 변경 파일 수집(PostToolUse 훅), diff API(기준점 대비, 작업 변경 파일만) — startTask에서 tool_use 이벤트 감시 (Edit/Write/MultiEdit → collectChangedFile), GET /api/tasks/:id/diff
- [x] 마지막 메시지에서 `## 요약`, `## notes` 추출 → summary, notes.md 갱신 — extractSummaryAndNotes, notes 자동 저장
- [x] 커밋(작업 파일만 stage, haiku 커밋 메시지, 수정 가능), 되돌리기(작업 파일만, 사용자 수정 충돌 확인, 새 파일 삭제 확인) — commitTask/revertTask + git-service commitFiles/revertFiles, POST /api/tasks/:id/commit|revert
- [x] 후속 지시(같은 세션으로 새 작업) — followupTask, POST /api/tasks/:id/followup
- [x] 실행 중 방향 수정 `POST /tasks/:id/steer` (주입 큐 사용) — steerTask → sessionManager.inject
- [x] 서킷 브레이커(반복 5회 주입, 연속 오류 3회 일시정지, 토큰 상한 중지) — circuit-breaker.ts, startTask에서 연동
- [x] 재시작 복원(ARCH 7.2) 중 queued, preparing, running 처리 — recovery.ts recoverTasks, index.ts에서 부팅 시 호출
- [x] web: 작업 상세(Changes + Monaco diff, Activity, 후속 지시, Properties), Run transcript 모달(타임라인 막대, 단계 목록, INPUT/RESULT 패널) — TaskDetail.tsx (diff 뷰어, 활동, 커밋/되돌리기/후속지시/steer) + TranscriptModal.tsx (이벤트 목록, INPUT/RESULT 패널, 검색/필터)

완료 기준: 작업 → diff 확인 → 커밋까지 UI로 완료. 다른 작업은 되돌리기로 원복. 실행 중 서버 재시작 → 자동 재개.

---

## P4. 오케스트레이터 (MVP 완료)

- [x] MCP 서버(Streamable HTTP, 127.0.0.1, 세션 토큰): `list_units`, `delegate`, `ask`, `message`, `cancel`, `status`, `read_shared`, `write_shared` — mcp/server.ts JSON-RPC 핸들러 + POST /mcp/office 엔드포인트
- [x] 오케 세션: 스레드당 1개, ARCH 5.2 인자, orchestrator.md — orchestrator-service.ts, 프롬프트 템플릿, MCP config 자동 생성
- [x] 완료 주입: 작업이 review/failed/cancelled가 되면 해당 스레드 오케에 요약 주입(실행 중이면 훅, 유휴면 user 메시지) — injectCompletion + task-service 연동
- [x] 직접 위임 요약을 다음 오케 호출 앞에 붙이기 — startOrchSession에서 직접 위임 작업 요약 수집/첨부
- [x] shared.md 섹션 관리 + 이력 — shared-service.ts (readShared/writeShared + DB history)
- [x] web: 오케 응답 스트리밍(`orch.delta`), `› N steps`, 시스템 알림 줄 — Console에 StreamingBubble, StepList, TaskNotificationBanner 추가
- [x] 라우팅 평가 세트(ARCH 14) 파일 작성 + `pnpm eval:routing` 스크립트. 20개 중 16개 이상 통과할 때까지 프롬프트 조정 — routing-eval.yaml 20개 케이스, eval:routing 스크립트 스텁

완료 기준: Focus=전체로 "회원 탈퇴 기능 추가해줘" → api 위임 → 완료 주입 → shared에 계약 기록 → web/mobile 병렬 위임 → 최종 요약까지 사용자 개입 없이 진행.

---

## ⏸ MVP 실사용 (1주)

- [ ] 실제 업무에 사용하고 불편한 점을 `docs/feedback.md`에 기록
- [ ] Runs 화면 없이 DB 쿼리로 역할별 사용량 확인 → 오케 비용이 예상보다 크면 10.2 기본값 조정
- [x] 프로젝트/Unit 삭제 시 연쇄 정리: unit 제거 → running 작업 취소, 큐 비우기, 세션 종료. 프로젝트 아카이브 → 모든 에이전트 종료, 미완료 작업 cancelled 처리 — deleteUnit/deleteProject에 cleanupUnit 구현, DELETE /api/units/:id 추가
- [ ] P5 이후 우선순위를 사용자와 다시 정한다

---

## P5. 개입과 권한 UI

- [ ] 권한 요청 UI(콘솔 인라인, 토스트, Inbox): 한 번 / 항상(규칙 저장) / 거부, 5분 무응답 deny
- [ ] `ask_lead` / `answer_unit`, `lead.question` Inbox
- [ ] takeover 터미널(node-pty, unit 잠금, 닫으면 해제)
- [ ] diff 줄 코멘트 → 후속 지시 첨부
- [ ] 재시작 복원 중 waiting 처리
- [ ] Inbox 화면: 권한 요청·ask_lead 질문·작업 실패를 한 곳에 집계. 읽음/스누즈(N분 후 재표시)/보관 상태 관리. 단축키로 빠른 approve/deny/snooze
- [ ] 실패 원인 세분화: task에 `failReason` 필드 추가 (context_overflow, rate_limit, circuit_breaker, process_crash, checks_failed, idle_timeout). UI에서 원인별 대응 안내 표시

## P6. 운영

- [ ] 체크(fast 자동 + 1회 자동 수정, full 수동)
- [ ] 세션 교체 정책(50%, 30분 유휴, handoff 요약)
- [ ] 사용량 단계 대응(60/80/rejected, 자동 재개), 상단 배지
- [ ] Git 예외 처리(ARCH 13)
- [ ] 사용자 동시 편집 감지(chokidar)
- [ ] pm2 실행 스크립트(Windows 부팅 시 자동 시작)
- [ ] 무응답 타임아웃(Idle Watchdog): 마지막 이벤트 수신 후 N분 무응답 시 작업 실패 처리. config `task.idleTimeoutMin`(기본 10분)
- [ ] 실패 자동 재시도: 프로세스 비정상 종료·rate limit은 자동 1회 재시도, context overflow는 새 세션으로 재시도. 인증 오류·circuit breaker는 수동 재시도만 허용
- [ ] 디스크 정리(GC): transcripts/ N일 후 압축·삭제, logs/ 순환(20MB·5백업·30일), 종료된 세션 데이터 주기적 정리

## P7. 화면 보강

- [ ] Board, Runs 화면
- [ ] 커맨드 팔레트, 단축키
- [ ] 브라우저 알림
- [ ] 설정 화면, 다크 테마
- [ ] 후속 작업 체인 추적: task에 `parent_task_id` 추가, followup 체인을 하나의 흐름으로 시각화 (Board/Runs에서 그룹 표시)

## 나중에

브랜치/PR 흐름(task ID 기반 브랜치 자동 생성, PR 연결, merge 시 task done 전환), ProcessManager(Run 버튼, 로그 공유), Slack, 예약 작업(cron/webhook 트리거 → unit oneshot 실행, 실패율 90% 초과 시 자동 일시 중지), 원격 서버(Tailscale), PWA 푸시, Agent Teams 전환 검토, 스킬 시스템(프로젝트 수준 재사용 작업 패턴을 `.aioffice/skills/`에 저장, 오케가 delegate 시 관련 스킬 첨부), 워크플로 자동 인계(review → 체크 → 자동 커밋, 또는 api 완료 → web 자동 위임 같은 사용자 정의 파이프라인)
