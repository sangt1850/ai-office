# PoC·형식 확인 기록

> 1~3절은 v2(headless stream-json) 시절 PoC로, 지금은 oneshot 실행(Bootstrap·래칫·assist·오류 분석)에만 해당한다. v3 확인은 아래 "v3 확인" 이후를 본다.

# P1-0 PoC 결과 (v2)

실행 환경: Windows 11, Claude Code 2.1.76, Node 24.14.0
실행일: 2026-11-23

## 1. 이벤트 형식 (fixtures 기반)

### init (type: system, subtype: init)
```json
{
  "type": "system",
  "subtype": "init",
  "cwd": "...",
  "session_id": "<uuid>",
  "tools": ["Read", "Edit", ...],
  "model": "claude-opus-4-6[1m]",
  "permissionMode": "auto",
  "claude_code_version": "2.1.76",
  "mcp_servers": [...],
  "agents": [...],
  "skills": [...],
  "fast_mode_state": "off"
}
```
- ARCHITECTURE.md 예상과 다름: `type: "system"`, `subtype: "init"` (최상위 `type: "init"`이 아님)
- tools 목록에 ToolSearch가 포함됨 (deferred tools 패턴)

### hook events (type: system, subtype: hook_started / hook_response)
- SessionStart 훅이 자동 실행됨 (사용자 설정 기준)
- 별도 control_request 없이 `type: "system"` 이벤트로 옴

### assistant (type: assistant)
```json
{
  "type": "assistant",
  "message": {
    "model": "...",
    "id": "msg_...",
    "role": "assistant",
    "content": [
      {"type": "text", "text": "..."} |
      {"type": "thinking", "thinking": "...", "signature": "..."} |
      {"type": "tool_use", "id": "toolu_...", "name": "Read", "input": {...}}
    ],
    "usage": {
      "input_tokens": N,
      "cache_creation_input_tokens": N,
      "cache_read_input_tokens": N,
      "output_tokens": N
    }
  },
  "session_id": "...",
  "parent_tool_use_id": null
}
```
- assistant 이벤트가 content 블록이 추가될 때마다 중복 발행됨 (thinking → tool_use 등)
- 같은 message id인데 content가 점점 늘어남 (incremental)

### tool result (type: user, tool_result)
```json
{
  "type": "user",
  "message": {
    "role": "user",
    "content": [{"tool_use_id": "...", "type": "tool_result", "content": "..."}]
  },
  "tool_use_result": { "type": "text", "file": {...} }
}
```
- tool_use_result에 추가 메타데이터 포함

### rate_limit_event
```json
{
  "type": "rate_limit_event",
  "rate_limit_info": {
    "status": "allowed",
    "resetsAt": 1796083200,
    "rateLimitType": "overage",
    "overageStatus": "allowed",
    "overageResetsAt": 1796083200,
    "isUsingOverage": false
  }
}
```
- 매 턴 끝에 옴
- ARCH 예상과 다름: `rate_limit_info` 필드명, `windows` 배열 아님 → 단일 객체
- `rateLimitType`: "overage" (구독 계정)

### result
```json
{
  "type": "result",
  "subtype": "success" | "error_max_turns",
  "is_error": false,
  "duration_ms": N,
  "duration_api_ms": N,
  "num_turns": N,
  "result": "...",
  "stop_reason": "end_turn" | "tool_use",
  "session_id": "...",
  "total_cost_usd": N,
  "usage": { ... 합계 ... },
  "modelUsage": { "<model>": { "inputTokens": N, "outputTokens": N, ... } }
}
```

### stream_event (--include-partial-messages)
```json
{"type": "stream_event", "event": {"type": "message_start", ...}}
{"type": "stream_event", "event": {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}}
{"type": "stream_event", "event": {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "one"}}}
{"type": "stream_event", "event": {"type": "content_block_stop", "index": 0}}
{"type": "stream_event", "event": {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {...}}}
{"type": "stream_event", "event": {"type": "message_stop"}}
```
- assistant 이벤트도 함께 옴 (stream_event는 추가)

## 2. 확인 결과

### 확인 1: --session-id + --resume ✅
- `--session-id <uuid>`로 세션 시작 → `--resume <uuid>`로 재개 성공
- 이전 맥락("42") 기억함
- resume 시 init의 session_id는 원본 UUID 유지
- hook의 session_id는 새 UUID (hook별 세션)

