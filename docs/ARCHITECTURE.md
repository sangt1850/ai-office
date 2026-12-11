# AI Office 아키텍처 (기준 문서)

버전: v3.3 (2026-12-10, 하네스 재설계 P18·점검 수정 반영) / v3.2 (2026-12-03, 테마·실사용 개선 반영, 문서 정리) / v3.1 (2026-11-27, 운영 관찰·원격 접속 추가) / v3.0 (2026-11-26) | 멀티 에이전트 오케스트레이터 설계(v2, `docs/archive/`)를 대체한다.

표시 규칙: **[확인]** = 현재 설치된 Claude Code 버전에서 실제 동작을 확인한 뒤 확정한다. 결과는 `docs/poc.md`에 추가하고, 다르면 이 문서를 고친다. 이 문서의 [확인] 항목은 모두 Claude Code 2.1.332에서 확인을 마쳤다(`docs/poc.md` "v3 확인" 이후). Claude Code를 올리면 `pnpm test:live`로 다시 녹화해 비교한다.

진행 상황과 검증 내역은 `docs/PLAN.md`, 화면 설계는 `docs/UI.md`를 본다.

---

## 1. 목표와 범위

### 1.1 해결하려는 문제

사용자는 여러 프로젝트(smbtax, crm, church 등)에서 Claude Code 터미널을 동시에 띄워 개발한다. 두 가지가 불편하다.

첫째, 터미널이 여러 개면 **어느 프로젝트가 나를 기다리는지** 알기 어렵다. 권한 요청이나 완료를 놓치고 한참 뒤에 발견한다.

둘째, 프로젝트마다 **하네스**(CLAUDE.md, 스킬·명령, 훅, 권한 설정)가 제각각이고, 에이전트가 같은 실수를 반복해도 그걸 규칙으로 바꾸는 과정이 수작업이다.

셋째, 앱을 로컬 PC와 집 미니 PC(Linux 홈 서버)에서 함께 쓰려는데 **PC 전체 상황**(CPU·RAM·디스크 과부하, 떠 있는 개발 서버와 포트, 서버 생존, git 상태)과 **프로젝트 오류**(에러 로그, SQL 오류)를 한 화면에서 보기 어렵다. 로그는 프로젝트마다 흩어진 파일이라 같은 오류가 몇 번, 언제부터 나는지 알기 어렵다. 이것은 14~19절의 운영 관찰과 원격 접속으로 다룬다(v3.1).

### 1.2 방향 전환 이유 (v2 → v3)

v2는 앱이 오케스트레이터를 두고 repo별 에이전트에 일을 나눴다. 이건 Claude Code 자체 서브에이전트와 겹치는 영역이고, headless stream-json 구현 때문에 plan mode나 `/` 명령 같은 Claude Code 고유 UX를 잃었다. v3는 작업 분배를 Claude Code에 맡기고, 앱은 Claude Code가 직접 해주지 않는 **여러 터미널 관리**와 **하네스 관리**에 집중한다.

### 1.3 원칙

1. **터미널은 그대로**: 앱 안의 터미널은 평소 쓰는 `claude`와 똑같이 동작해야 한다.
2. **관찰은 공식 경로로**: 훅과 transcript 파일로 상태를 안다. 화면 출력을 긁지 않는다.
3. **하네스는 사용자 소유**: 앱은 제안하고, diff를 보여주고, 승인받아 병합한다.
4. **지금보다 비싸지 않게**: 앱 자체의 Claude 호출은 oneshot(기본 haiku)으로, 사용자가 요청한 작업(bootstrap, 제안 초안, 대화형 수정, 점검)에만 한다.

### 1.4 범위 밖

오케스트레이션, 작업 큐, 자동 커밋·PR, Slack·웹훅, 사무실 시각화(단, 터미널 상태를 보여주기만 하는 오피스 화면은 P16에서 사용자 요청으로 추가), Codex/Gemini, 다중 사용자 계정, 원격 DB, 앱이 프로젝트 소스·로그를 수정·삭제하는 기능, APM(요청 추적 에이전트), 직접 만든 서브에이전트(`.claude/agents`) 관리(2026-11-26 삭제).

처음엔 테마도 범위 밖이었지만 사용자 요청으로 P12에서 화면·터미널 테마를 넣었다(20절). 서버·DB를 건드리지 않는 브라우저 설정으로만 둔다.

---

## 2. 개념

| 개념 | 정의 |
|---|---|
| Project | 루트 경로 1개. 터미널, 하네스, 실행 기록, 운영 관찰의 단위 |
| Unit | 프로젝트 안의 하위 앱(git repo, 모노레포 패키지)과 스택. Bootstrap의 명령 수집, 실행 프로필 추천, Git 현황의 하위 저장소에 쓴다 |
| Terminal | node-pty로 띄운 `claude` CLI 프로세스 1개(xterm.js로 표시). 프로젝트당 여러 개 가능 |
| Session | Claude Code 세션. ID는 Claude Code가 발급하고 훅 보고로 앱이 알게 된다. 기록은 transcript 파일 |
| Harness | 프로젝트에 적용되는 Claude Code 설정 전체: CLAUDE.md, `.claude/skills/`·`.claude/commands/`, `settings*.json`(권한, 훅, env, 모델), MCP 서버(읽기만) |
| Hook Library | 앱이 제공하는 미리 만든 훅 묶음. 프로젝트별로 켜고 끈다 |
| Ratchet | 실수 감지 → 분류 → 규칙/훅/테스트 초안 → 승인 → 적용의 흐름. 하네스가 한 방향으로만 좋아지게 한다 |
| Account | Claude 로그인 또는 API 키. 프로젝트나 터미널마다 고를 수 있고, 실행 중인 세션을 다른 계정으로 이어갈 수 있다 |
| Run Profile | 프로젝트의 개발 서버 실행 방법(cwd, 명령, env, 포트). 운영 > 개발 서버와 프로젝트 > 서버 탭에서 쓴다 |
| Probe | 헬스체크 대상 URL 1개 |
| Issue | 로그·서버 출력에서 같은 오류를 지문으로 묶은 단위(Sentry 방식) |

---

## 3. 시스템 구성

```
Web (React + xterm.js) ──REST/WS──► Server (Fastify, 127.0.0.1:4000 / 원격 허용 시 0.0.0.0)
  빌드 후에는 서버가 web/dist도 제공      ├ Auth (onRequest)  허용 IP·로그인 세션·WS Origin   (P7)
                                     ├ EventBus ─► WS 브로드캐스트
                                     ├ ProjectService   등록, unit 스캔
                                     ├ AccountService   계정, 로그인 pty
                                     ├ TerminalService  node-pty로 claude CLI 실행, 계정 전환
                                     ├ SessionService   transcript 세션 목록·제목    (P1)
                                     ├ HookReceiver     POST /api/hooks/:event  (P1)
                                     ├ StatusService    세션 상태 머신, 알림     (P1)
                                     ├ HarnessService   읽기·병합 보기·검증·쓰기 (P2)
                                     ├ Bootstrap        스택 판별, 초안 생성     (P3)
                                     ├ HookLibrary      훅 설치·토글            (P3)
                                     ├ TranscriptReader 실행 기록·통계          (P4)
                                     ├ Ratchet          감지·분류·초안·이력     (P5)
                                     ├ Health/Library   점검, 내 라이브러리      (P6)
                                     ├ ops/metrics·disk-usage                   (P8)
                                     ├ ops/devserver·ports                      (P9)
                                     ├ ops/probes·git-status                    (P10)
                                     ├ ops/issues (tailer·parse·mask·store·assist) (P11)
                                     └ SQLite (dataDir/db.sqlite)
                                            │ node-pty / spawnProcess
                       ┌────────────────────┼────────────────────┐
                 claude (smbtax)      claude (crm)         개발 서버 (mvnw, pnpm dev …)
                       │ 훅 (node 스크립트) → HTTP POST → HookReceiver      │ 출력 → 오류 파서
                       └ transcript: ~/.claude/projects/<인코딩된 cwd>/<sessionId>.jsonl
```

