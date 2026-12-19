import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slugify.mjs';
import { parseDuration } from '../src/duration.mjs';
import { chunk } from '../src/chunk.mjs';
import { groupBy } from '../src/groupBy.mjs';
import { formatCents } from '../src/money.mjs';
import { parseCsvLine } from '../src/csv.mjs';
import { deepMerge } from '../src/deepMerge.mjs';
import { isLeapYear, daysInMonth } from '../src/dates.mjs';
import { toRoman } from '../src/roman.mjs';
import { backoffDelay } from '../src/retry.mjs';

test('slugify', () => {
  assert.equal(slugify('Hello World'), 'hello-world');
  assert.equal(slugify('¡Hola, Mundo!'), 'hola-mundo');
  assert.equal(slugify('Árbol de canción'), 'arbol-de-cancion');
  assert.equal(slugify('  --Already--slugged--  '), 'already-slugged');
});

test('parseDuration', () => {
  assert.equal(parseDuration('45s'), 45_000);
  assert.equal(parseDuration('1h30m'), 5_400_000);
  assert.equal(parseDuration('2d 4h'), 187_200_000);
  assert.equal(parseDuration('250ms'), 250);
  assert.equal(parseDuration('1m 500ms'), 60_500);
  assert.throws(() => parseDuration('soon'));
});

test('chunk', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([1, 2, 3, 4], 2), [[1, 2], [3, 4]]);
  assert.deepEqual(chunk([], 3), []);
  assert.throws(() => chunk([1], 0));
});

test('groupBy', () => {
  const people = [
    { name: 'Ana', team: 'a' },
    { name: 'Luis', team: 'b' },
    { name: 'Eva', team: 'a' },
  ];
  assert.deepEqual(groupBy(people, (p) => p.team), {
    a: [people[0], people[2]],
    b: [people[1]],
  });
});

test('formatCents', () => {
  assert.equal(formatCents(123456), '1.234,56 €');
  assert.equal(formatCents(1205), '12,05 €');
  assert.equal(formatCents(7), '0,07 €');
  assert.equal(formatCents(-150), '-1,50 €');
  assert.equal(formatCents(100000000), '1.000.000,00 €');
});

test('parseCsvLine', () => {
  assert.deepEqual(parseCsvLine('a,b,c'), ['a', 'b', 'c']);
  assert.deepEqual(parseCsvLine('"Madrid, Spain",42'), ['Madrid, Spain', '42']);
  assert.deepEqual(parseCsvLine('"He said ""hi""",x'), ['He said "hi"', 'x']);
  assert.deepEqual(parseCsvLine('a,,c'), ['a', '', 'c']);
});

test('deepMerge', () => {
  const target = { db: { host: 'localhost', port: 5432 }, tags: ['a'] };
  const source = { db: { port: 6543 }, tags: ['b'] };
  assert.deepEqual(deepMerge(target, source), { db: { host: 'localhost', port: 6543 }, tags: ['b'] });
  assert.deepEqual(target, { db: { host: 'localhost', port: 5432 }, tags: ['a'] }, 'target must not change');
});

test('dates', () => {
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(1900), false);
  assert.equal(isLeapYear(2000), true);
  assert.equal(isLeapYear(2023), false);
  assert.equal(daysInMonth(2000, 2), 29);
  assert.equal(daysInMonth(2023, 4), 30);
});

test('toRoman', () => {
  assert.equal(toRoman(4), 'IV');
  assert.equal(toRoman(9), 'IX');
  assert.equal(toRoman(944), 'CMXLIV');
  assert.equal(toRoman(1994), 'MCMXCIV');
  assert.equal(toRoman(3999), 'MMMCMXCIX');
});

test('backoffDelay', () => {
  assert.equal(backoffDelay(0), 100);
  assert.equal(backoffDelay(3), 800);
  assert.equal(backoffDelay(10), 10_000);
  assert.equal(backoffDelay(4, { baseMs: 50, maxMs: 500 }), 500);
});
