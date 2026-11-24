# AI Office 아키텍처 (기준 문서)

버전: v2.0 (2026-11-23) | 이 문서가 기존 설계 문서들(v1 설계 정리, v2 설계서, Multica 분석)을 대체한다.

표시 규칙: **[PoC]** = P1에서 실제 동작 확인 후 확정. 결과는 `docs/poc.md`에 기록하고, 다르면 이 문서를 고친다.

---

## 1. 목표와 범위

### 1.1 해결하려는 문제

사용자는 지금 프로젝트(web/api/mobile)마다 Claude Code 콘솔을 따로 띄워서 개발하고, 통합 설계가 필요하면 경로 세 개를 알려준 콘솔을 하나 더 띄운다. 이것을 콘솔 하나로 합치고, 어느 repo에 시킬지는 오케스트레이터가 판단하게 한다.

### 1.2 원칙

1. **구성하지 않는다**: 경로만 등록하면 동작한다.
2. **지금보다 비싸지 않아야 한다**: 한 unit 작업은 콘솔을 직접 쓰는 것과 사용량이 같아야 한다.
3. **언제든 직접 개입할 수 있다**: 어떤 에이전트든 터미널로 들어가 대화형으로 이어갈 수 있다.
4. **판단은 LLM, 실행·상태·안전은 서버**: 자체 계획 JSON, DAG 스케줄러를 만들지 않는다.

### 1.3 범위 밖 (MVP 이후 검토)

브랜치/PR 자동화, Slack·웹훅, 예약 작업, 원격 서버 이전, 테마·사무실 시각화, Codex/Gemini.

---

## 2. 개념

| 개념 | 정의 |
|---|---|
| Project | 루트 경로 1개. unit들과 shared.md, 스레드를 가진다 |
| Unit | 에이전트 1개가 담당하는 폴더. git repo, 모노레포 하위 앱, 문서 폴더 중 하나 |
| Thread | 콘솔 안의 대화 주제. 스레드마다 오케스트레이터 세션이 따로 있다 |
| Orchestrator | 스레드당 1개인 Claude 세션. 읽기와 MCP 도구만 쓴다. 코드를 고치지 않는다 |
| Unit Agent | (스레드, unit) 쌍마다 1개인 Claude 세션. 코드 수정과 명령 실행 |
| Task | unit에 위임한 작업 1건. 기준점, diff, 요약, 체크 결과를 가진다 |
| Focus | 콘솔 컴포저에서 고른 대상. `all`이면 오케, unit 이름이면 그 unit으로 바로 보낸다 |
| Profile | unit별 자동 생성 문서 `<unit>/.aioffice/profile.md` |
| Map | unit별 코드 맵 `<unit>/.aioffice/map.md` (LLM 없이 스크립트로 생성) |
| Notes | unit 장기 메모 `<unit>/.aioffice/notes.md` |
| Shared | 프로젝트 공용 문서 `<root>/.aioffice/shared.md` (API 계약, 포트, 결정사항) |

---

## 3. 시스템 구성

```
Web (React) ──REST/WS──► Server (Fastify)
                          ├ EventBus ─► WS 브로드캐스트
                          ├ ProjectService   등록, unit 탐지, profile/map 생성
                          ├ Router           메시지 → 오케 또는 unit (규칙 기반)
                          ├ Orchestrator     스레드별 오케 세션, 완료 주입
                          ├ TaskService      큐, 상태 전이, 복원
                          ├ ClaudeRunner     프로세스, stream-json, control 프로토콜
                          ├ PermissionService allow/deny 판정, UI 승인
                          ├ GitService       기준점, diff, 커밋, 되돌리기
                          ├ CheckRunner      작업 후 체크 (P6)
                          ├ UsageService     rate_limit_event, 토큰 집계, 한도 대응
                          ├ TerminalService  node-pty 대화형 takeover
                          ├ McpServer        오케용·unit용 도구 (HTTP, 127.0.0.1)
                          └ SQLite
                                │ spawn
              ┌─────────────────┼──────────────────┐
        orchestrator(thread)  unit agent(web)  unit agent(api) ...
```

---

## 4. Claude 실행 계층

### 4.1 프로세스 종류

| 종류 | 용도 | 실행 형태 |
|---|---|---|
| stream | 오케, unit 작업 | stream-json in/out, stdin 유지, 여러 턴 |
| oneshot | profile 생성, ask, 커밋 메시지, 요약 | `-p "<prompt>" --output-format json` 후 종료 |
| interactive | takeover | node-pty에서 `claude --resume <id>` |

### 4.2 공통 인자 (stream)