---

## 4. 터미널 관리 (P1)

### 4.1 실행

- `platform.spawnClaudePty(args, { cwd: project.rootPath, cols, rows, env })`로 실행한다. env에는 계정 정보(API 키 또는 `CLAUDE_CONFIG_DIR`)와 앱 식별자를 넣는다.
  - `AIOFFICE_PROJECT_ID`, `AIOFFICE_TERMINAL_ID`, `AIOFFICE_URL`(예: `http://127.0.0.1:4000`). 훅 스크립트가 이 값으로 보고 대상을 안다. 앱 밖에서 띄운 `claude`는 이 env가 없으므로 훅이 조용히 아무것도 하지 않는다.
  - pty env는 `platform.ptyEnv()`로 만든다. `childEnv()`처럼 `CLAUDECODE`/`CLAUDE_CODE_*` 표식을 지우고(앱 서버를 Claude Code 안에서 띄웠을 때 transcript 저장이 꺼지는 문제), 서버를 띄운 셸의 `NO_COLOR`·`FORCE_COLOR`·`TERM_PROGRAM*`도 지운 뒤 `TERM=xterm-256color`, `COLORTERM=truecolor`를 넣는다.
- 모델 인자는 설정(터미널 기본 모델: Claude Code 기본값/sonnet/opus/haiku)을 쓴다. 하드코딩하지 않는다.
- 세션 재개: transcript 목록에서 고른 세션 ID로 `claude --resume <id>`. `--continue` 금지. 목록에는 제목(transcript의 `ai-title`/`custom-title`, 없으면 첫 프롬프트에서 만든 짧은 제목), 첫 메시지, 시간, 크기를 보여준다.
- 로그인 계정의 config dir(`<dataDir>/accounts/<id>`)은 skills·commands·plugins·projects를 `~/.claude`로 링크한다(Windows는 junction). 링크는 대상이 없거나, 빈 폴더이거나, 깨진 링크일 때만 만들고 내용이 있는 실제 폴더는 건드리지 않는다. `CLAUDE.md`·`settings.json`은 없을 때만 한 번 복사하고 이후에는 계정마다 따로다(2026-12-10 수정: 전에는 서버 시작마다 지우고 다시 복사해 계정 전역 수정이 사라졌다). 계정 사이의 차이는 내 하네스 > 계정 비교(5.8)에서 본다.
- 계정 전환 이어하기: 터미널 탭 메뉴에서 다른 계정을 고르면 `POST /api/terminals/:ptyId/switch-account`가 (1) 훅 보고로 받은 세션 ID를 확인하고(첫 메시지 전이면 거절), (2) 대상 계정의 config dir에 transcript가 없으면 복사하고(덮어쓰지 않음, 서브에이전트 기록 폴더도 함께), (3) 기존 pty를 종료한 뒤 (4) 같은 탭 이름으로 `--resume <id>`를 대상 계정으로 연다. 로그인 계정이 `projects/`를 링크로 공유하면 복사하지 않는다.
- 출력은 WS `pty.output`으로 보내고, 입력·리사이즈는 WS `pty.input`/`pty.resize`로 받는다. 화면이 터미널을 붙일 때(`pty.attach`) 서버가 최근 출력을 `pty.replay`로 다시 보내고, 떼면(`pty.detach`) 출력 전송을 멈춘다.
- 서버 재시작 시 pty는 사라진다. 재시작 후에는 "이전 세션 재개" 목록을 보여준다(pty 영속화는 하지 않는다).

### 4.2 상태 보고 훅

앱은 프로젝트에 **상태 보고 훅**을 개인 모드(`.claude/settings.local.json`)로 설치한다. 훅 명령은 앱 dataDir의 Node 스크립트(`<dataDir>/hooks/status-report.mjs`)를 호출하고, 스크립트는 stdin의 훅 입력 JSON에 env의 프로젝트·터미널 ID를 붙여 `POST /api/hooks/:event`로 보낸다. 앱이 꺼져 있거나 env가 없으면 즉시 exit 0 (Claude Code 동작을 절대 막지 않는다, 타임아웃 2초).

| 훅 이벤트 | 상태 전이 |
|---|---|
| (pty 시작) | → `starting` (첫 훅 보고 전) |
| SessionStart | → `idle` (세션 ID와 transcript 경로 확보) |
| UserPromptSubmit | → `working` |
| PreToolUse / PostToolUse | `working` 유지, 마지막 도구 표시 (선택, 빈도 높으면 끈다) |
| Notification | → `waiting` (권한 대기 / 입력 대기 구분은 입력 필드로) [확인] |
| Stop | → `done` (사용자가 터미널을 보면 `idle`) |
| SessionEnd | → `ended` |

- 훅 입력 공통 필드(`session_id`, `transcript_path`, `cwd`, `hook_event_name`)와 이벤트별 필드는 zod로 파싱하고, 모르는 필드는 raw로 DB에 남긴다 [확인]. 남기기 전에 문자열 값의 비밀(토큰·키·비밀번호·URL 자격증명)을 가린다(`core/secret-mask.ts`).
- 연결된 화면이 없는 터미널의 출력은 버린다(다시 연결하면 화면 스냅샷으로 복원). 로그인 pty만 예외로 모든 화면에 보낸다.
- 상태는 `terminal_status` 메모리 + DB(`hook_event` 테이블)에 기록하고 WS `terminal.status`로 보낸다.
- 사이드바 점 색과 브라우저 알림(Notification API)은 이 상태로만 결정한다. `waiting`과 `done`은 해당 터미널을 보고 있지 않을 때 알림을 띄운다.

### 4.3 왜 훅인가

화면 출력 파싱은 Claude Code UI가 바뀌면 깨지고, 스피너·색 코드 때문에 오판이 잦다. 훅은 Claude Code가 공식으로 제공하는 이벤트 지점이고 입력이 JSON이다.

---

## 5. 하네스 보기·편집 (P2)

### 5.1 수집 대상

| 구성요소 | 위치 |
|---|---|
| 메모리 | 사용자 `~/.claude/CLAUDE.md`, 프로젝트 `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`, 하위 폴더 `CLAUDE.md`(키 `project:<dir>/CLAUDE.md`, 깊이 3, `node_modules`·`dist`·`build`·`target`·숨김 폴더 등 제외, 2026-12-10 구현), `@import` 참조(지도에서 보기만) |
| 스킬 | `~/.claude/skills/`, `.claude/skills/*/SKILL.md`. 폴더 안의 다른 텍스트 파일은 `skill-file` 키(깊이 6, 숨김 제외)로 쓸 수 있다(스킬 옮기기용, 목록에는 안 나옴) |
| 명령(스킬의 예전 형식) | `~/.claude/commands/*.md`, `.claude/commands/*.md`(하위 폴더 1단계) — 스킬 화면에서 함께 보고 편집. frontmatter는 선택 |
| 설정 | 사용자 `~/.claude/settings.json`, 프로젝트 `.claude/settings.json`, 로컬 `.claude/settings.local.json` (권한, 훅, env, 모델) |
| MCP | `.mcp.json`, 사용자 `~/.claude.json`의 MCP 항목 (읽기만) |

`.claude/agents/*.md`(직접 만든 서브에이전트)는 하네스 파일로 다루지 않는다(2026-11-26 사용자 결정으로 삭제, 쓰기 요청은 400). 서브에이전트 사용 기록은 실행기록에서 그대로 보인다.

