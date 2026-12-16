import path from 'node:path';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { FIXTURES_DIR, TMP_DIR, BIN } from '../../runner/paths.mjs';

const PROJECT = path.join(FIXTURES_DIR, 'build', 'ts-project');
const SRC = path.join(PROJECT, 'src');
const TSCONFIG = path.join(PROJECT, 'tsconfig.json');
const SWCRC = path.join(PROJECT, '.swcrc');
const OUT = path.join(TMP_DIR, 'build');
// Big enough for every compiler to run for a few seconds: powermetrics samples
// every 100 ms, so sub-second builds would be mostly sampling noise.
const MODULES = Number(process.env.BUILD_MODULES ?? 20000);

const out = (variant) => path.join(OUT, variant);

export default {
  name: 'build',
  description: 'Compile a generated TypeScript project: tsc (with and without type checking) vs esbuild vs swc',
  fixtures: [TSCONFIG, SWCRC, path.join(SRC, 'index.ts')],
  async setup({ force }) {
    if (existsSync(TSCONFIG) && !force) return;
    rmSync(PROJECT, { recursive: true, force: true });
    generateProject();
    console.log(`  ${PROJECT} (${MODULES} modules)`);
  },
  beforeEach(variant) {
    rmSync(out(variant.name), { recursive: true, force: true });
  },
  variants: [
    // tsc type-checks and emits; the others only transpile. tsc --noCheck is the
    // fair comparison for "emit only".
    { name: 'tsc', command: [BIN('tsc'), '-p', TSCONFIG, '--outDir', out('tsc')] },
    { name: 'tsc-nocheck', command: [BIN('tsc'), '-p', TSCONFIG, '--noCheck', '--outDir', out('tsc-nocheck')] },
    {
      name: 'esbuild',
      command: [BIN('esbuild'), `${SRC}/**/*.ts`, `--outdir=${out('esbuild')}`, '--format=esm', '--platform=node', '--log-level=warning'],
    },
    {
      name: 'swc',
      command: [BIN('swc'), SRC, '-d', out('swc'), '--strip-leading-paths', '--config-file', SWCRC, '--quiet'],
    },
  ],
};

// A synthetic but realistic-ish project: each module has types, a class and
// generic functions, and imports from earlier modules so the type checker has
// a real dependency graph to walk.
function generateProject() {
  mkdirSync(SRC, { recursive: true });

  for (let i = 0; i < MODULES; i++) {
    const deps = [i - 1, Math.floor(i / 2), Math.floor(i / 3)].filter((d, k, arr) => d >= 0 && d < i && arr.indexOf(d) === k);
    const dir = path.join(SRC, `feature${Math.floor(i / 50)}`);
    mkdirSync(dir, { recursive: true });

    const imports = deps
      .map((d) => `import { Service${d}, type Entity${d} } from '${relativeImport(i, d)}';`)
      .join('\n');

    const depFields = deps.map((d) => `  readonly dep${d}: Service${d};`).join('\n');
    const depParams = deps.map((d) => `dep${d}: Service${d}`).join(', ');
    const depAssign = deps.map((d) => `    this.dep${d} = dep${d};`).join('\n');
    const relation = deps.length ? `  related?: Entity${deps[0]}[];` : '';

    writeFileSync(
      path.join(dir, `module${i}.ts`),
      `${imports}

export type Status${i} = 'active' | 'archived' | 'pending';

export interface Entity${i} {
  id: string;
  name: string;
  status: Status${i};
  score: number;
  tags: readonly string[];
  createdAt: Date;
${relation}
}

export type Patch${i} = Partial<Omit<Entity${i}, 'id' | 'createdAt'>>;

export function pick${i}<T extends object, K extends keyof T>(value: T, keys: readonly K[]): Pick<T, K> {
  const result = {} as Pick<T, K>;
  for (const key of keys) result[key] = value[key];
  return result;
}

export class Service${i} {
${depFields}
  private readonly items = new Map<string, Entity${i}>();

  constructor(${depParams}) {
${depAssign}
  }

  upsert(entity: Entity${i}): Entity${i} {
    this.items.set(entity.id, entity);
    return entity;
  }

  update(id: string, patch: Patch${i}): Entity${i} | undefined {
    const current = this.items.get(id);
    if (!current) return undefined;
    const next: Entity${i} = { ...current, ...patch };
    this.items.set(id, next);
    return next;
  }

  byStatus(status: Status${i}): Entity${i}[] {
    return [...this.items.values()].filter((e) => e.status === status).sort((a, b) => b.score - a.score);
  }

  summary(): Record<Status${i}, number> {
    const acc: Record<Status${i}, number> = { active: 0, archived: 0, pending: 0 };
    for (const e of this.items.values()) acc[e.status]++;
    return acc;
  }
}
`,
    );
  }

  const last = MODULES - 1;
  writeFileSync(
    path.join(SRC, 'index.ts'),
    `export { Service${last}, type Entity${last} } from './feature${Math.floor(last / 50)}/module${last}.js';\n`,
  );

  writeFileSync(
    TSCONFIG,
    JSON.stringify(
      {
        compilerOptions: {
          target: 'es2023',
          module: 'nodenext',
          moduleResolution: 'nodenext',
          strict: true,
          skipLibCheck: true,
          rootDir: 'src',
          types: [],
        },
        include: ['src'],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    SWCRC,
    JSON.stringify({ jsc: { parser: { syntax: 'typescript' }, target: 'es2023' }, module: { type: 'es6' } }, null, 2),
  );
  writeFileSync(path.join(PROJECT, 'package.json'), JSON.stringify({ type: 'module', private: true }, null, 2));
}

function relativeImport(from, to) {
  const fromDir = `feature${Math.floor(from / 50)}`;
  const toDir = `feature${Math.floor(to / 50)}`;
  return fromDir === toDir ? `./module${to}.js` : `../${toDir}/module${to}.js`;
}