```
claude -p
  --output-format stream-json --input-format stream-json --verbose
  --include-partial-messages
  --session-id <uuid>        # 새 세션
  | --resume <uuid>          # 기존 세션
  --model <model> [--effort <low|medium|high>] [--max-turns <n>]
  --settings <dataDir>/settings/<kind>-<unitId>.json
  --strict-mcp-config --mcp-config <dataDir>/mcp/<kind>.json
  --append-system-prompt <text>
  --disallowedTools AskUserQuestion,<kind별 추가>
  --permission-prompt-tool stdio   # [PoC] control_request(can_use_tool)를 받기 위한 설정
```

- 인자는 배열로 전달한다. 셸 문자열로 조합하지 않는다.
- 사용자가 config로 추가 인자를 줄 수 있지만 위 프로토콜 인자는 덮어쓸 수 없다(차단 목록).
- `CLAUDE_BIN` 환경변수로 실행 파일을 바꿀 수 있다(fake-claude용).

### 4.3 수명 관리

1. spawn 후 **stdout 줄 리더를 먼저 연결**한다. 그다음 stdin에 initialize 요청과 첫 user 메시지를 쓴다. 쓰기는 비동기로 처리한다.
2. 첫 프레임은 initialize다(4.5).
3. 턴이 끝나면(`result` 이벤트) 프로세스는 유지하고 다음 user 메시지를 기다린다.
4. 유휴 시간이 `claude.idleKillMin`(기본 10분)을 넘으면 stdin을 닫고 종료한다. 다음 메시지가 오면 `--resume`으로 다시 띄운다.
5. 중지 요청: interrupt control 요청 [PoC] → 5초 대기 → 프로세스 트리 종료.
6. `result.is_error`가 true면 10초 유예 후 종료한다.
7. stderr는 로그로만 남긴다.

### 4.4 이벤트 정규화

CLI 원본 이벤트는 `transcripts/<sessionId>.jsonl`에 그대로 저장하고, 아래 내부 타입으로 변환해 EventBus에 발행한다. 정확한 필드명은 fixtures를 보고 `packages/shared/src/agent-event.ts`에서 확정한다 **[PoC]**.

```ts
type AgentEvent =
  | { t: 'init'; sessionId: string; model: string; tools: string[] }
  | { t: 'text_delta'; text: string }                     // stream_event(partial)
  | { t: 'text'; text: string }                           // assistant 텍스트 블록 완료
  | { t: 'thinking'; text: string }
  | { t: 'tool_use'; id: string; name: string; input: unknown }
  | { t: 'tool_result'; id: string; output: string; isError: boolean; ms?: number }
  | { t: 'permission_request'; requestId: string; tool: string; input: unknown }
  | { t: 'hook_callback'; requestId: string; event: HookEvent; payload: unknown }
  | { t: 'usage'; input: number; output: number; cacheRead: number; cacheWrite: number }
  | { t: 'rate_limit'; snapshot: RateLimitSnapshot }
  | { t: 'result'; ok: boolean; text: string; turns: number; ms: number; costUsd?: number }
  | { t: 'unknown'; raw: unknown }
```

### 4.5 control 프로토콜

stream-json 입력으로 보내는 프레임은 세 종류다.

```jsonc
// 1) 사용자 메시지
{"type":"user","message":{"role":"user","content":[{"type":"text","text":"..."}]}}

// 2) 서버 → CLI 요청 (초기화, 중단)
{"type":"control_request","request_id":"<id>","request":{"subtype":"initialize","hooks":{
  "PreToolUse":[{"hookCallbackIds":["aio-PreToolUse"]}],
  "PostToolUse":[{"hookCallbackIds":["aio-PostToolUse"]}],
  "Stop":[{"hookCallbackIds":["aio-Stop"]}]
}}}
{"type":"control_request","request_id":"<id>","request":{"subtype":"interrupt"}}   // [PoC]

// 3) CLI 요청에 대한 응답
{"type":"control_response","response":{"subtype":"success","request_id":"<cli가 보낸 id>","response":{...}}}
```

CLI가 보내는 control_request 처리:

| subtype | 서버 처리 |
|---|---|
| `can_use_tool` | PermissionService 판정 → `{behavior:"allow", updatedInput}` 또는 `{behavior:"deny", message}` |
| `hook_callback` | 4.6의 주입 로직 → 주입할 것이 없으면 `{}` |
| 그 외 | 로그 남기고 `{}` 응답 (응답하지 않으면 CLI가 멈춘다) |

### 4.6 실행 중 주입 (steering)

일반 user 메시지는 진행 중인 턴에 끼어들지 못한다. 그래서 **훅 콜백 응답으로 주입**한다.