사용자 경로는 계정의 `CLAUDE_CONFIG_DIR`가 있으면 그것을 기준으로 한다. 따라서 **전역 하네스는 계정마다 따로 있다.** "내 하네스" 화면은 계정을 골라서 보고, 프로젝트 화면의 전역 층은 그 프로젝트가 실행되는 계정의 것을 보여준다. 계정이 다른 프로젝트 사이의 전역 승격은 계정별로 따로 제안한다.

### 5.1.1 하네스 지도 (P18)

프로젝트 하네스의 첫 화면. "이 프로젝트에서 Claude Code가 실제로 읽는 것"을 읽는 순서대로 보여 준다(`core/harness/map.ts`, `GET /api/harness/map`). 읽기 전용이다.

- 지시문: 전역 CLAUDE.md(실행 계정의 config dir) → 프로젝트 루트(CLAUDE.md, CLAUDE.local.md, .claude/CLAUDE.md) → 하위 폴더 CLAUDE.md. 각 파일 바로 아래에 `@import`로 가져오는 파일(없으면 경고). 읽히는 시점(항상 / 폴더 작업 시)과 대략적 토큰 수.
- 스킬·명령: 프로젝트가 같은 이름의 전역 항목을 가린다. 항상 드는 비용은 이름·설명뿐이라 그 토큰만 센다. 최근 30일 사용 횟수는 transcript의 `Skill` 도구 호출과 사용자가 직접 친 `<command-name>/x</command-name>`(2026-12-10 추가, 전에는 직접 친 명령이 통계에 빠졌다)을 합친다.
- 훅(설정 파일별, AI Office 라이브러리·상태 훅은 발동 수 표시), 권한 규칙 수와 이번 주 거부, MCP 서버(`.mcp.json`, settings `mcpServers`, `.claude.json`의 사용자·프로젝트 항목), 켠 플러그인(`enabledPlugins`).
- "앱 밖에서 수정됨": 앱이 마지막으로 쓴 해시와 지금 파일이 다르면 표시한다. 터미널의 Claude·편집기·git이 바꾼 결과를 알아보는 방법이다(앱은 파일 감시를 하지 않는다. 화면은 하네스 변경·터미널 완료 보고 때 다시 읽는다).

### 5.2 최종 설정 보기

사용자 → 프로젝트 → 로컬 순으로 합친 결과를 보여주고, 각 값 옆에 출처 파일을 표시한다. 권한 규칙은 deny가 allow보다 우선한다는 점을 반영해 "이 명령이 왜 막히는지"를 규칙 단위로 보여준다(설정·권한 화면의 명령 검사). 병합 규칙(우선순위 managed > CLI > local > project > user, `permissions.*` 목록은 파일 사이에서 합쳐지고 판정은 deny → ask → allow)은 `docs/poc.md` P2 확인에 기록했다.

### 5.3 검증

settings JSON 파싱·스키마 오류, 훅 명령의 실행 파일 존재 여부, CLAUDE.md 줄 수와 대략적 토큰 수(경고 기준 200줄), CLAUDE.md에 적힌 명령(`pnpm test` 등)이 package.json/gradle에 실제로 있는지, skills frontmatter 필수 필드.

### 5.4 쓰기 규칙

모든 쓰기는 `HarnessService.write(projectId, file, newContent, reason)` 하나로 한다.

1. 현재 내용을 읽고 diff를 만든다. 웹에서 미리보기 → 승인해야 쓴다.
2. 쓰기 직전 파일 해시가 미리보기 시점과 다르면(사용자가 그 사이 고침) 중단하고 다시 diff를 만든다.
3. 쓰기 전 내용을 `<dataDir>/backups/<projectId>/`에 보관하고 `harness_change` 테이블에 (파일, 이유, 출처: 수동/bootstrap/ratchet, 전후 해시)를 기록한다.
4. JSON 설정은 문자열 치환이 아니라 파싱 → 병합 → 직렬화로 고친다. 사용자가 추가한 키를 지우지 않는다.

5. 적용 시점: 변경 확인 다이얼로그의 "적용" 줄. 하네스 편집기·제안함·라이브러리·Bootstrap(`useApply`)은 `applyNoteFor`로 파일 종류에 따라 나눈다: CLAUDE.md·CLAUDE.local.md가 있으면 "새로 여는 터미널부터, 실행 중인 터미널 N개는 다시 열어야 반영", 그 밖(settings·스킬·명령)은 "실행 중인 세션에도 바로 반영(Claude Code가 파일 변경을 감지)". 하네스 점검의 전역 승격은 CLAUDE.md 전용 문구. 변경 이력 되돌리기·등록·상태 보고 훅 배너는 기본 문구("새로 여는 터미널부터")를 쓴다. 근거는 공식 문서 확인(`docs/poc.md` P2 확인)이고 항목별 실측은 아직이다. settings 안에서도 env·model처럼 세션 시작 때만 읽을 가능성이 있는 키가 있어 "settings 전체 즉시 반영"은 넓은 표현이다(PLAN "남은 확인").
6. 팀 파일(CLAUDE.md, `.claude/settings.json`, `.claude/skills`, `.claude/commands`)을 바꿀 때는 다이얼로그에 "커밋 대상 파일, git 변경으로 잡힘" 경고를 표시한다. 앱은 커밋하지 않는다.

**원본은 파일, DB는 메타데이터.** Claude Code는 파일만 읽는다. 최종 설정 화면은 여러 파일을 합쳐 보여주는 읽기 화면이고, 훅 토글·권한 추가도 결국 해당 settings 파일을 고친다. 로컬 DB에는 변경 이력, 백업 위치, 훅 발동 기록, 제안과 대화, 거절 기록만 둔다. DB를 지워도 하네스는 그대로 동작하고, 앱 밖의 `claude`에도 똑같이 적용된다.

### 5.5 개인 모드와 팀 모드

| | 개인 모드 (기본) | 팀 모드 |
|---|---|---|
| 설정 | `.claude/settings.local.json` | `.claude/settings.json` |
| 메모리 | `CLAUDE.local.md` | `CLAUDE.md` |
| 스킬·명령 | 사용자 전역에 프로젝트 접두어로 두거나, `.claude/`에 두고 `.git/info/exclude`에 추가 | `.claude/skills`, `.claude/commands` (커밋 대상) |

기본값은 등록할 때 추천한다: git 최근 커밋 작성자가 2명 이상이거나 remote가 있는 공유 repo면 개인, 작성자가 본인뿐이면 팀을 추천한다(사용자가 최종 선택, 나중에 하네스 개요에서 변경). 상태 보고 훅은 모드와 상관없이 항상 개인 모드로 설치한다. `settings.local.json`과 `CLAUDE.local.md`가 gitignore되어 있는지 확인하고, 아니면 `.git/info/exclude`에 추가한다.

### 5.6 편집 방식

- 기본은 폼, 원문 탭을 항상 제공한다. 폼은 파일을 파싱한 모델을 고치고 다시 직렬화하며, 폼이 모르는 키·frontmatter 필드·본문은 그대로 보존한다.
- settings: 권한 규칙 표(allow/ask/deny, 출처 파일, 새 규칙의 저장 파일 선택), 모델·env 폼. 훅은 훅 라이브러리 화면에서 다룬다.
- skills (`.claude/skills/<name>/SKILL.md`): frontmatter(name, description) 폼 + 본문 + 첨부 파일 목록. 명령(`.claude/commands/*.md`)도 같은 화면에서 다루고, frontmatter가 없는 명령은 본문만 고쳐도 머리말을 붙이지 않는다.
- CLAUDE.md: 자유 문서라 폼으로 강제하지 않는다. 텍스트 편집기(줄 번호·경고 표시, 미리보기) + 제목 기준 개요 + "규칙 한 줄 추가"(섹션 선택 → 해당 섹션 끝에 `- ` 줄 삽입) + 줄 단위 검증 표시.
- 모든 편집기에서 "Claude에게 수정 요청"(9.4 대화형 수정)을 쓸 수 있다.

