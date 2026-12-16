// Stream the file and process it line by line with readline.
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

const lines = createInterface({ input: createReadStream(process.argv[2]), crlfDelay: Infinity });

let rows = 0;
let total = 0;
let header = true;
for await (const line of lines) {
  if (header) {
    header = false;
    continue;
  }
  if (!line) continue;
  total += Number(line.split(',')[2]);
  rows++;
}

console.log(JSON.stringify({ rows, total: Math.round(total * 100) / 100 }));