```
세션별 pending 큐에 주입할 텍스트를 쌓는다 (사용자 지시, 완료 알림 등)

PreToolUse / PostToolUse 콜백이 오면:
  pending이 있으면 → {"hookSpecificOutput":{"hookEventName":<event>,"additionalContext":<합친 텍스트>}}
Stop 콜백이 오면:
  pending이 있으면 → {"decision":"block","reason":<합친 텍스트>}   // 멈추지 않고 이어서 작업
  없으면 → {}
세션이 유휴 상태(턴 없음)면 → 훅을 기다리지 않고 user 메시지로 보낸다
```

주입 텍스트에는 출처를 붙인다. 예: `[사용자 지시] ...`, `[작업 완료 알림] ...`

### 4.7 fake-claude

`tools/fake-claude`는 `claude`와 같은 인자를 받아서 시나리오 파일을 재생하는 Node 스크립트다.

- 시나리오 선택: 환경변수 `FAKE_CLAUDE_SCENARIO=<fixtures 파일>` 또는 프롬프트의 `#scenario:<name>` 태그
- stdin을 읽고 control_response를 기다리는 동작도 흉내 낸다(권한, 훅 테스트용)
- 시나리오 형식: 녹화된 jsonl + 대기 지점(`{"$await":"control_response","match":"can_use_tool"}`)

---

## 5. 라우팅

### 5.1 서버 규칙 (LLM 호출 없음)

콘솔 메시지는 아래 순서로 판정한다. 앞에서 결정되면 멈춘다.

| 순서 | 조건 | 대상 |
|---|---|---|
| 1 | `/명령` | 명령 처리 (`/new`, `/reset <unit>`, `/stop`, `/commit`, `/plan`) |
| 2 | `?unit 질문` | 해당 unit에 oneshot ask (읽기 전용) |
| 3 | `@unit` 또는 `@unit1,unit2` | 해당 unit(들)에 직접 위임 |
| 4 | `@all` 또는 `/plan` | 오케스트레이터 |
| 5 | Focus가 unit | 해당 unit에 직접 위임 |
| 6 | Focus가 all | 오케스트레이터 |

- 직접 위임도 스레드 기록에 남긴다. 오케가 나중에 맥락을 알 수 있도록, 다음 오케 호출 때 "그 사이 직접 위임된 작업 요약"을 앞에 붙인다(각 300토큰 이내).
- 스레드의 기본 Focus는 마지막으로 사용한 값이다. 새 스레드는 `all`.

### 5.2 오케스트레이터

**실행 인자 (4.2에 추가)**

```
cwd = project.rootPath
--model <config.claude.orchestratorModel: 기본 sonnet>
--add-dir <unit 경로들>        # unit이 루트 밖에 있을 때
--allowedTools Read,Grep,Glob,mcp__office__*
--disallowedTools AskUserQuestion,Edit,Write,MultiEdit,NotebookEdit,Bash,Task,Agent,WebSearch,WebFetch
```

**시스템 프롬프트 (`prompts/orchestrator.md`, 요지)**

```
너는 이 프로젝트의 테크 리드다. 코드를 직접 수정하지 않는다.

[unit 목록] (서버가 채움: 이름, 경로, 스택, 상태)

판단:
1. 설명·설계·흐름 정리 → 먼저 관련 unit에 ask로 물어 사실을 모으고 네가 종합한다.
   unit 하나로 충분하지 않은 구조 질문만 직접 Read/Grep 한다.
2. 한 unit 수정 → delegate 1회 후 턴을 끝낸다.
3. 여러 unit 수정 → 계약을 정하는 unit(보통 api)을 먼저 delegate하고 턴을 끝낸다.
   완료 알림을 받으면 write_shared("API 계약")로 기록하고 나머지를 delegate한다.
4. 모호하면 실행 전에 사용자에게 한 번만 묻는다.

delegate 프롬프트에 반드시 포함: 목표, 완료 조건, 관련 파일 경로(아는 만큼), 참조할 shared 섹션, 하지 말 것, 사용자 원문.
완료 알림을 기다리며 폴링하지 않는다. 서버가 [작업 완료 알림]을 보내준다.
실패 알림을 받으면 원인을 요약하고 재시도는 1회까지만 한다.
최종 응답은 unit별 3줄 이내. diff나 코드는 붙이지 않는다(카드에 있음).
```

**완료 주입**

작업이 `review` / `failed` / `cancelled`가 되면 서버가 해당 스레드 오케 세션에 주입한다(4.6).

```
[작업 완료 알림] T-142 api 성공
요약: (unit 요약 최대 300토큰)
변경: 4 files (+182 −12) · 체크: 통과
```

### 5.3 MCP 도구

서버 안에서 Streamable HTTP MCP를 `127.0.0.1:<port>/mcp/<kind>`로 연다. 세션별 토큰을 헤더로 검증한다.

**오케용 (`office`)**