### 5.7 터미널에서 Claude에게 맡기기 (P18, 기본 수정 경로)

실사용 2주(2026-11-26~12-10) 동안 앱 편집기로 바꾼 하네스 파일은 2건뿐이었고, 수정은 터미널에서 Claude에게 직접 시켰다. 그래서 그 흐름을 기본 경로로 삼는다.

- 지도의 각 항목, 편집기, 제안 상세에 "맡기기 / 터미널에서 고치기" 버튼. 요청 문장(수정 가능), 관련 파일 키, 제안 근거를 `POST /api/harness/ask-terminal`로 보내면 서버가 `<root>/.aioffice/harness/ask-N.md`(요청·관련 파일 경로·근거·지침: 하네스 파일만 고치고 바꾸기 전에 보여 줄 것)를 쓰고 새 터미널을 그 파일을 읽으라는 한 줄 첫 메시지로 연다. 짧은 한 줄 요청은 파일 없이 그대로 첫 메시지가 된다. "요청 복사"는 터미널을 열지 않는다.
- 앱은 하네스 파일을 쓰지 않는다. Claude Code가 고치고 사용자는 평소처럼 터미널에서 승인한다(결정 6). 결과는 지도의 "앱 밖에서 수정됨"과 수정 시각으로 보인다.
- 오류 이슈의 "새 터미널로 열기"(17절)와 같은 방식이다. `.aioffice/`는 `.git/info/exclude`에 들어간다.

### 5.8 계정 비교 (P18)

로그인 계정은 계정마다 config dir이 따로라 전역 `CLAUDE.md`·`settings.json`도 계정마다 따로다(4.1). 내 하네스 > 계정 비교(`GET /api/harness/accounts-compare`)는 config dir별로 두 파일의 존재·줄 수·수정 시각·링크 여부와 내용 묶음(해시)을 보여 주고, 다른 계정의 내용으로 맞추는 쓰기를 기본 쓰기 경로(diff 승인, `accountId` 대상)로 한다.

---

## 6. Bootstrap (P3)

P18부터 보조 경로다. 루트 CLAUDE.md가 없으면 지도가 먼저 "Claude로 만들기"(5.7, Claude Code가 프로젝트를 읽고 쓴다)를 권하고, 규칙 기반 템플릿인 Bootstrap은 "템플릿으로 만들기"와 지도 머리의 버튼으로 남긴다.


1. 스캔: 기존 unit-scanner로 하위 앱과 스택(Spring Boot, React, Vue, Flutter, Node 모노레포)을 판별한다. 빌드·테스트 명령(gradle task, package.json scripts)을 수집한다.
2. 초안 생성: 규칙 기반 템플릿 + (선택) haiku oneshot으로 다듬기.
   - CLAUDE.md 60줄 이내: 프로젝트 한 줄 설명, 구조, 명령, 규칙 자리
   - 기본 deny: `.env*`, 키 파일, `node_modules`, `build`/`dist`, `git push`
   - 하위 앱별 서브에이전트는 만들지 않는다(에이전트 기능 삭제, 2026-11-26).
3. 기존 하네스가 있으면 덮어쓰지 않고 빠진 것만 제안한다.
4. 전체를 파일별 diff로 보여주고 파일 단위로 승인한다.

v2의 role agent(planner/tester/reviewer, migration 002/004)와 unit의 role 행은 `007_drop_role_units.sql`로 정리했다.

---

## 7. 훅 라이브러리 (P3)

훅 스크립트는 `packages/server/hook-library/<id>/`에 Node(.mjs, 의존성 없음)로 작성하고, 설치 시 `<dataDir>/hooks/`로 복사한다. settings에는 `node "<dataDir>/hooks/<id>.mjs"` 형태로 등록하고, 앱이 단 항목은 식별용 표식(예: 명령 문자열 안의 `aioffice:<id>`)으로 구분해 토글·제거한다.

| id | 이벤트 | 동작 |
|---|---|---|
| status-report | 여러 시점 | 4.2 상태 보고. 항상 켜짐, 개인 모드 |
| guard-dangerous | PreToolUse(Bash) | `git push`, `rm -rf`, DB drop 등 차단 (exit 2 + 이유) |
| guard-secrets | PreToolUse(Read/Edit/Bash) | `.env`, 키 파일 접근 차단 |
| auto-check | PostToolUse(Edit/Write) | 스택에 맞는 빠른 검사(tsc, compileJava)를 돌리고 오류를 에이전트에게 돌려준다 |
| test-gate | Stop | 관련 테스트 실패 시 종료를 막고 계속 고치게 한다. 무한 반복 방지(`stop_hook_active` 확인) |

차단·피드백 방식(exit code 2와 stderr, JSON `decision` 출력)은 [확인] 후 스크립트 공통 헬퍼에 한 번만 구현한다. 훅이 발동할 때마다 보고 이벤트를 남겨 P6 "안 걸린 훅" 점검에 쓴다.

---

## 8. 실행 관찰 (P4)

- TranscriptReader가 transcript JSONL을 스트리밍으로 읽어 타임라인(메시지, 도구 호출, 결과, 소요 시간, 서브에이전트)으로 변환한다. 형식은 zod로 파싱하고 모르는 줄은 raw로 보여준다 [확인].
- 세션 목록은 훅 보고(SessionStart의 `transcript_path`)와 transcript 폴더 스캔을 합쳐 만든다. transcript 내용은 DB에 복사하지 않고, 파일 경로·크기·mtime과 집계값만 캐시한다.
- 통계: 세션별 토큰, 도구 호출 수와 오류율, 가장 많이 읽은 파일, 권한 거부 횟수, compaction 횟수.
- 기존 `claude/parser.ts`(stream-json)는 oneshot 결과 파싱에만 쓰고, transcript 파서는 별도 모듈로 둔다.
- 하네스 화면의 사용 통계(에이전트·스킬 최근 사용, 훅 발동 수, 권한 거부 수)는 이 단계의 집계를 쓴다. P2·P3에서는 해당 칸을 "실행기록 준비 후 표시"로 두고, 훅 발동 수만 P1의 `hook_event`로 먼저 채운다.

---

## 9. 래칫 (P5)

### 9.1 감지 신호

같은 도구 오류 반복, 같은 명령의 반복 권한 거부, 사용자 정정 발화("아니", "그거 말고", "하지 마"), test-gate·auto-check 실패, guard 훅 차단.

### 9.2 분류와 처방

| 유형 | 처방 |
|---|---|
| 몰라서 틀림 | CLAUDE.md 한 줄 |
| 알면서 어김 | 훅 (라이브러리 훅 켜기 또는 새 훅 초안) |
| 틀린 걸 몰랐음 | 테스트나 auto-check 추가 |
| 볼 수 없었음 | 도구·로그 경로 안내, MCP 제안 |

### 9.3 흐름

신호 → 후보 생성(transcript 해당 지점 링크 포함) → haiku oneshot으로 분류와 초안 → 사용자 검토(수정 가능) → `HarnessService.write`로 적용 → `harness_change`에 래칫 출처로 기록. 거절한 후보는 같은 신호로 다시 제안하지 않는다. 승인 없이 적용하는 경로는 두지 않는다(완전 수동). 후보는 적용 위치(전역 / 프로젝트)도 함께 제안하고, 같은 규칙이 여러 프로젝트에 있으면 전역으로 올리고 프로젝트에서는 지우는 "승격" 후보를 만든다.

### 9.4 대화형 수정

제안 상세와 모든 편집기에 대화 패널을 붙인다. 사용자가 "이 규칙은 web에만 해당돼"처럼 말하면 Claude가 답하고 초안을 고친다.

