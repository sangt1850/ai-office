# P1-0 PoC 결과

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