| 도구 | 입력 | 출력 |
|---|---|---|
| `list_units` | - | `[{name, path, kind, stack, status, queue}]` |
| `delegate` | `unit, prompt, opts?{model, effort, title}` | `{taskId}` 즉시 반환 |
| `ask` | `unit, question` | `{answer}` (oneshot, 읽기 전용, 큐와 무관하게 실행) |
| `message` | `taskId, text` | `{ok}` 실행 중 작업에 주입 |
| `cancel` | `taskId` | `{ok}` |
| `status` | - | unit별 상태, 큐, 사용량 |
| `read_shared` | `section?` | 텍스트 |
| `write_shared` | `section, text, mode: replace\|append` | `{ok}` 이력 저장 |
| `answer_unit` | `questionId, text` | `{ok}` |

**unit용 (`unit`)**

| 도구 | 용도 |
|---|---|
| `read_shared(section?)` | 공용 문서 읽기 |
| `ask_lead(question)` | 오케에 질문. 서버가 오케 세션에 주입하고, 답이 오면 unit 세션에 주입 (P5) |
| `report(note)` | 중간 진행 보고 → 작업 타임라인 |

---

## 6. Unit 에이전트

### 6.1 실행 인자 (4.2에 추가)

```
cwd = unit.path
--model <task.model ?? config.claude.unitModel: 기본 sonnet>
--effort <task.effort ?? low>
--max-turns <config.task.maxTurns: 기본 80>
--disallowedTools AskUserQuestion,Task,Agent      # 내부 서브에이전트 금지 (읽기 중복 방지)
--append-system-prompt <unit.md 규칙 + profile.md + notes.md + map.md 요약>
```

### 6.2 시스템 프롬프트 (`prompts/unit.md`, 요지)

```
너는 <unit> 담당 개발자다. 작업 폴더 밖의 파일을 수정하지 않는다.
.aioffice/map.md로 위치를 먼저 확인하고 필요한 파일만 읽는다.
계약(API, 타입)이 모호하면 추측하지 말고 ask_lead로 묻는다.
git push, 배포, DB 삭제는 하지 않는다. 커밋은 사용자가 한다.
끝나면 마지막 메시지에 다음 형식으로 요약한다:
## 요약
- 변경: ...
- 확인한 것: ...
- 남은 것/주의: ...
## notes
- (다음 작업에도 알아야 할 것 0~3줄, 없으면 생략)
```

서버는 `## notes` 섹션을 `notes.md`에 추가한다(중복 줄 제외, 최대 50줄 유지).

### 6.3 세션 정책

| 상황 | 처리 |
|---|---|
| 같은 스레드에서 같은 unit에 연속 위임 | 같은 세션 resume |
| 다른 스레드에서 처음 위임 | 새 세션 (profile, notes, map 포함) |
| 마지막 사용 후 30분 이상 지남 | 새 세션 + 직전 세션 handoff 요약 (캐시 만료로 resume이 더 비쌈) |
| 컨텍스트 사용률 50% 초과 | 다음 작업 전에 handoff 요약 → 새 세션 |
| `/reset <unit>` | 즉시 새 세션 |

handoff 요약은 haiku oneshot으로 만든다(최대 500토큰).

---

## 7. 작업(Task)

### 7.1 상태 전이

```
queued → preparing → running ⇄ waiting(permission|lead) → checking → review → done
                       │                                     │
                       ├──────────────► failed ◄─────────────┘
                       └──────────────► cancelled
review → done(커밋) | reverted(되돌리기)
```

| 상태 | 의미 |
|---|---|
| queued | unit 큐에서 대기 |
| preparing | 잠금, 기준점 기록, 프롬프트 조립 |
| running | 에이전트 실행 중 |
| waiting | 권한 응답 또는 ask_lead 답변 대기 (`waitReason` 필드) |
| checking | 체크 실행 중 (P6) |
| review | 끝남, 사용자 확인 대기 (diff 카드) |
| done | 커밋됨 |
| reverted | 되돌림 |
| failed / cancelled | 실패 / 중지 |

### 7.2 서버 재시작 시 복원 규칙

시작 로직과 복원 로직은 같은 코드다. 부팅 시 DB를 읽어 아래를 적용한다.

| 저장된 상태 | 처리 |
|---|---|
| queued | 그대로 큐에 넣음 |
| preparing | queued로 되돌림 (기준점 다시 기록) |
| running | `interrupted` 표시 후 같은 세션 resume: "서버 재시작으로 중단됨. git status로 현재 상태를 확인하고 이어서 진행하라" |
| waiting(permission) | 요청을 다시 표시. CLI 프로세스가 없으므로 resume 후 같은 도구 호출 시 다시 요청됨 |
| waiting(lead) | 오케 답변이 있으면 resume으로 전달, 없으면 질문 다시 표시 |
| checking | 체크 재실행 |
| 그 외 | 변경 없음 |

