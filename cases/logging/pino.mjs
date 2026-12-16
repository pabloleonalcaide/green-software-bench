// pino writing to a file, with a synchronous or an asynchronous destination.
import { once } from 'node:events';
import pino from 'pino';
import { forEachEvent } from './events.mjs';

const [count, file, mode] = process.argv.slice(2);
const sync = mode === 'sync';

const destination = pino.destination({ dest: file, sync, minLength: sync ? 0 : 4096 });
if (!sync) await once(destination, 'ready');
const logger = pino(destination);

await forEachEvent(Number(count), (event) => {
  logger.info(event, 'request handled');
});

// Make sure everything buffered reaches the file before the process ends.
destination.end();
await once(destination, 'close');
