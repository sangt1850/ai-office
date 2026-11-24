# AI Office

개발자 1인용 로컬 멀티 에이전트 오케스트레이터. 프로젝트(여러 repo 묶음)마다 콘솔 1개에서 대화하면, 오케스트레이터가 판단해서 repo별 Claude Code 에이전트에 일을 나눠 맡긴다.

- 상세 설계: `docs/ARCHITECTURE.md` (기준 문서. 충돌 시 이 문서가 우선)
- UI 설계: `docs/UI.md`
- 진행 계획과 체크리스트: `docs/PLAN.md` (작업 시작 전 현재 Phase 확인, 완료 시 체크)
- PoC 결과: `docs/poc.md` (P1에서 작성)

## 확정된 결정 (바꾸려면 사용자에게 먼저 확인)

1. CLI는 **Claude Code만** 사용한다. Codex, Gemini 어댑터를 만들지 않는다.
2. 에이전트는 **사용자가 구성하지 않는다**. unit(repo 또는 하위 폴더)마다 필요할 때 자동 생성한다.
3. 작업은 unit의 **현재 브랜치에서 직접** 한다. worktree를 쓰지 않는다. unit당 동시 작업은 1개(큐).
4. 모든 에이전트는 headless `claude -p` + **stream-json 입출력**으로 실행한다. stdin은 세션이 끝날 때까지 열어둔다.
5. 권한 요청과 실행 중 지시 주입은 **stream-json control 프로토콜**로 처리한다. MCP permission 도구를 쓰지 않는다.
6. 오케스트레이터는 `wait` 폴링을 하지 않는다. 작업 완료는 **서버가 오케 세션에 주입**한다.
7. 사용량 절감이 기본값이다. 포커스 unit이면 오케를 거치지 않는다. 모델 기본값은 오케 sonnet, unit sonnet(effort low), one-shot haiku.
8. 1순위 플랫폼은 **Windows**(Git Bash/PowerShell). macOS/Linux도 동작해야 한다.

## 금지

- Multica(github.com/multica-ai/multica) 코드 복사 금지. 라이선스상 UI 코드를 쓰면 Multica 브랜딩을 유지해야 한다. 개념과 프로토콜만 참고하고 직접 구현한다.
- `claude --resume latest`, `--continue` 금지. 세션 ID는 항상 서버가 발급하고 명시한다.
- 경로 하드코딩 금지. 경로는 config나 DB 값에서 `path` 모듈로 조합한다.
- OS 분기는 `packages/server/src/platform/` 밖에 두지 않는다.
- CLI 출력을 신뢰하지 않는다. 모든 이벤트는 zod로 파싱하고, 모르는 이벤트는 버리지 말고 raw로 보관한다.
- 서버 데이터를 Zustand에 저장하지 않는다(TanStack Query가 소유).
- 범위 밖 기능(테마, 사무실 시각화, Slack, 칸반 우선 화면 등)을 PLAN.md에 없는데 추가하지 않는다.

## 구조

```
packages/
  shared/   zod 스키마와 타입 (API, WS 이벤트, AgentEvent). 런타임 의존성 최소
  server/   Fastify + WS + SQLite + Claude 실행 + MCP
    src/platform/     OS 차이 (spawn, 경로, 셸)
    src/claude/       Runner, 파서, control 프로토콜, 세션
    src/core/         project, unit, thread, task, queue, orchestrator
    src/mcp/          오케·unit용 MCP 서버
    src/git/          기준점, diff, 커밋, 되돌리기
    src/api/          REST 라우트, WS
    src/db/           마이그레이션(SQL 파일), 리포지토리
  web/      Vite + React + shadcn/ui + Tailwind v4
tools/
  fake-claude/      fixtures를 재생하는 가짜 CLI (테스트용)
fixtures/           실제 claude stream-json 녹화본
```

## 명령

```bash
pnpm install
pnpm dev            # server(4000) + web(5173)
pnpm test           # vitest (fake-claude 사용, 토큰 소비 없음)
pnpm typecheck
pnpm lint
pnpm test:live      # 실제 claude 호출. 필요할 때만 수동 실행
```

## 코딩 규칙

- TypeScript strict, `any` 금지. 외부 입력(HTTP, WS, CLI 출력, config, LLM 결과)은 모두 zod 파싱.
- 서버 모듈은 이벤트를 EventBus로 발행하고, WS 계층이 브로드캐스트한다. 모듈끼리 WS를 직접 호출하지 않는다.
- DB 마이그레이션은 `src/db/migrations/NNN_name.sql`로만 추가한다. 기존 파일은 수정하지 않는다.
- 자식 프로세스는 반드시 `platform.spawn`으로 실행한다(Windows `claude.cmd` 처리, UTF-8, 종료 처리 포함).
- stdout 리더를 먼저 붙이고 나서 stdin에 쓴다(Windows 파이프 데드락 방지).
- 테스트는 fake-claude 기반으로 작성한다. 실제 claude가 필요한 테스트는 `*.live.test.ts`로 분리한다.
- UI 텍스트는 한국어. 코드, 커밋 메시지, 로그는 영어.
- 작업을 마치면 `pnpm typecheck && pnpm test`를 돌리고, 실행한 것과 건너뛴 것을 보고한다.