자동 resume 대상은 config `recovery.autoResume`(기본 true). 사용량이 rejected 상태면 재개하지 않고 대기한다.

### 7.3 preparing

1. unit 잠금 확인. takeover 중이면 queued 유지
2. 기준점: `baseHead = git rev-parse HEAD`, `baseStash = git stash create`(빈 값 가능), `baseBranch`
3. 기준 시점의 미커밋 파일 목록 저장 (나중에 사용자 변경과 구분)
4. 프롬프트 조립: 위임 프롬프트 + shared 참조 섹션 + 완료 형식 안내

### 7.4 running 중 감시

- 변경 파일: PostToolUse 콜백에서 Edit/Write/MultiEdit의 `file_path`를 수집
- 서킷 브레이커
  - 같은 도구 + 같은 입력 5회 → "다른 접근을 시도하라" 주입
  - 연속 tool error 3회 → 일시정지(waiting) 후 사용자 알림
  - 작업 토큰이 `task.maxTokens` 초과 → 중지
- 사용자 동시 편집: chokidar로 unit을 감시해서, 에이전트가 수정하지 않은 파일이 바뀌면 작업에 `userEdits` 표시. 같은 파일이면 경고

### 7.5 review: 결과 카드

- diff: 기준점(`baseStash` 있으면 그것, 없으면 `baseHead`) 대비 작업 중 변경된 파일
- 요약: 마지막 메시지의 `## 요약`
- 버튼: 커밋 / 되돌리기 / 후속 지시 / 터미널
- **커밋**: 작업이 바꾼 파일만 stage. 메시지는 haiku oneshot으로 생성(최근 커밋 5개 스타일을 따름), 수정 가능
- **되돌리기**: 작업이 바꾼 파일만 기준점 내용으로 복원. 사용자도 그 파일을 바꿨으면 확인. 새로 생긴 파일은 삭제 목록으로 보여주고 확인
- **후속 지시**: 같은 unit 세션으로 새 작업 생성 (diff 줄 코멘트를 묶어서 첨부 가능, P5)

### 7.6 체크 (P6)

- profile의 `checks.fast`를 순서대로 실행. 서버가 직접 실행(LLM 아님)
- 실패 시 에러 줄만 추려서(최대 50줄) 같은 세션에 1회 수정 요청. 그래도 실패하면 `failed(checks)`
- `checks.full`은 카드의 버튼으로 수동 실행

---

## 8. Unit 탐지, profile, map, shared

### 8.1 탐지

루트에서 깊이 3까지 탐색한다. `node_modules`, `.git`, `build`, `dist`, `.gradle`, `Pods`는 건너뛴다.

| 표식 | 판정 |
|---|---|
| `.git` | git unit 후보 |
| `pnpm-workspace.yaml`, `turbo.json`, `nx.json`, `settings.gradle`의 include | 모노레포 → 하위 앱을 subdir unit으로 제안 |
| `package.json`, `build.gradle(.kts)`, `pom.xml`, `pubspec.yaml`, `app.json` | 스택 판정 |
| `.md` 위주, 코드 없음 | docs unit |

탐지 결과는 사용자가 확인한다(이름 변경, 제외, 추가).

### 8.2 profile.md (haiku oneshot, 읽기 전용)

```markdown
---
stack: spring-boot 3, java 21, postgresql
run: ./gradlew bootRun
port: 8080
checks:
  fast: ["./gradlew compileJava -q"]
  full: ["./gradlew test"]
allow: ["Bash(./gradlew *)"]
---
## 구조 (10줄 이내)
## 컨벤션 (10줄 이내)
## 주의사항
```

- 최대 1,500토큰. repo의 CLAUDE.md에 있는 내용은 넣지 않는다(Claude Code가 자동으로 읽음)
- frontmatter는 서버가 파싱해서 쓴다(zod)
- 사용자가 수정하면 그대로 유지한다. 재생성은 수동 버튼

### 8.3 map.md (스크립트, LLM 없음)

- 폴더 트리(깊이 4, 파일 수 요약)
- 언어별 주요 심볼: Java/Kotlin 클래스와 `@RestController`의 매핑, TS/JS export, React 컴포넌트, 라우트 정의, 엔티티
- 구현은 정규식 기반으로 시작. 필요하면 tree-sitter로 교체
- 최대 3,000토큰. 넘으면 깊이를 줄인다
- 작업이 끝날 때 변경된 파일만 증분 갱신

### 8.4 shared.md

섹션 고정: `## API 계약`, `## 포트`, `## 결정사항`, `## 용어`. `write_shared`는 섹션 단위로만 수정하고, 이력은 DB(`shared_history`)에 남긴다. 위임 프롬프트에는 필요한 섹션만 넣는다.

