// console.log writing the same JSON shape pino writes, to separate the cost of
// the output format from the cost of the logging library.
import os from 'node:os';
import { forEachEvent } from './events.mjs';

const pid = process.pid;
const hostname = os.hostname();

await forEachEvent(Number(process.argv[2]), (event) => {
  console.log(JSON.stringify({ level: 30, time: Date.now(), pid, hostname, ...event, msg: 'request handled' }));
});
