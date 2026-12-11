# AI Office

개발자 1인용 로컬 앱. 여러 프로젝트의 **Claude Code 터미널을 한 화면에서 관리**하고, 프로젝트마다 **하네스(CLAUDE.md, skills·commands, hooks, 권한)를 세팅·관찰·개선**하도록 돕는다. v3.1부터 PC·프로젝트 **운영 관찰**(대시보드, 오류 이슈, 개발 서버, 헬스체크, Git)과 **원격 접속**(집 미니 PC)을 포함한다.

- 상세 설계: `docs/ARCHITECTURE.md` (기준 문서. 충돌 시 이 문서가 우선)
- UI 설계: `docs/UI.md`
- 진행 계획과 체크리스트: `docs/PLAN.md` (작업 시작 전 현재 Phase 확인, 완료 시 체크)
- 실사용 피드백: `docs/feedback.md`
- 이전 설계(멀티 에이전트 오케스트레이터, 폐기): `docs/archive/`. 참고만 하고 되살리지 않는다.

## 확정된 결정 (바꾸려면 사용자에게 먼저 확인)

1. CLI는 **Claude Code만** 사용한다. Codex, Gemini 어댑터를 만들지 않는다.
2. 프로젝트마다 **Claude Code 터미널**을 띄워 쓴다(탭으로 여러 개 가능). 작업 분배는 Claude Code 자체 서브에이전트에 맡기고, 앱은 오케스트레이터·작업 큐·위임 MCP를 만들지 않는다.
3. 터미널은 **node-pty로 `claude` CLI를 그대로 실행하고 xterm.js로 보여준다**(headless `-p`나 채팅 UI가 아니다). 사용자가 평소 쓰는 터미널 UX(plan mode, `/` 명령 등)를 그대로 유지한다. 앱이 입력을 가로채거나 바꾸지 않는다.
4. 상태 파악은 **Claude Code 훅 → 앱 서버 HTTP 보고**로 한다. 화면 출력(ANSI)을 파싱해서 상태를 추측하지 않는다.
5. 실행 기록은 **Claude Code가 남기는 transcript 파일을 읽는다**. 앱이 대화 내용을 따로 저장하지 않는다.
6. 하네스 변경은 **완전 수동 승인**이다. 앱은 감지·분류·초안·정리 제안까지만 하고, 추가·수정·삭제는 모두 diff 미리보기 → 사용자 승인 후에만 쓴다. 자동 적용·자동 삭제 모드를 만들지 않는다. 사용자가 직접 고친 내용을 덮어쓰지 않는다. 기본 수정 경로는 **터미널의 Claude에게 맡기기**다(P18): 앱은 요청 파일을 만들어 새 터미널을 열 뿐이고, 파일은 Claude Code가 사용자의 터미널 승인을 받아 고친다. 앱은 결과를 하네스 지도·변경 이력으로 관찰한다.
7. 프로젝트마다 **개인 모드**(`.claude/settings.local.json`, 커밋 안 됨)와 **팀 모드**(`.claude/settings.json`, `CLAUDE.md`, 커밋 대상)를 고른다. 기본은 개인 모드. 앱 상태 보고 훅은 항상 개인 모드로 설치한다.
8. 앱이 직접 Claude를 부르는 것은 bootstrap, 래칫 초안, 점검, 대화형 수정(Claude에게 수정 요청), 오류 이슈 분석뿐이고 **oneshot**으로 부른다. 기본 모델은 haiku, 대화 패널에서 sonnet을 고를 수 있다. 이때 Claude는 초안만 만들고 파일을 쓰지 않는다. 평소 사용량은 터미널을 직접 쓰는 것과 같아야 한다.
9. 1순위 플랫폼은 **Windows**(Git Bash/PowerShell)와 **Linux**(미니 PC 홈 서버 배포). macOS도 동작해야 한다. 훅 스크립트는 셸 스크립트가 아니라 **Node**로 작성한다.
10. 실행 모드는 **로컬 전용(기본)**과 **원격 허용** 두 가지다. 원격 허용은 관리자 계정(ID/비밀번호, scrypt 해시)과 허용 IP 목록으로 보호하고, HTTPS는 Tailscale·리버스 프록시에 맡긴다. DB는 인스턴스마다 로컬 SQLite이고 원격 DB를 두지 않는다. 다중 사용자 계정은 만들지 않는다.
11. 운영 관찰(대시보드, 시스템·디스크, 오류 이슈, 개발 서버·포트, 헬스체크, Git 현황)은 **읽고 보여주기**와 **사용자가 누른 동작**(개발 서버 시작·중지, 확인 후 프로세스 종료, 프로젝트 Git 탭의 fetch·pull·commit·push, 브랜치 전환·생성·삭제, 충돌 해결, 저장소 `git init`·원격 추가, Git 계정을 저장소의 로컬 git config에 적용)만 한다. 앱은 프로젝트 소스 코드와 로그 파일을 직접 쓰거나 지우지 않는다(Git 탭이 바꾸는 것은 git 작업 결과뿐이고, 커밋할 파일은 사용자가 고른다). 오류 분석 결과는 텍스트로만 보여주고, 수정은 사용자가 터미널에서 한다.

## 금지