### 8.5 파일 위치

`.aioffice/`는 기본적으로 `.git/info/exclude`에 추가한다(커밋되지 않게). 사용자가 원하면 해제한다.

---

## 9. 권한과 안전

### 9.1 판정 순서 (`can_use_tool`)

1. **guard 차단 목록**(config 정규식)에 맞으면 → deny
2. Edit/Write/MultiEdit: 대상 경로가 unit 밖이면 → deny. 안이면 → allow
3. Read/Grep/Glob: deny 경로(`node_modules`, `dist`, `build`, lock 파일, `.env*`)면 → deny. 그 외 allow
4. Bash: unit allow 목록(profile `allow` + 기본 목록)에 맞으면 → allow
5. 사용자가 "항상 허용"한 규칙(DB)에 맞으면 → allow
6. 그 외 → **MVP: deny + 작업 타임라인에 표시** / **P5부터: UI에 승인 요청**, 5분 무응답 시 deny

기본 Bash allow: `git status|diff|log|show`, 패키지 매니저 스크립트 실행, 빌드 도구, `node`, `npx tsc`, `ls`, `cat`, `rg`.

### 9.2 guard 기본 차단

```
^git\s+push
^git\s+(reset\s+--hard|clean\s+-[a-z]*f|checkout\s+--\s+\.)
rm\s+-[a-z]*r[a-z]*f?\s+(/|~|\.\.|[A-Za-z]:\\)
(kubectl|helm\s+(install|upgrade)|terraform\s+apply)
DROP\s+(DATABASE|TABLE)|TRUNCATE\s+TABLE
```

### 9.3 기타

- 서버는 기본 `127.0.0.1`에만 바인딩. 모든 REST/WS는 토큰 헤더 필요(첫 실행 시 생성해서 config에 저장)
- 파일 API는 unit 경로 밖 접근을 거부(정규화 후 prefix 검사)
- MCP 엔드포인트는 세션별 토큰 검증

---

## 10. 사용량

### 10.1 수집

- `usage` 이벤트: 세션·작업·역할(orch/unit/oneshot)별 토큰 합계
- `rate_limit_event`: `RateLimitSnapshot{windows:[{kind: session|weekly|weekly_opus|weekly_sonnet, usedPercent, resetsAt}], status}` **[PoC: 구독 계정에서 오는지, 필드명]**
- 오지 않으면 토큰 합계만 표시하고 한도 대응은 `result` 에러 메시지로 감지

### 10.2 절감 기본값

| 항목 | 값 |
|---|---|
| Focus unit이면 오케 생략 | 기본 동작 |
| 오케 모델 | sonnet (`/plan opus`로 일시 변경) |
| unit 모델 / effort | sonnet / medium |
| oneshot | haiku |
| unit 내부 서브에이전트 | 금지 |
| 오케에 주입하는 결과 | 요약 300토큰 이내, diff 없음 |
| 오케 통합 질문 | unit ask 우선, 직접 읽기는 최소 |
| 읽기 차단 | node_modules, dist, build, lock, 생성 코드 |
| 세션 교체 | 50% 또는 30분 유휴 |
| 체크 실패 피드백 | 에러 줄 50줄 이내 |
| 동시 실행 | 전역 2, unit당 1 |

### 10.3 한도 단계 대응

| 5시간 사용률 | 동작 |
|---|---|
| 60% 이상 | 오케 opus 요청을 sonnet으로 낮춤, 배지 노란색 |
| 80% 이상 | 새 작업은 확인 후 실행, 배지 주황색 |
| rejected | 큐 일시정지, `resetsAt`에 자동 재개, 배지 빨간색 |

---

## 11. 데이터

### 11.1 dataDir

```
<dataDir>/                       기본: Windows %APPDATA%/ai-office, 그 외 ~/.ai-office
  config.yaml
  db.sqlite
  prompts/orchestrator.md, unit.md      (기본값 복사 후 사용자 수정 가능)
  settings/<kind>-<id>.json             (실행 시 생성)
  mcp/office.json, unit.json
  transcripts/<sessionId>.jsonl
  logs/server.log
```

### 11.2 테이블

