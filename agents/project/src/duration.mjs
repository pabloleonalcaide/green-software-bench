const UNIT_MS = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
};

// Parses durations such as "1h30m", "45s" or "2d 4h" into milliseconds.
export function parseDuration(input) {
  const re = /(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)/g;
  let total = 0;
  let matched = false;
  for (const [, value, unit] of input.matchAll(re)) {
    total += Number(value) * UNIT_MS[unit];
    matched = true;
  }
  if (!matched) throw new Error(`Invalid duration: ${input}`);
  return total;
}