### 확인 2: hook control_request ⏳
- `-p` 모드에서는 hook이 `type: "system"` 이벤트로 자동 실행됨
- `--input-format stream-json` 쌍방향에서 initialize control_request 테스트 필요 → P1-1에서 확인

### 확인 3: --permission-prompt-tool stdio ⏳
- `-p` + `--permission-mode auto`에서는 권한 요청 없이 자동 허용
- `--permission-prompt-tool` 옵션은 쌍방향 모드에서 테스트 필요 → P1-1에서 확인

### 확인 4: interrupt ⏳
- `--input-format stream-json`에서만 가능 → P1-1에서 확인

### 확인 5: rate_limit_event ✅
- 매 턴마다 `rate_limit_event` 발행됨
- ARCH 예상과 형식이 다름:
  - `rate_limit_info.status` / `resetsAt` / `rateLimitType` 등 (windows 배열 아님)
  - → `RateLimitSnapshot` 스키마 수정 필요

### 확인 6: Windows 한글/경로 ✅
- `claude -p` + `--output-format stream-json`에서 한글 답변 정상 출력
- 경로에 공백이 포함된 임시 디렉토리에서 Read/Write 정상
- stdout-first: `-p` 모드에서는 stdin을 쓸 필요 없어 데드락 없음. 쌍방향에서 확인 필요

### 확인 7: --include-partial-messages ✅
- `stream_event` 타입으로 delta 이벤트가 옴
- `content_block_delta` → `delta.type: "text_delta"`, `delta.text: "..."` (토큰 단위)
- assistant 완성 이벤트도 함께 옴

## 3. ARCHITECTURE.md 수정 필요 사항

1. **AgentEvent init**: `type: "system", subtype: "init"` 형식. ARCH의 `{t: 'init'}` 변환 시 subtype 체크 필요
2. **RateLimitSnapshot**: `windows` 배열이 아닌 `rate_limit_info` 단일 객체. 스키마 변경
3. **assistant 이벤트**: content가 incremental로 같은 msg id에 쌓임. 마지막 발행만 최종
4. **thinking**: `type: "thinking"`에 `thinking` 필드(text 아님) + `signature` 필드
5. **hook events**: control_request가 아닌 `type: "system"` 형식으로 옴 (-p 모드 한정, 쌍방향은 미확인)
6. **usage 필드**: `cache_creation.ephemeral_1h_input_tokens` 등 세부 필드 추가됨


---

# v3 확인 (2026-11-26, Claude Code 2.1.332, Windows 11)

## 훅 입력 형식 (fixtures/hooks/*.json)

- 공통 필드: `session_id`, `transcript_path`, `cwd`, `hook_event_name`. 대부분 `prompt_id`, `permission_mode`, `effort`도 온다.
- `SessionStart`: `source` (startup 등). `SessionEnd`: `reason`.
- `UserPromptSubmit`: `prompt` 원문.
- `PreToolUse`/`PostToolUse`: `tool_name`, `tool_input`, `tool_use_id`. Post는 `tool_response`, `duration_ms` 추가.
- `Notification`: `message`, `notification_type`. **권한 대기 = `permission_prompt`("Claude needs your permission"), 입력 대기 = `idle_prompt`("Claude is waiting for your input", 마지막 응답 후 약 60초)**. 권한 프롬프트는 PreToolUse 약 6초 뒤에 온다.
- `Stop`: `stop_hook_active`, `last_assistant_message`. `SubagentStop`: `agent_id`, `agent_transcript_path`.
- 권한을 승인하면 별도 이벤트 없이 PostToolUse가 오고, 거부(Esc)하면 Stop이 온다 → 상태 머신은 PostToolUse를 "다시 작업중"으로 쓴다.
- 훅 stdout은 일부 이벤트(SessionStart, UserPromptSubmit)에서 대화 맥락에 들어가므로 보고 스크립트는 아무것도 출력하지 않는다.

## 설정·경로

