#!/bin/bash
# P1-0 PoC runner — each scenario saves output to fixtures/
set -euo pipefail
cd "$(dirname "$0")/../.."

FIXTURES=fixtures
mkdir -p "$FIXTURES"

echo "=== PoC 1: simple (no tools) ==="
echo "(already recorded)"

echo ""
echo "=== PoC 2: tools scenario ==="
# Use a temp dir so claude has something to work with
TMPDIR=$(mktemp -d)
echo "hello from test" > "$TMPDIR/test.txt"
claude -p "Read the file $TMPDIR/test.txt and tell me what it says. Then create a file $TMPDIR/output.txt with the content 'done'." \
  --output-format stream-json --verbose --max-turns 5 \
  2>/dev/null | tee "$FIXTURES/tools.jsonl"
rm -rf "$TMPDIR"

echo ""
echo "=== PoC 3: error scenario ==="
claude -p "Run the bash command 'nonexistent_command_xyz_12345' and report what happens." \
  --output-format stream-json --verbose --max-turns 3 \
  2>/dev/null | tee "$FIXTURES/error.jsonl"

echo ""
echo "=== PoC 4: resume scenario ==="
SESSION_ID=$(python3 -c "import uuid; print(uuid.uuid4())" 2>/dev/null || node -e "const c=require('crypto');console.log(c.randomUUID())")
echo "Session ID: $SESSION_ID"

# Turn 1
claude -p "Remember the number 42. Reply with just 'Got it.'" \
  --output-format stream-json --verbose --max-turns 1 \
  --session-id "$SESSION_ID" \
  2>/dev/null | tee "$FIXTURES/resume-turn1.jsonl"

echo ""
# Turn 2: resume
claude -p "What number did I ask you to remember?" \
  --output-format stream-json --verbose --max-turns 1 \
  --resume "$SESSION_ID" \
  2>/dev/null | tee "$FIXTURES/resume-turn2.jsonl"

echo ""
echo "=== PoC 5: partial messages ==="
claude -p "Write a short 3-line poem about code." \
  --output-format stream-json --verbose --max-turns 1 \
  --include-partial-messages \
  2>/dev/null | tee "$FIXTURES/partial.jsonl"

echo ""
echo "=== All PoC scenarios done ==="