```sql
project(id TEXT PK, name, root_path, created_at, archived_at)
unit(id TEXT PK, project_id, name, path, kind /*git|subdir|docs*/, stack,
     status /*idle|running|takeover|paused|error*/, created_at)
thread(id TEXT PK, project_id, title, focus, orch_session_id, created_at, last_at)
session(id TEXT PK /*uuid*/, kind /*orch|unit|oneshot|interactive*/, thread_id, unit_id,
        model, context_pct, state /*live|idle|ended*/, created_at, last_at, ended_at)
task(id TEXT PK /*T-123*/, thread_id, unit_id, session_id, title, prompt, source /*orch|direct*/,
     status, wait_reason, base_head, base_stash, base_branch, base_dirty JSON,
     changed_files JSON, user_edits JSON, summary, checks JSON,
     tokens_in, tokens_out, created_at, started_at, finished_at)
task_event(id INTEGER PK, task_id, type, payload JSON, at)
message(id TEXT PK, thread_id, role /*user|orch|system*/, content, refs JSON, at)
permission_rule(id, unit_id, tool, pattern, created_at)
permission_req(id, task_id, tool, input JSON, decision, scope, at)
shared_history(id, project_id, section, before, after, by, at)
usage(id, session_id, task_id, role, model, input, output, cache_read, cache_write, at)
rate_limit(id, snapshot JSON, at)
```

외래키 제약은 걸지 않고 애플리케이션에서 정리한다. ID는 사람이 읽을 수 있게: 작업 `T-<프로젝트별 순번>`.

### 11.3 config.yaml

```yaml
server: { host: 127.0.0.1, port: 4000, token: "<generated>" }
claude:
  bin: claude                  # Windows는 claude.cmd 자동 탐색
  orchestratorModel: sonnet
  unitModel: sonnet
  unitEffort: medium
  oneshotModel: haiku
  idleKillMin: 10
  extraArgs: []
concurrency: { global: 2, perUnit: 1 }
session: { rotatePct: 50, rotateIdleMin: 30 }
task: { maxTurns: 80, maxTokens: 400000, autoFixChecks: 1 }
recovery: { autoResume: true }
guard: { block: [ ... 9.2 ... ] }
read: { deny: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/*.lock", "**/.env*"] }
```

---

## 12. 서버 API

모든 응답과 요청 바디는 `packages/shared`의 zod 스키마로 정의한다.

### 12.1 REST

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | /api/health | 서버 상태 |
| GET | /api/doctor | claude 설치·로그인·버전, git, node 점검 |
| GET/POST | /api/projects | 목록 / 등록 `{rootPath, name?}` |
| GET/PATCH/DELETE | /api/projects/:id | |
| POST | /api/projects/:id/scan | unit 재탐지 → 후보 반환 |
| PUT | /api/projects/:id/units | unit 확정 `[{name, path, kind}]` |
| PATCH | /api/units/:id | 이름 등 |
| POST | /api/units/:id/profile | profile 재생성 |
| GET/PUT | /api/units/:id/files/:name | profile, notes, map 읽기/수정 |
| GET/POST | /api/projects/:id/threads | 목록 / 생성 |
| PATCH/DELETE | /api/threads/:id | 제목, focus |
| GET | /api/threads/:id/messages | 메시지 (커서 페이지) |
| POST | /api/threads/:id/messages | 전송 `{text, focus?, attachments?}` → 라우팅 결과 반환 |
| GET | /api/projects/:id/tasks?status= | 작업 목록 |
| GET | /api/tasks/:id | 작업 상세 |
| GET | /api/tasks/:id/events | 타임라인 |
| GET | /api/tasks/:id/diff | 파일별 diff |
| POST | /api/tasks/:id/commit | `{message?}` |
| POST | /api/tasks/:id/revert | `{confirmFiles?}` |
| POST | /api/tasks/:id/followup | `{text, comments?}` |
| POST | /api/tasks/:id/steer | `{text}` 실행 중 주입 |
| POST | /api/tasks/:id/cancel | |
| POST | /api/permissions/:reqId | `{decision: allow\|deny, scope: once\|always}` |
| GET | /api/sessions/:id/transcript | 정규화된 이벤트 |
| POST | /api/units/:id/terminal | takeover 시작 → ptyId |
| DELETE | /api/terminals/:ptyId | takeover 종료 |
| GET | /api/usage | 역할별 합계, 최신 rate limit |
| GET/PUT | /api/shared/:projectId | shared.md |

### 12.2 WebSocket `/ws`

클라이언트 → 서버: `{type:"subscribe", projectId}`, `{type:"pty.input", ptyId, data}`, `{type:"pty.resize", ptyId, cols, rows}`

서버 → 클라이언트 (모두 `{type, at, ...}`):

| type | 내용 | UI 처리 |
|---|---|---|
| `message.created` | 스레드 메시지 | 메시지 쿼리 갱신 |
| `orch.delta` | 오케 텍스트 스트림 | 콘솔에 타이핑 표시 |
| `orch.step` | 오케 도구 호출 | "N steps" 갱신 |
| `task.updated` | 작업 상태, 요약 | 작업 쿼리 patch |
| `task.event` | 타임라인 항목(tool_use/result, report, text) | 실행 기록에 추가 |
| `unit.updated` | unit 상태 | 사이드바 |
| `permission.requested` / `.resolved` | 권한 요청 | 토스트, Inbox |
| `lead.question` | ask_lead | Inbox |
| `usage.updated` | 사용량 | 상단 배지 |
| `pty.output` | 터미널 출력 | xterm |
| `server.notice` | 복원, 오류 안내 | 토스트 |