- `.claude/settings.local.json`의 훅은 사용자 전역 훅과 **합쳐져서 함께 실행된다** (화면에 "running Stop hooks… 0/3").
- Windows에서 `node "C:/…/capture.mjs"` 명령이 공백·한글 경로(`proj 한글`)에서 정상 동작. env(`AIOFFICE_*`)도 훅까지 전달된다.
- transcript 위치: `<configDir>/projects/<cwd에서 [A-Za-z0-9] 외 문자를 모두 '-'로 바꾼 이름>/<sessionId>.jsonl`. 예: `…\hookprobe\proj 한글` → `…-hookprobe-proj---`.
- transcript 첫 줄들은 `last-prompt`, `mode`, `permission-mode` 같은 메타 줄이고, 사용자 프롬프트는 `type: "user"` + `message.content`(문자열 또는 text 배열).

## 발견한 문제

- **부모 세션 표식 env 상속**: 앱 서버를 Claude Code 터미널 안에서 띄우면 `CLAUDECODE`, `CLAUDE_CODE_CHILD_SESSION` 등이 앱이 띄운 claude로 상속되어 "Transcript saving is off"가 된다. `platform.childEnv()`에서 제거하도록 수정. 사용자 설정(`CLAUDE_CODE_GIT_BASH_PATH`, `CLAUDE_CONFIG_DIR`)은 유지.
- **빠른 입력은 붙여넣기로 인식**: 글자를 한꺼번에 보내고 바로 Enter를 보내면 Claude Code가 붙여넣기로 보고 Enter를 줄바꿈으로 처리한다. 자동화 테스트에서는 Enter 전에 약 1초 기다린다(사람 입력에는 영향 없음).
- `CLAUDE_BIN`이 공백 포함 경로(`C:\Program Files\…`)에서 깨지던 문제 → 따옴표 인식 파서로 수정.

## P2 확인 (2026-11-26)

- 실험: 사용자 전역이 `allow: ["Bash"]`이고 프로젝트 `settings.local.json`이 `deny: ["Bash(echo:*)"]`이면 `echo`가 차단된다(PreToolUse는 발동, PostToolUse 없음). 즉 deny가 범위와 상관없이 먼저 판정된다.
- 문서(code.claude.com/docs/en/settings, permissions, sub-agents, skills, memory, hooks) 확인 결과:
  - 우선순위: managed > CLI > local > project > user. `permissions.*` 목록은 파일 사이에서 합쳐진다. 판정은 deny → ask → allow, 먼저 걸린 것이 이긴다.
  - Bash 규칙: `Bash(npm run test *)`(공백 + `*` = 단어 경계), `Bash(ls*)`(공백 없으면 접두), `Bash(ls:*)`(끝의 `:*` = 접두). Read/Edit 규칙은 gitignore 문법: `//abs`, `~/home`, `/settings 파일 기준`, `./` 또는 맨 이름 = 현재 폴더 기준.
  - 에이전트 frontmatter: `name`, `description` 필수. `tools`는 쉼표 문자열 또는 목록(생략하면 전부 상속), `model`은 sonnet/opus/haiku/fable/전체 ID/`inherit`. 같은 이름이면 프로젝트 > 사용자.
  - 스킬 frontmatter: 모두 선택, `description` 권장. 같은 이름이면 사용자(개인) > 프로젝트.
  - 메모리: `~/.claude/CLAUDE.md`, `./CLAUDE.md` 또는 `./.claude/CLAUDE.md`, `./CLAUDE.local.md`(지원됨, gitignore 권장), 상위 폴더도 읽음, `@path` import.
  - settings(권한·훅)·에이전트·스킬은 파일 감시로 실행 중 세션에 반영된다. CLAUDE.md는 실행 중 반영이 문서에 없어 "새 세션부터"로 안내한다.
  - 훅 차단: exit 2 + stderr, 또는 exit 0 + JSON `hookSpecificOutput.permissionDecision`(PreToolUse). Stop은 `decision: "block"` + `reason`.
- 편집기는 CodeMirror 대신 줄 번호·경고 표시가 있는 텍스트 영역으로 구현했다(의존성 없이 충분).
- 화면 버그 2건 수정: 하네스 탭으로 갔다 오면 숨겨진 터미널이 0 크기로 맞춰져 한 줄로 줄어들던 문제, 비활성 탭 더블클릭 시 터미널이 포커스를 가져가 이름 입력이 닫히던 문제.