- 서버는 매 턴 oneshot을 호출한다(`claude/runner.ts`의 `runOneshot` 재사용). 입력: 제안(신호, 근거 transcript 발췌), 대상 파일의 현재 내용, 현재 초안, 지금까지의 대화.
- 출력 계약: `{ "reply": string, "draft": string | null }`. zod로 파싱하고, 실패하면 reply만 보여주고 초안은 유지한다. `draft`가 오면 초안 버전을 올리고 diff를 다시 계산한다.
- 읽을 폴더(선택, 2026-11-26): 사용자가 경로를 주면 그 폴더만 읽기 전용으로 연다. `--tools Read,Glob,Grep`(쓰기·셸 도구 자체가 없음), 폴더별 `Read|Glob|Grep(//<경로>/**)` 허용 + `--add-dir`, `--permission-mode dontAsk`(그 밖의 요청은 모두 거절), `--setting-sources local`(사용자 전역 설정의 `allow: Read` 등을 물려받지 않음), `--strict-mcp-config`. 경로는 서버에서 실제 긴 경로로 바꾼다(Windows 8.3 짧은 이름 `LEESAN~1`은 Claude Code가 의심 경로로 보고 막는다). 실제 haiku로 폴더 안 읽기 성공, 폴더 밖 읽기 거절, 쓰기 불가를 확인했다.
- Claude에게는 도구를 주지 않는다(파일 쓰기 불가). 적용은 항상 사용자가 승인한 뒤 `HarnessService.write`로만 한다.
- 모델은 기본 haiku, 대화 패널에서 sonnet으로 바꿀 수 있다. 대화는 `proposal_message`에 저장한다.

---

### 9.5 구현 메모 (P5)

- 신호: 같은 도구 오류 2회 이상(`repeat-error`), 같은 명령 거부 2회 이상(`repeat-denial`), 정정 발화(`correction`, "아니/그거 말고/하지 마/no, …"), Stop 차단(`gate`), 라이브러리 가드 차단 2회 이상(`guard`). 최근 7일, 지문(fingerprint) 단위로 묶는다.
- 처방(action): `rule`(규칙 한 줄을 "## 규칙" 섹션 끝에 끼워 넣음), `hook`(라이브러리 훅 켜기), `unhook`(실패하는 훅 등록 삭제), `delete`(파일 삭제), `edit`(대화로 자유 수정). 초안은 볼 때마다 현재 파일 기준으로 다시 만든다(대화로 고친 초안은 보존).
- 훅 실행 실패 신호: transcript의 `hook_non_blocking_error`와 `stop_hook_summary.failedHookErrorIndexes`에서 2회 이상 실패한 훅을 `unhook` 제안으로 만든다. 스크립트 파일이 없으면 그 스크립트의 모든 등록을 한 제안으로 묶고, 전역 훅은 프로젝트마다 중복 제안하지 않으며, 설정 파일에 없는 훅(플러그인 등)은 제안하지 않는다.
- 분석 시점: 응답이 끝날 때(Stop) 15초 뒤 백그라운드, 서버 시작 시 1회, 제안함의 "재분석" 버튼.
- **정밀도 우선(P18, 2026-12-10)**: 실사용에서 자동 제안 54건 중 53건이 거절됐다(`cd` 실패, 사용자가 거부한 도구, 일상 대화를 정정으로 오인 등). 그래서 열린 제안(배지)은 처방이 분명한 신호만 만든다: `hook-error`, `health`(점검에서 만든 것), `manual`(실행기록에서 사용자가 고른 장면, `POST /api/ratchet/manual`). `repeat-error`·`repeat-denial`·`correction`·`gate`·`guard`는 `pattern` 상태로 저장해 제안함의 "참고 패턴" 탭에만 두고, 사용자가 "제안으로 올리기"(`POST /api/ratchet/:id/promote`)를 누르면 열린 제안이 된다. 잡음 걸러내기: 사용자·권한·분류기 거부, `<tool_use_error>`, `cd`만 있는 명령은 오류로 세지 않고, 명령 키에서 앞의 `cd X &&`를 뗀다. Esc로 멈춘(`interrupted`) 도구는 거부로 세지 않는다.
- 실행기록 타임라인의 사용자 발화·훅 실패·게이트 줄과 도구 상세에 "규칙으로 / 이 장면을 규칙으로" 버튼이 있다. 발화는 직전 도구·답변 3개를 근거에 붙인다.
- 제안 상세에서 "터미널에서 고치기"(5.7)로 근거와 함께 터미널의 Claude에게 넘길 수 있다.
- 거절·적용한 지문은 다시 제안하지 않는다. 프로젝트 삭제 시 함께 지운다.

## 10. 점검과 공유 (P6)

- 점검: CLAUDE.md 비대화, 서로 모순되는 규칙(haiku 판정), 쓰이지 않는 스킬·명령(transcript 기준, 직접 친 명령 포함. 전역 항목은 같은 config dir을 쓰는 등록 프로젝트 전체의 사용을 합쳐 한 번만 판정), N개월 동안 한 번도 발동하지 않은 훅 → 정리 제안.
- 공유: 내 라이브러리(`<dataDir>/library/`)는 P18에서 삭제했다(실사용 0건, 스킬 보관함·파일 옮기기와 겹침). 스킬 공유는 아래 보관함과 파일 옮기기 둘이고, 화면은 하네스 메뉴의 "스킬 공유" 탭이다(설정에서 옮김).
- 스킬 보관함(P17): AI Office 저장소의 `skill-store/` 폴더(Claude config dir과 같은 배치, 일반 파일)에 스킬·명령을 올리고 받고 지운다. git에 커밋·푸시하면 다른 PC가 저장소를 받는 것으로 따라간다(앱은 커밋하지 않는다). 올리기·삭제는 diff 승인 후 `writeFile`(보관함 폴더를 config dir로 넘김, `source: store`)로 쓰고 받기는 보관함을 묶음으로 읽어 아래 가져오기 경로를 쓴다. 보관함 쓰기는 스킬·명령 키만 허용한다. 보관함은 사용자가 올린 항목만 담는 앱 자신의 폴더이며 등록한 프로젝트의 소스가 아니다(결정 11은 그대로).
- 다른 PC로 옮기기(P17, 설정 > 스킬 옮기기 > 파일로 주고받기): 고른 스킬(폴더의 텍스트 파일 전체)·명령을 JSON 묶음(`format: ai-office-skills`, 상대 경로만)으로 내보내고, 다른 PC에서 묶음을 열어 항목별로 새로 추가·같음·내용 다름을 본 뒤 고른 것만 변경 확인 다이얼로그 → `writeFile`(`source: import`)로 쓴다. 서버는 미리보기만 하고 쓰지 않으며, 그 PC에만 있는 파일은 지우지 않는다. 기기에 묶인 DB·settings·훅 경로는 옮기지 않는다.
- 구현: 점검 항목은 파일을 바꾸지 않고 "제안 만들기"(래칫 후보로 변환), "무시"(`health_ignore`), "전역으로 올리기"(전역 CLAUDE.md 추가 + 각 프로젝트에서 삭제를 한 다이얼로그에서 승인)로 처리한다. 모순 탐지만 모델을 쓰고 버튼을 눌렀을 때만 실행한다. 차단 훅의 미발동은 삭제를 권하지 않는다.

---

## 11. 데이터

### 11.1 dataDir

Windows `%APPDATA%/ai-office`, macOS·Linux `~/.ai-office`(`AI_OFFICE_DATA_DIR`로 변경). 하위: `db.sqlite`, `config.yaml`, `hooks/`, `backups/`, `library/`, `logs/`.

### 11.2 테이블

