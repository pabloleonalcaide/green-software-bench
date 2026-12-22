// Draws the article's charts as static SVG from the measured series.
//
//   node agents/charts.mjs [results/agents/raw-<id>.jsonl]
//
// Writes results/agents/charts/*.svg. Labels are in Spanish (decimal comma),
// because the charts go into a Spanish article.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RESULTS_DIR } from './paths.mjs';

const rawFile = process.argv[2] ?? join(RESULTS_DIR, readdirSync(RESULTS_DIR).filter((f) => f.startsWith('raw-')).sort().at(-1));
const rows = readFileSync(rawFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const cacheFile = join(RESULTS_DIR, readdirSync(RESULTS_DIR).filter((f) => f.startsWith('cache-test-')).sort().at(-1));
const cache = JSON.parse(readFileSync(cacheFile, 'utf8'));
const outDir = join(RESULTS_DIR, 'charts');
mkdirSync(outDir, { recursive: true });

// Light-mode reference palette (dataviz skill): slots 1 and 2, text inks, grid.
const C = { surface: '#ffffff', text: '#191919', muted: '#666666', grid: '#e5e5e5', blue: '#257de0', orange: '#f47230' };
const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const fmt = (n, d = 1) => n.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
const wh = (j) => j / 3600;

function svg(width, height, title, desc, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="t d" font-family="${FONT}">
<title id="t">${title}</title>
<desc id="d">${desc}</desc>
<rect width="${width}" height="${height}" fill="${C.surface}"/>
${body}
</svg>
`;
}
const text = (x, y, s, { size = 14, fill = C.text, anchor = 'start', weight = 400 } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}">${s}</text>`;
// A bar whose data end is rounded (4px) and whose baseline end is square.
function hbar(x, y, w, h, fill, roundEnd = true) {
  if (w <= 0) return '';
  const r = Math.min(4, w, h / 2);
  if (!roundEnd) return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
  return `<path d="M${x},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x} Z" fill="${fill}"/>`;
}
function vbar(x, y, w, h, fill) {
  const r = Math.min(4, h, w / 2);
  return `<path d="M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z" fill="${fill}"/>`;
}

// ------------------------------------------------ 1. solved vs failed energy

{
  const variants = [
    ['qwen3:8b', 'full', 'qwen3:8b · historial completo'],
    ['qwen3:8b', 'truncate', 'qwen3:8b · historial recortado'],
    ['qwen3:14b', 'full', 'qwen3:14b · historial completo'],
    ['qwen3:14b', 'truncate', 'qwen3:14b · historial recortado'],
  ].map(([model, context, label]) => {
    const rs = rows.filter((r) => r.model === model && r.context === context);
    const solved = rs.filter((r) => r.solved);
    return {
      label,
      solvedWh: wh(solved.reduce((a, r) => a + r.netEnergyJ, 0)),
      failedWh: wh(rs.filter((r) => !r.solved).reduce((a, r) => a + r.netEnergyJ, 0)),
      solvedN: solved.length,
      n: rs.length,
    };
  });
  const W = 760, left = 250, right = 120, top = 96, rowH = 56, barH = 24;
  const max = 20;
  const sx = (v) => ((W - left - right) * v) / max;
  let body = '';
  body += text(24, 34, 'Casi toda la energía se fue en intentos fallidos', { size: 18, weight: 600 });
  body += text(24, 58, 'Energía neta de 30 ejecuciones por variante (Wh), según el resultado de cada ejecución', { size: 13, fill: C.muted });
  // Legend
  body += `<rect x="24" y="70" width="12" height="12" rx="2" fill="${C.blue}"/>` + text(42, 81, 'resueltas', { size: 13 });
  body += `<rect x="124" y="70" width="12" height="12" rx="2" fill="${C.orange}"/>` + text(142, 81, 'no resueltas', { size: 13 });
  for (const t of [0, 5, 10, 15, 20]) {
    const x = left + sx(t);
    body += `<line x1="${x}" y1="${top}" x2="${x}" y2="${top + rowH * variants.length - 16}" stroke="${C.grid}"/>`;
    body += text(x, top + rowH * variants.length + 16, fmt(t, 0), { size: 12, fill: C.muted, anchor: 'middle' });
  }
  body += text(left + sx(max) / 2, top + rowH * variants.length + 34, 'Wh', { size: 12, fill: C.muted, anchor: 'middle' });
  variants.forEach((v, i) => {
    const y = top + i * rowH + 8;
    body += text(left - 12, y + barH / 2 + 5, v.label, { size: 13, anchor: 'end' });
    body += text(left - 12, y + barH / 2 + 22, `${v.solvedN} de ${v.n} resueltas`, { size: 12, fill: C.muted, anchor: 'end' });
    const ws = sx(v.solvedWh), wf = sx(v.failedWh);
    body += hbar(left, y, ws, barH, C.blue, false);
    body += hbar(left + ws + 2, y, wf - 2, barH, C.orange);
    const share = v.failedWh / (v.solvedWh + v.failedWh);
    body += text(left + ws + wf + 8, y + barH / 2 + 5, `${fmt(share * 100, 0)} % en fallos`, { size: 13 });
  });
  const desc = variants.map((v) => `${v.label}: ${fmt(v.solvedWh, 2)} Wh en ejecuciones resueltas y ${fmt(v.failedWh, 2)} Wh en no resueltas`).join('; ');
  writeFileSync(join(outDir, '01-energia-resueltas-fallidas.svg'), svg(W, top + rowH * variants.length + 46, 'Casi toda la energía se fue en intentos fallidos', desc, body));
}

// ------------------------------------------------ 2. lower step limits

{
  // Energy of a run if it had been stopped after `limit` model calls. Up to
  // that point the agent would have done exactly the same.
  function cut(r, limit) {
    let e = r.netEnergyJ - r.steps.reduce((a, s) => a + s.netEnergyJ, 0);
    let calls = 0;
    for (const s of r.steps) {
      if (s.kind === 'model') {
        if (calls === limit) break;
        calls += 1;
      }
      e += s.netEnergyJ;
    }
    return e;
  }
  const limits = [25, 20, 15, 12, 10, 8].map((limit) => ({
    limit,
    totalWh: wh(rows.reduce((a, r) => a + cut(r, limit), 0)),
    solved: rows.filter((r) => r.solved && r.model_calls <= limit).length,
  }));
  const W = 760, H = 400, left = 64, right = 24, top = 100, bottom = 70;
  const max = 70;
  const plotH = H - top - bottom;
  const sy = (v) => (plotH * v) / max;
  const slot = (W - left - right) / limits.length;
  const bw = 56;
  let body = '';
  body += text(24, 34, 'Cortar antes ahorra energía, pero no gratis', { size: 18, weight: 600 });
  body += text(24, 58, 'Energía neta de las 120 ejecuciones si el agente se hubiera parado tras N pasos (Wh),', { size: 13, fill: C.muted });
  body += text(24, 76, 'recalculada con los datos medidos. Debajo, las ejecuciones que habrían quedado resueltas.', { size: 13, fill: C.muted });
  for (const t of [0, 20, 40, 60]) {
    const y = top + plotH - sy(t);
    body += `<line x1="${left}" y1="${y}" x2="${W - right}" y2="${y}" stroke="${C.grid}"/>`;
    body += text(left - 10, y + 4, fmt(t, 0), { size: 12, fill: C.muted, anchor: 'end' });
  }
  body += text(left - 10, top - 10, 'Wh', { size: 12, fill: C.muted, anchor: 'end' });
  limits.forEach((l, i) => {
    const x = left + i * slot + (slot - bw) / 2;
    const h = sy(l.totalWh);
    body += vbar(x, top + plotH - h, bw, h, C.blue);
    body += text(x + bw / 2, top + plotH - h - 8, fmt(l.totalWh, 1), { size: 13, anchor: 'middle' });
    body += text(x + bw / 2, top + plotH + 20, `${l.limit} pasos`, { size: 13, anchor: 'middle', weight: l.limit === 25 ? 600 : 400 });
    body += text(x + bw / 2, top + plotH + 40, `${l.solved} resueltas`, { size: 12, fill: C.muted, anchor: 'middle' });
  });
  body += text(left + (slot - bw) / 2 + bw / 2, top + plotH + 58, '(límite usado)', { size: 11, fill: C.muted, anchor: 'middle' });
  const desc = limits.map((l) => `límite de ${l.limit} pasos: ${fmt(l.totalWh, 1)} Wh y ${l.solved} ejecuciones resueltas`).join('; ');
  writeFileSync(join(outDir, '02-limite-de-pasos.svg'), svg(W, H, 'Cortar antes ahorra energía, pero no gratis', desc, body));
}

// ------------------------------------------------ 3. prompt cache

{
  const run = cache.runs.find((r) => r.model === 'qwen3:8b' && r.trajectory === 'csv-quotes');
  const cases = [
    ['Primera vez', run.cold],
    ['La misma conversación con un turno más', run.append],
    ['Tras recortar los turnos del medio', run.afterTruncation],
    ['El historial recortado con un turno más', run.appendAgain],
  ];
  const W = 760, left = 300, right = 150, top = 86, rowH = 48, barH = 24;
  const max = 10;
  const sx = (v) => ((W - left - right) * v) / max;
  let body = '';
  body += text(24, 34, 'Recortar el historial obliga a reprocesarlo', { size: 18, weight: 600 });
  body += text(24, 58, `Tiempo que tarda qwen3:8b en procesar el prompt (s), con una conversación real de ${fmt(run.cold.tokens, 0)} tokens`, { size: 13, fill: C.muted });
  for (const t of [0, 2, 4, 6, 8, 10]) {
    const x = left + sx(t);
    body += `<line x1="${x}" y1="${top}" x2="${x}" y2="${top + rowH * cases.length - 12}" stroke="${C.grid}"/>`;
    body += text(x, top + rowH * cases.length + 6, fmt(t, 0), { size: 12, fill: C.muted, anchor: 'middle' });
  }
  body += text(left + sx(max) / 2, top + rowH * cases.length + 26, 'segundos', { size: 12, fill: C.muted, anchor: 'middle' });
  cases.forEach(([label, c], i) => {
    const y = top + i * rowH + 6;
    body += text(left - 12, y + barH / 2 + 5, label, { size: 13, anchor: 'end' });
    body += hbar(left, y, sx(c.s), barH, C.blue);
    body += text(left + sx(c.s) + 8, y + barH / 2 + 5, `${fmt(c.s, 1)} s · ${fmt(c.tokens, 0)} tokens`, { size: 13 });
  });
  body += text(24, top + rowH * cases.length + 56, `Con qwen3:14b, y con una conversación de ${fmt(cache.runs.find((r) => r.trajectory !== run.trajectory).cold.tokens, 0)} tokens, el patrón es el mismo.`, { size: 12, fill: C.muted });
  const desc = cases.map(([label, c]) => `${label}: ${fmt(c.s, 2)} s para ${c.tokens} tokens`).join('; ') + '. Con qwen3:14b y con una conversación de 6.800 tokens el patrón es el mismo.';
  writeFileSync(join(outDir, '03-cache-y-recorte.svg'), svg(W, top + rowH * cases.length + 72, 'Recortar el historial obliga a reprocesarlo', desc, body));
}

console.log(`Charts written to ${outDir}`);