## P3 확인 (2026-11-26)

- 라이브러리 훅(PreToolUse, `exit 2` + stderr)이 `git push origin main`을 막았고, Claude는 이유("git push는 사람이 직접 합니다")를 받아 사용자에게 직접 하라고 안내했다.
- 테스트 게이트(Stop, `{"decision":"block","reason":...}`): 첫 Stop에서 막히고 Claude가 실패 내용을 받아 계속 진행, 두 번째 Stop은 `stop_hook_active: true`로 와서 통과시켰다.
- 발견: 훅 명령에 설정 명령을 그대로 이어 붙이면 셸이 따옴표와 `;`를 해석해 명령이 깨진다 → 설정 명령은 `b64:<base64>` 한 토큰으로 넘긴다.
- 라이브러리 훅은 기기마다 다른 절대 경로(`%APPDATA%/ai-office/hooks/*.mjs`)를 쓰므로 팀 모드여도 커밋되지 않는 `settings.local.json`에만 쓴다.

## P4 확인 (2026-11-26, 실제 transcript 6개 분석)

- 줄 타입: user, assistant, system(compact_boundary, turn_duration, stop_hook_summary, api_error, away_summary, local_command), progress, attachment, file-history-*, api-request*, last-prompt, mode, permission-mode, session-owner, ai-title, agent-name 등.
- assistant는 content 조각 하나당 한 줄이고 같은 `message.id`가 여러 줄에 반복된다 → 토큰은 id별 마지막 usage만 합산.
- 도구 결과는 user 줄의 `tool_result {tool_use_id, content, is_error}`. 거부된 도구는 그 줄에 `toolDenialKind`가 붙는다: `permission-rule`(규칙), `interrupted`(사용자가 Esc).
- 압축은 `system:compact_boundary`, 압축 요약은 `isCompactSummary: true`인 user 줄(프롬프트로 세지 않음).
- 서브에이전트는 메인 파일의 `Agent`(또는 `Task`) tool_use(`input.subagent_type`), 실행 기록은 `<세션>/subagents/agent-*.jsonl`. `agent-acompact-*`는 압축 작업이라 서브에이전트에서 뺀다.
- 스킬 사용은 `Skill` tool_use의 `input.skill`.

## node-pty 크래시 (2026-11-26, 전체 재검증 중 발견)

- 증상: E2E 도중 서버가 로그 없이 사라짐. 종료 코드 `3221225477`(0xC0000005, ACCESS_VIOLATION) = node-pty 네이티브 크래시.
- 재현: node-pty 1.1.0에서 pty 16개를 만들고 Ctrl-C로 함께 끝내는 라운드를 반복하면 0~3라운드 안에 Segmentation fault(`useConptyDll`, 종료 시점 분산으로도 안 고쳐짐). 프로젝트 여러 개를 한꺼번에 지울 때 실제로 일어난다.
- 조치: `node-pty@1.2.0-beta.18`로 고정. 같은 재현 36라운드(종료 576회)와 서버 스트레스 6라운드에서 크래시 없음. 강제 종료(`pty.kill()` → `taskkill /T`) 정상, 1.1.0의 "AttachConsole failed" 잡음도 사라짐.
- 정식 1.2.0이 나오면 올리고 같은 재현으로 다시 확인한다. 서버는 비정상 종료 시 stderr에 `process exit code=…`를 남긴다.

## 훅 실행 실패 기록 형식 (2026-11-26, Claude Code 2.1.332 실제 transcript)

- 일반 훅이 0/2가 아닌 코드로 죽으면 `{"type":"attachment","attachment":{"type":"hook_non_blocking_error","hookEvent","hookName","command","stderr","stdout","exitCode","durationMs"}}` 줄이 남는다. stderr는 `Failed with non-blocking status code: `로 시작한다.
- Stop 훅은 `system:stop_hook_summary`에 `hookInfos[{command}]`, `hookErrors[]`, `failedHookErrorIndexes[]`(hookInfos 인덱스)로 남는다.
- 실제 사례: 전역 settings.json에 등록된 `claude-dog-widget/src/hook.js`가 지워져 8개 이벤트 모두 `Cannot find module`로 실패(최근 CRM 세션 1개에 32회).