마이그레이션은 `packages/server/src/db/migrations/001~017`. 기존 파일은 고치지 않는다.

| 테이블 | 마이그레이션 | 용도 |
|---|---|---|
| `project`, `unit`, `account` | 001, 003, 004 | 프로젝트, 하위 앱, 계정 |
| `hook_event` | 005 | 훅 보고 원본(raw payload) |
| `harness_change` | 006 | 하네스 변경 이력(파일, 이유, 출처, 전후 해시, 백업 경로) |
| `ratchet_candidate`, `proposal_message` | 008 | 래칫 후보, 대화 패널 대화 |
| `health_ignore` | 009 | 점검 항목 무시 |
| `admin_auth`, `auth_session`, `auth_event`, `app_setting` | 011 | 원격 접속 관리자, 로그인 세션, 로그인 기록, 앱 설정 |
| `metric_minute`, `disk_scan` | 012 | 1분 평균 메트릭(7일), 폴더 크기 캐시 |
| `run_profile` | 013 | 개발 서버 실행 프로필 |
| `probe`, `probe_result` | 014 | 헬스체크 대상, 1분 집계(7일) |
| `log_source`, `issue`, `issue_event` | 015 | 로그 출처, 오류 이슈, 샘플(이슈당 20개, 30일) |
| (정리) | 016 | 래칫의 "아니/아냐" 정정 후보 삭제 |
| `git_account` | 017 | Git 계정 목록(토큰은 저장하지 않음) |

`ratchet_candidate.status`는 `open`·`pattern`(P18)·`applied`·`rejected`, `signal`에는 `manual`(P18)이 더해졌다(텍스트 열이라 마이그레이션 없음).

폐기(005·007에서 삭제): `thread`, `message`, `session`, `task`, `task_event`, `permission_rule`, `permission_req`, `shared_history`, `usage`, `rate_limit`, unit의 role 행. 내 라이브러리(`<dataDir>/library/` 파일)는 P18에서 기능을 지웠고 기존 폴더는 남겨 둔다. 화면·터미널 테마는 브라우저 localStorage에만 있다(20절).

### 11.3 API (요약)

라우트는 `packages/server/src/api/`에 있다(약 150개). 접두어별 요약:

| 접두어 | 파일 | 내용 |
|---|---|---|
| `/api/projects`, `/api/fs/*`, `/api/status-hook/*`, `/api/units/*` | projects.ts, units.ts | 등록·수정·삭제, 폴더 찾아보기·검사·스캔, 상태 보고 훅 미리보기·설치·제거, 하위 앱 |
| `/api/projects/:id/terminals`, `/terminal`, `/api/terminals/*`, `/sessions`, `/upload-image` | terminals.ts | 터미널 목록·생성·이름 변경·닫기·확인(seen)·계정 전환, 재개 목록, 이미지 붙여넣기 |
| `/api/accounts/*` | accounts.ts | 계정 CRUD, 로그인 감지·가져오기, 로그인 pty |
| `/api/hooks/:event` | hooks.ts | 상태 보고 수신(실제 루프백 전용) |
| `/api/harness/*` | harness.ts | 하네스 지도(`map`), 터미널에서 맡기기(`ask-terminal`), 계정 비교(`accounts-compare`), 파일 목록·읽기·검증·쓰기, 변경 이력·되돌리기, 범위 이동, 최종 설정, 명령 검사, 규칙 미리보기, Claude 수정 요청(assist), 스킬 내보내기·가져오기 미리보기(`export`, `import-preview`) |
| `/api/skill-store/*` | skill-store.ts | 보관함 목록, 묶음 읽기, 올리기 미리보기, 파일 쓰기(올리기·삭제) |
| `/api/projects/:id/hook-library`, `/api/hooks/library`, `/bootstrap` | hook-library.ts | 훅 라이브러리 상태·미리보기·토글, Bootstrap 계획 |
| `/api/projects/:id/runs`, `/usage` | runs.ts | 실행기록 목록·상세·도구 상세, 사용 통계 |
| `/api/ratchet/*` | ratchet.ts | 제안 목록(상태 필터 open·pattern·applied·rejected)·요약·재분석·상세·수정·분류·거절·적용 기록, 패턴 올리기(`:id/promote`), 실행기록 장면으로 제안(`manual`) |
| `/api/health/*` | health-library.ts | 하네스 점검·충돌 탐지·무시·제안 만들기 (`/api/library/*`는 P18에서 삭제) |
| `/api/auth/*` | auth.ts | 로그인 상태·로그인·로그아웃, 관리자, 보안 설정, 모드, 세션 끊기 |
| `/api/ops/overview`, `history`, `processes`, `disks`, `alert-rules`, `disk-usage` | ops.ts | 대시보드·시스템·디스크·경고 기준 |
| `/api/ops/devservers/*`, `/api/ops/ports*` | ops-devservers.ts | 실행 프로필 CRUD·추천, 시작·중지·재시작, 출력, 포트 목록·종료 |
| `/api/ops/probes/*`, `/api/ops/git*` | ops-probes-git.ts | 헬스체크 CRUD·지금 확인, Git 현황·fetch |
| `/api/ops/git/{changes,file,log,commit,pull,push,fetch,resolve,…}`, 브랜치·원격·계정·`init` | ops-git.ts, ops-git-branch.ts | 프로젝트 Git 탭(18.1) |
| `/api/projects/:id/docs*` | docs.ts | 프로젝트 문서 탭(21절, 읽기 전용) |
| `/api/ops/log-sources/*`, `/api/ops/issues/*` | ops-issues.ts | 로그 출처, 이슈 목록·요약·상세·상태 변경, 전송 미리보기, Claude 분석, 새 터미널로 열기 |
| `/api/config`, `/api/health`, `/api/doctor` | config.ts, health.ts | 앱 설정, 서버 생존, 환경 점검 |

WS(`/ws`):
- 클라이언트 → 서버: `subscribe`, `pty.attach`, `pty.detach`, `pty.input`, `pty.resize`, `ops.watch`
- 서버 → 클라이언트: `pty.output`, `pty.replay`, `pty.exited`, `terminal.status`, `terminal.removed`, `hook.fired`, `harness.changed`, `ratchet.changed`, `project.created`/`updated`/`deleted`/`units_confirmed`, `unit.updated`/`deleted`, `account.login_done`, `ops.metrics`, `ops.processes`, `ops.alert`, `ops.devservers`, `ops.probes`, `ops.probe.result`, `ops.git`, `ops.issues`, `ops.issue.new`

---

## 12. Claude Code 형식 의존과 격리

훅 입력, transcript, settings 스키마, 저장 위치는 Claude Code 버전에 따라 바뀔 수 있다.

- 파서는 `src/claude/hook-input.ts`, `src/claude/transcript.ts`·`transcript-reader.ts`에 둔다. settings는 `core/harness/effective.ts`(병합·권한 판정)와 `core/settings-file.ts`(읽기·쓰기)가 다룬다.
- 각 파서는 `fixtures/`의 실제 샘플로 테스트한다. Claude Code를 업데이트하면 `pnpm test:live`로 샘플을 다시 녹화해 비교한다.
- doctor에 Claude Code 버전을 표시하고, 확인된 버전 범위를 벗어나면 경고한다.

---

## 13. 보안

