import { setImmediate as yieldToEventLoop } from 'node:timers/promises';

// The same pseudo-random log events for every variant, handled in batches with
// a pause to the event loop between them, like a server handling requests.
// Without those pauses an asynchronous logger never gets to write.
const BATCH = 1000;

export async function forEachEvent(count, handle) {
  const actions = ['login', 'checkout', 'search', 'view', 'logout'];
  for (let i = 0; i < count; i++) {
    handle({
      requestId: i,
      userId: `u${(i * 7919) % 100_000}`,
      action: actions[i % actions.length],
      durationMs: (i * 31) % 500,
    });
    if ((i + 1) % BATCH === 0) await yieldToEventLoop();
  }
}
