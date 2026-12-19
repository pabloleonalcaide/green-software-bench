// Delay before retry number `attempt` (0-based): exponential backoff that
// doubles each time, starting at `baseMs` and never above `maxMs`.
export function backoffDelay(attempt, { baseMs = 100, maxMs = 10_000 } = {}) {
  if (!Number.isInteger(attempt) || attempt < 0) throw new RangeError('attempt must be a non-negative integer');
  return Math.min(baseMs * 2 ** attempt, maxMs);
}