- 기본은 127.0.0.1에만 바인드한다. 요청 검사는 19절. 브라우저 Origin(WS와 CORS)은 같은 host이거나, 루프백이면서 포트가 서버 포트 또는 `server.webPort`(기본 5173, `AIOFFICE_WEB_PORT`)일 때만 허용한다(2026-12-10: 전에는 아무 localhost 포트나 허용해 다른 로컬 웹 페이지가 터미널에 입력할 수 있었다).
- `/api/hooks/*`는 localhost 전용으로 제한한다.
- API 키는 클라이언트로 보낼 때 마스킹한다(DB에는 평문). 훅 보고 payload는 DB 보관 전 비밀 값을 가린다(`core/secret-mask.ts`, 오류 이슈 마스킹도 같은 함수 사용).
- 이미지 붙여넣기 업로드는 `<root>/.aioffice/uploads/`에 두고, 그 프로젝트의 마지막 터미널이 닫히거나 24시간이 지나면 지운다. `.aioffice/`는 `.git/info/exclude`(저장소가 아니면 `.aioffice/.gitignore`)로 커밋에서 뺀다.

---

## 14. 운영 관찰 공통 (v3.1)

운영 화면(대시보드, 시스템, 오류 이슈, 개발 서버·포트, 헬스체크, Git 현황)은 모두 **전역 화면**이다. 사이드바 "운영" 메뉴 하나 아래 탭으로 묶여 있고, 한 화면에서 모든 프로젝트를 보며 화면 안의 프로젝트 필터로 좁힌다. 예외로 개발 서버는 프로젝트 화면의 "서버" 탭에서도 그 프로젝트만 볼 수 있다.

- 앱은 읽고 보여준다. 쓰는 동작은 사용자가 누른 것만: 개발 서버 시작·중지, 확인 다이얼로그를 거친 프로세스 종료, git fetch, 프로젝트 Git 탭의 작업(18.1). 프로젝트 소스와 로그 파일은 쓰거나 지우지 않는다.
- OS 차이는 `platform/`(sysinfo, ports, disk, process)에 둔다. Linux는 `/proc`·`/sys`·`ss`, Windows는 `os` 모듈·PowerShell·`netstat`. 새 npm 의존성 없이 구현하고 외부 명령 출력은 zod로 파싱한다.
- 서버 모듈은 `core/ops/`, 라우트는 `/api/ops/*`. 기존 `/api/health`(서버 생존)와 `core/health.ts`(하네스 점검)와 구분하려고 헬스체크의 코드명은 `probe`다.
- **과부하 방지**: 호스트 CPU·RAM은 5초마다 가볍게 수집한다. 프로세스 목록·포트·터미널별 사용량처럼 무거운 수집은 누군가 운영 화면을 보고 있을 때만(WS `ops.watch` on/off) 10~15초 주기로 돈다. 대시보드에 앱 자신의 CPU·RAM도 표시한다.
- 알림은 상태가 바뀔 때만 보낸다(과부하 시작·해소, 헬스체크 다운·복구, 새 오류·재발). 기존 토스트·브라우저 알림 설정을 재사용한다.

## 15. 시스템과 디스크

- 수집: CPU%, load(Linux), RAM·스왑, CPU 온도(`/sys/class/thermal`, 있을 때), 가동 시간, 마운트별 용량(`fs.statfs`).
- 기록: 메모리 링버퍼(5초 × 1시간) + `metric_minute`(1분 평균, 7일 보관).
- 터미널별 사용량: 터미널 pty pid(Windows는 측정 시점에 읽음)의 자식 프로세스 트리 합계.
- 경고 기본값(설정에서 수정): CPU 90% 3분, RAM 90% 2분, 온도 85℃, 디스크 여유 10% 미만.
- 디스크 폴더 크기는 요청 시 백그라운드로 계산해 `disk_scan`에 캐시한다: 프로젝트 루트, `node_modules`·`target`·`build`·로그 폴더, `~/.claude/projects`, 앱 dataDir. 삭제 기능은 없고 경로와 정리 명령 힌트만 보여준다.

## 16. 개발 서버·포트

- 실행 프로필 `run_profile`(프로젝트, 이름, cwd, 명령, env, 포트, 헬스체크 URL). 하위 앱 스택으로 명령 초안을 제안하고(Maven `./mvnw spring-boot:run -Dspring-boot.run.profiles=local`, Gradle `./gradlew bootRun`, Node `dev` 스크립트와 패키지 매니저) 사용자가 확정한다.
- 포트 추정: Spring `server.port`(`src/main/resources`, `./config/`, bootstrap 파일, properties·yml, `${PORT:8080}` 같은 기본값, CRLF), Vite `vite.config.*`의 `server.port`(주석 제거, 바로 아래 키만), `.env*`의 `PORT=`(Next·CRA·Nuxt·Node), 없으면 프레임워크 기본값. 추천에는 포트 출처(파일 이름 또는 "기본값 추정")를 함께 보여준다.
- 실행은 `platform`의 `spawnProcess`(Linux는 프로세스 그룹)로 하고, 출력은 최근 5000줄 링버퍼(ANSI 제거)로 보여주며 오류 파서(17절)로도 흘린다. 앱이 종료되면 앱이 띄운 서버도 종료한다.
- 상태: 중지 / 시작중 / 실행중(포트 리스닝 확인) / 비정상 종료(종료 코드) / **외부 실행**(`external`: 앱이 띄우지 않았지만 프로필 포트가 열려 있음, 예: IntelliJ로 실행. "외부에서 실행 중"과 점유 PID·프로세스 이름을 보여주고 시작·중지 버튼은 숨긴다. 출력은 그 프로그램에서 보라고 안내하고, 종료는 포트 탭에서 한다). 포트 스캔 한 번으로 모든 프로필 상태를 계산한다.
- 화면: 전역 운영 > 개발 서버·포트, 그리고 프로젝트 화면의 "서버" 탭(같은 화면을 그 프로젝트로 한정).
- 포트 목록: 리스닝 TCP 포트, PID, 프로세스, 명령줄, 소속 프로젝트 추정(실행 프로필 → 터미널 프로세스 트리 → 프로세스 cwd). 시작 전 포트 충돌을 검사해 점유 프로세스를 보여준다.
- 종료는 확인 다이얼로그 필수. 앱 서버 자신과 조상 프로세스, 앱 포트(설정의 서버 포트와 `server.webPort`)는 종료할 수 없다.

## 17. 오류 이슈

Sentry 방식: 로그 한 줄이 아니라 같은 오류를 묶은 **이슈** 단위로 본다.

- 출처: 프로젝트별로 등록한 로그 파일(`log_source`, 파일 하나씩. 프로젝트 안 `.log` 파일을 찾아 이름으로 종류(에러 전용·SQL·일반)를 추정해 제안) + 실행 프로필로 띄운 서버의 콘솔 출력. 원본 로그는 복사하지 않고 오프셋만 저장한다. 2초 폴링, 크기 감소·inode 변경은 롤링으로 보고 처음부터 읽는다. 등록 시점부터 읽는다.
- 파서(`core/ops/issues/parse.ts`, 레코드는 시작 줄 또는 CRM처럼 메시지가 먼저 나오는 꼬리 줄 기준으로 조립): Java 예외(스택, Caused by), Spring 시작 실패, SQL 오류(log4jdbc `FAILED`, SQLException 계열), Node 오류, 그 밖의 ERROR 줄. 정상 SQL과 조회 결과 표(`jdbc.resultsettable`)는 읽고 버린다. 모르는 형식은 "기타"로 raw 보관.
- 지문: 앱 오류 = 예외 클래스 + 첫 앱 코드 프레임, SQL 오류 = SQLState/코드 + 리터럴을 `?`로 바꾼 SQL.
- `issue`(상태 open/resolved/ignored, 횟수, 처음·마지막, 재발) + `issue_event`(이슈당 최근 20개, 마스킹 후 저장, 30일). 해결한 이슈가 다시 나오면 재발로 열고 알린다.
- 마스킹(저장 전·전송 전): 이메일, 전화번호, 주민등록번호·카드번호·사업자번호 형태, JWT·Bearer, password/secret 값, JDBC URL 계정. Claude에 보낼 때는 SQL 리터럴도 기본으로 가린다.
- Claude 분석: 이슈 상세의 대화 패널. 보내기 전에 실제 보낼 텍스트를 미리보기로 확인한다. 읽기 전용(9.4와 같은 방식, 읽을 폴더 기본은 프로젝트 루트)으로 원인·관련 파일·수정 방향만 답하고, 앱은 코드를 쓰지 않는다. 수정은 [이 이슈로 새 터미널 열기](가린 내용을 앱 전용 폴더 `.aioffice/issues/issue-N.md`에 쓰고, 그 파일을 읽으라는 한 줄 첫 메시지로 `claude` 시작) 또는 [프롬프트 복사]로 사용자가 한다. 화면 상단에 개인정보·전송 주의 배너를 둔다.