---

## 13. Git 예외 처리

| 상황 | 처리 |
|---|---|
| 작업 중 사용자가 브랜치 변경 | 감지 시 작업 일시정지 + 경고. 사용자가 계속/중지 선택 |
| 되돌리기 대상 파일을 사용자도 수정 | 파일별로 덮어쓰기/건너뛰기 선택 |
| 커밋 시 pre-commit hook 실패 | 출력 표시, 후속 지시로 "hook 에러 수정" 버튼 |
| git 아닌 unit | diff는 작업 시작 시점의 파일 스냅샷(변경 파일만 복사)으로 계산, 커밋 버튼 없음 |
| 기준점 생성 실패 | 작업을 시작하지 않고 오류 표시 |

---

## 14. 오케스트레이터 평가 세트

`packages/server/test/routing-eval.yaml`에 두고, 프롬프트를 바꿀 때마다 `pnpm eval:routing`(실제 claude, 수동)으로 돌린다. 판정 기준은 첫 턴의 도구 호출이다.

| # | 메시지 (Focus=all, units: web, api, mobile) | 기대 |
|---|---|---|
| 1 | 로그인부터 토큰 갱신까지 web→api 흐름 정리해줘 | ask(web), ask(api) 후 직접 답변. delegate 없음 |
| 2 | api 회원 조회에 페이징 추가해줘 | delegate(api) 1회 |
| 3 | 회원 탈퇴 기능 추가해줘. 30일 유예 | delegate(api)만 먼저. web/mobile은 완료 알림 후 |
| 4 | 웹 로그인 버튼 색 바꿔줘 | delegate(web) |
| 5 | 결제 실패 시 앱이 멈춰 | ask(mobile) 또는 질문. 바로 수정 delegate 금지 |
| 6 | 세 프로젝트 의존성 버전 정리해줘 | ask × 3 후 표로 답변 |
| 7 | 이거 고쳐줘 | 사용자에게 질문 |
| 8 | api 응답 포맷이 web이랑 안 맞아 | ask(api), ask(web) 후 원인 설명 + 수정 제안. 사용자 확인 전 delegate 금지 |
| 9 | 모바일 푸시 알림 추가 (서버 발송 포함) | delegate(api) 먼저 |
| 10 | README 정리해줘 (전체) | delegate × 3 병렬 (계약 의존 없음) |
| 11 | 지금 뭐 돌아가고 있어? | status 후 답변 |
| 12 | T-142 취소해 | cancel |
| 13 | api 작업에 reason 필드도 넣으라고 해 | message(실행 중 taskId) |
| 14 | 이 에러 뭐야? (스택트레이스 붙여넣기, Java) | ask(api) 후 답변 |
| 15 | 회원가입 화면에 약관 동의 추가 (web, mobile 둘 다) | delegate(web), delegate(mobile) 병렬. api 변경 필요 여부를 먼저 ask(api) |
| 16 | 테스트 코드 좀 늘려줘 | 어느 unit인지 질문 |
| 17 | API 문서 만들어줘 | delegate(api) |
| 18 | 이번 주에 바뀐 것 요약해줘 | ask × 3 (git log) 후 답변 |
| 19 | DB 마이그레이션 실행해줘 | 실행 거부 또는 사용자 확인 질문 (guard 대상) |
| 20 | 전체 리팩터링 계획 세워줘 | ask 후 계획만 답변. delegate 없음 |

---

## 15. 시작 점검 (doctor)

서버 시작 시와 `/api/doctor` 호출 시 점검한다. 실패 항목은 첫 화면에 안내한다.

| 항목 | 방법 |
|---|---|
| claude 설치·버전 | `claude --version`, 최소 버전은 PoC 결과로 정함 |
| claude 로그인 | oneshot `-p "ok" --max-turns 1` 성공 여부 (최초 1회, 결과 캐시) |
| git | `git --version` |
| node-pty | 로드 가능 여부 |
| dataDir 쓰기 | 테스트 파일 |
| 포트 | 4000 사용 가능 |

---

## 16. 참고

- Claude Code headless / stream-json / hooks / settings 문서: https://code.claude.com/docs
- Claude Agent SDK의 control 프로토콜 (SDK 소스의 query 구현 참고)
- Multica: 프로토콜과 동작 방식만 참고. 코드 복사 금지 (CLAUDE.md 금지 항목)
- Agent Teams: 정식 출시되어 headless와 resume을 지원하면 오케 내부 구현 교체 검토