- Multica(github.com/multica-ai/multica) 코드 복사 금지. 개념만 참고하고 UI는 직접 구현한다.
- 사용자 전역 설정(`~/.claude.json`, `~/.claude/settings.json`)을 사용자 승인 없이 바꾸지 않는다. `claude mcp add -s user` 같은 전역 등록 금지.
- `claude --continue`, `--resume latest` 금지. 재개는 transcript에서 고른 세션 ID를 명시한다.
- 경로 하드코딩 금지. 경로는 config, DB 값, `platform/`의 헬퍼에서 `path` 모듈로 조합한다.
- OS 분기는 `packages/server/src/platform/` 밖에 두지 않는다.
- Claude Code 내부 형식(훅 입력, transcript, settings 스키마)을 신뢰하지 않는다. 파서는 `src/claude/` 한 곳에 두고 zod로 파싱하며, 모르는 필드·이벤트는 버리지 말고 raw로 보관한다.
- 범위 밖 기능(Slack·웹훅, 오케스트레이션 부활, 에이전트(`.claude/agents`) 관리 부활 등)을 PLAN.md에 없는데 추가하지 않는다. 화면·터미널 테마는 사용자 요청으로 P12에서, 오피스 화면(터미널 상태를 캐릭터로 보여주는 living-scene)은 P16에서 들어왔다. 오피스는 상태를 보여주기만 하고 작업을 분배하지 않는다.

## 구조

```
packages/
  shared/   zod 스키마와 타입 (API, WS 메시지, 훅 이벤트, 모델). 런타임 의존성 최소
  server/   Fastify + WS + SQLite + node-pty
    src/platform/     OS 차이 (spawn, pty·pty env, 경로, 프로세스 종료, sysinfo, 포트, 디스크)
    src/claude/       oneshot runner, stream-json 파서, 훅 입력 파서, transcript 읽기·분석
    src/core/         project, terminal, status, session, account, auth, harness/(파일·검증·병합·쓰기·assist·map·ask·accounts·transfer), hook-library, bootstrap, runs, ratchet, health, skill-store, docs
    src/core/ops/     운영 관찰: metrics, disk-usage, devserver, ports, probes, git-status, issues/(parse·mask·store·tailer·assist)
    src/api/          REST 라우트, WS
    src/db/           마이그레이션(SQL 파일), 연결
  server/hook-library/  Claude Code가 실행하는 훅 스크립트(Node, 의존성 없음)
  web/      Vite + React 19 + Tailwind v4 + xterm.js (lib/nav.ts 메뉴 정의, lib/themes.ts 테마)
scripts/            dev-bg(백그라운드 실행), kill-ports, 바로가기 생성
tools/
  fake-claude/      fixtures를 재생하는 가짜 CLI (oneshot 테스트용)
fixtures/           실제 claude 출력 녹화본(stream-json, hooks/, transcripts/)
e2e/                Playwright E2E (*.live.spec.ts는 실제 claude)
docs/archive/       폐기된 오케스트레이터 설계
```

## 명령

```bash
pnpm install
pnpm dev            # server(4000) + web(5173)
pnpm dev:bg         # 같은 것을 백그라운드로 (이전 실행 종료 후 시작, 출력은 logs/dev-*.log)
pnpm dev:stop       # dev:bg로 띄운 것 종료
pnpm test           # vitest (fake-claude 사용, 토큰 소비 없음)
pnpm typecheck
pnpm lint
pnpm test:live      # 실제 claude 호출. 필요할 때만 수동 실행
pnpm e2e            # Playwright E2E (가짜 CLI, 격리 데이터 폴더, 포트 4100/5180)
pnpm e2e:live       # 실제 claude(haiku)로 도는 E2E. 소량 토큰 사용
pnpm build && pnpm start   # 빌드한 웹까지 서버 한 포트(4000)로 제공 (미니 PC 배포, docs/deploy-linux.md)
pnpm admin:reset    # 원격 접속 관리자 계정·세션 초기화 (서버 PC에서)
```

## 코딩 규칙

- TypeScript strict, `any` 금지. 외부 입력(HTTP, WS, 훅 보고, transcript, settings 파일, config, LLM 결과)은 모두 zod 파싱.
- 서버 모듈은 이벤트를 EventBus로 발행하고, WS 계층이 브로드캐스트한다. 모듈끼리 WS를 직접 호출하지 않는다.
- DB 마이그레이션은 `src/db/migrations/NNN_name.sql`로만 추가한다. 기존 파일은 수정하지 않는다. 폐기된 테이블(task, session 등)도 기존 마이그레이션을 고치지 말고 새 마이그레이션으로 정리한다.
- 자식 프로세스는 `platform`의 헬퍼로만 실행한다: claude는 `spawnClaude`/`spawnClaudePty`(Windows `claude.cmd` 처리, UTF-8, 종료 처리 포함), 개발 서버 등 그 밖의 명령은 `spawnProcess`. pty env는 `ptyEnv()`, 일반 자식 env는 `childEnv()`(Claude Code 표식 제거)를 거친다.
- 하네스 파일 쓰기는 `core/harness`의 쓰기 함수 하나로만 한다(diff 생성, 백업, 변경 이력 기록을 한 곳에서).
- 테스트는 fake-claude와 임시 디렉터리 기반으로 작성한다. 실제 claude가 필요한 테스트는 `*.live.test.ts`로 분리한다.
- 웹은 현재 컴포넌트 로컬 state + `api()` 호출을 쓴다. Zustand에는 UI 상태(선택, 탭, 접힘)만 둔다. 서버 데이터 캐시가 필요해지면 TanStack Query를 도입한다.
- UI 텍스트는 한국어. 코드, 커밋 메시지, 로그는 영어.
- 작업을 마치면 `pnpm typecheck && pnpm test`를 돌리고, 실행한 것과 건너뛴 것을 보고한다.