## 18. 헬스체크와 Git 현황

- 헬스체크 `probe`(URL, 기대 상태 코드, 키워드, 주기 기본 30초, 타임아웃) + `probe_result`(1분 집계, 7일). http/https만. 실행 프로필 포트와 Actuator 의존성으로 `/actuator/health` 초안을 제안한다.
- Git 현황: 프로젝트와 git 하위 앱마다 `git status --porcelain=v2 --branch`, 마지막 커밋, stash 수. 읽기 전용, 자동 fetch 없음(버튼으로만, `GIT_TERMINAL_PROMPT=0`). 화면을 보는 동안 60초마다, 그리고 그 프로젝트 터미널의 Stop 보고 직후 갱신한다.

### 18.1 프로젝트 Git 탭 (P14)

- 구성: 서버 `core/ops/git-ops.ts`(변경·로그·커밋·push·pull·충돌 해결), `git-branch.ts`(브랜치·원격·push/pull 미리보기·`git init`), `git-account.ts`(계정), 웹 `components/git/`(GitPanel, BranchPopup, PushDialog, PullDialog, AccountsDialog, InitDialog). 모든 쓰기는 사용자가 누른 동작 하나이고 저장소 단위로 한 번에 하나만 실행한다(`exclusive`, 이미 진행 중이면 409).
- 저장소 인식: 프로젝트 루트, 그 아래 **2단계 폴더**(node_modules·dist 등 제외), `unit` git 단위. 루트가 저장소이면서 be/fe/mobile도 각자 저장소인 구성을 허용하고, 루트의 변경 목록에서는 중첩 저장소 폴더(`dir/`)를 뺀다. 클라이언트가 보내는 `path`는 이렇게 찾은 저장소와 일치해야 하고, 파일은 저장소 상대 경로(`..`·절대 경로 금지), 브랜치·원격 이름은 `checkRef`로 검증한다.
- push/pull: 대상은 명시(원격/브랜치) → upstream → origin+같은 이름 순. 푸시 미리보기는 `원격/브랜치..HEAD`(원격에 없으면 어느 원격에도 없는 커밋), 풀 미리보기는 `HEAD..원격/브랜치`. 푸시는 `HEAD:refs/heads/<브랜치>`, 강제는 `--force-with-lease`만. 풀은 merge·rebase·ff-only를 고르고, 충돌로 멈추면 `operation`(merge/rebase/cherry-pick, `.git` 안 파일로 판정)으로 상태를 보여 주며 abort/continue와 파일별 해결(내 쪽/받은 쪽/직접 고침)을 제공한다. 변경이 있어 막히면 git 메시지를 한국어로 풀어 보여 주고 자동 stash는 하지 않는다.
- 계정: 전역 목록은 DB(`git_account`), 적용은 저장소의 `--local` git config(`user.name/email`, `credential.https://호스트.username`, `core.sshCommand`)이므로 어느 저장소가 어느 계정인지는 git이 기준이다. 토큰은 `git credential approve`로 자격 증명 저장소에 넘기고 앱은 저장·로그에 남기지 않는다. 전역 git 설정은 건드리지 않는다.

## 19. 원격 접속과 보안 (v3.1)

- 모드: **로컬 전용**(기본, 127.0.0.1) / **원격 허용**(관리자 계정이 있어야 켤 수 있음, `config.server.host`를 `0.0.0.0`으로 저장하고 재시작 안내. 앱이 스스로 재시작하지 않는다).
- 관리자: ID/비밀번호(`node:crypto` scrypt + salt)를 `admin_auth`에, 로그인 세션은 `auth_session`(httpOnly·SameSite=Strict 쿠키, 7일). 로그인 실패 5회/IP → 10분 잠금, `auth_event` 기록. 비밀번호 분실은 서버 PC에서 `pnpm admin:reset`.
- 허용 IP: CIDR 목록. 비어 있으면 전체 허용 + 경고.
- 요청 검사 순서: 허용 IP → 루프백이면 통과("로컬도 로그인 요구"가 꺼져 있을 때) → 세션 쿠키 또는 Bearer 토큰. `/ws`도 같은 검사와 Origin 확인을 한다. `/api/hooks/*`는 실제 소켓 주소가 루프백일 때만 받는다(훅 스크립트는 토큰을 보내지 않는다).
- 리버스 프록시 뒤: "프록시 뒤에서 실행"을 켜면 `trustProxy`를 쓰고 루프백 면제를 끈다.
- HTTPS는 Tailscale 또는 리버스 프록시에 맡긴다. 원격 http 접속이면 경고 배너.
- 배포: 서버가 빌드된 웹(`packages/web/dist`)을 같은 포트로 제공한다. Linux 배포 방법은 `docs/deploy-linux.md`.
- DB: 인스턴스마다 로컬 SQLite. 앱 데이터(경로, PID, transcript, 오프셋, 메트릭)는 기계에 묶여 있어 공유 의미가 없고, 원격 DB는 네트워크 의존·비밀 유출·마이그레이션 동기화 비용만 늘린다. 필요해지면 원격 DB 대신 설정 내보내기/가져오기와 "연결된 인스턴스"(다른 인스턴스 API 조회)를 검토한다.

## 20. 화면·터미널 테마 (P12, 사용자 요청)

- 화면 테마: 다크(기본) / 라이트 / 시스템(OS의 `prefers-color-scheme`를 따라가며 바뀌면 즉시 전환), 포인트 색 4종(보라·파랑·초록·분홍).
- 구현: 화면 코드는 Tailwind 색(zinc, violet, red 등)을 그대로 쓰고, `<html>`에 `data-theme`·`color-scheme`과 Tailwind 색 변수를 덮어쓴다(`packages/web/src/lib/themes.ts`). 라이트는 zinc 단계를 뒤집고, 포인트 색은 violet 변수를 고른 색 단계로 바꾼다. 그래서 테마를 바꿔도 컴포넌트 코드는 수정하지 않는다.
- 터미널 색상: "화면 테마 따라가기"(기본) + 프리셋 8종(기본 다크·라이트, Dracula, Tokyo Night, One Dark, Solarized Dark·Light, Monokai). 열려 있는 xterm에 즉시 반영하고, 터미널 탭 줄 배경도 `--term-bg`/`--term-fg` 변수로 맞춘다. 글꼴·크기 설정(P1부터 있음)과 같은 "터미널 모양" 섹션에 둔다.
- 저장: 브라우저 localStorage(`ai-office:settings:appearance`)에만 둔다. 서버·DB 변경은 없고, 기기·브라우저마다 따로다. 첫 렌더 전에 적용해 깜빡임이 없다.

## 21. 프로젝트 문서 탭 (P15, 사용자 요청)

- 프로젝트 화면 "문서" 탭. 루트와 한 단계 아래의 `docs/` 폴더(예: `be/docs`)와 루트 마크다운을 읽기 전용으로 보여 준다(`core/docs.ts`, `/api/projects/:id/docs*`).
- 마크다운(marked + DOMPurify), PDF, 이미지, 텍스트. 앱은 이 파일을 쓰지 않는다.
