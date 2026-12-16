// Baseline: how console.log is usually written, passing an object that Node
// formats with util.inspect.
import { forEachEvent } from './events.mjs';

await forEachEvent(Number(process.argv[2]), (event) => {
  console.log('request handled', event);
});
