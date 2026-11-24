/** Tracks per-task tool usage and error patterns to detect runaway agents. */
export class CircuitBreaker {
  private toolHistory = new Map<string, Array<{ tool: string; input: string }>>();
  private errorCounts = new Map<string, number>();

  /**
   * Track a tool use. Returns injection text if the circuit is tripped, null otherwise.
   * Trip condition: same tool+input combination seen 5 times in a row.
   */
  trackToolUse(taskId: string, tool: string, input: unknown): string | null {
    const key = JSON.stringify({ tool, input });
    const history = this.toolHistory.get(taskId) ?? [];

    history.push({ tool, input: key });

    // Keep only last 10 entries to avoid unbounded growth
    if (history.length > 10) history.shift();
    this.toolHistory.set(taskId, history);

    // Check last 5 for identical tool+input
    if (history.length >= 5) {
      const last5 = history.slice(-5);
      const allSame = last5.every(h => h.input === key);
      if (allSame) {
        return '같은 도구를 반복하고 있습니다. 다른 접근을 시도하세요.';
      }
    }

    return null;
  }

  /**
   * Track a tool result. Returns injection text if consecutive error threshold is hit.
   * Trip condition: 3 consecutive errors.
   * On success, resets the error count.
   */
  trackToolResult(taskId: string, isError: boolean): string | null {
    if (isError) {
      const count = (this.errorCounts.get(taskId) ?? 0) + 1;
      this.errorCounts.set(taskId, count);
      if (count >= 3) {
        return '연속 오류가 발생했습니다. 일시정지합니다.';
      }
    } else {
      this.errorCounts.set(taskId, 0);
    }
    return null;
  }

  /** Returns true if the token usage is over the configured limit. */
  checkTokenLimit(taskId: string, tokens: number, maxTokens: number): boolean {
    return tokens >= maxTokens;
  }

  /** Clear all state for a task (call on completion/cancellation). */
  clear(taskId: string): void {
    this.toolHistory.delete(taskId);
    this.errorCounts.delete(taskId);
  }
}

export const circuitBreaker = new CircuitBreaker();
