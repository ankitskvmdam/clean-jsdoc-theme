import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

// Real JSDoc 4 runs in localization extract mode (#352): the option checks
// (footer, favicon, meta, custom files) run before extract mode returns, so
// `strict` fails an extract run exactly as it fails a normal build.

const pkgRoot = fileURLToPath(new URL('../../', import.meta.url));
const JSDOC = createRequire(import.meta.url).resolve('jsdoc/jsdoc.js');
const TEMPLATE_ROOT = pkgRoot.split('\\').join('/').replace(/\/$/, '');

/** Per-test budget for a JSDoc spawn: generous, as CI runs loaded tests many times slower. */
const SPAWN_TEST_TIMEOUT = 300_000;

const MIN = { 'src/a.js': '/** A thing. */\nexport const a = 1;\n' };

const dirs: string[] = [];

afterAll(async () => {
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true, maxRetries: 3 })));
});

interface Run {
  status: number | null;
  output: string;
  has: (rel: string) => boolean;
  read: (rel: string) => string;
}

/** Write `files` into a fresh project, run `jsdoc -c jsdoc.json` in it. */
async function runJsdoc(
  files: Record<string, string>,
  opts: Record<string, unknown>,
  extract?: string
): Promise<Run> {
  const dir = await mkdtemp(join(tmpdir(), 'cjt-extract-strict-'));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, ...rel.split('/'));
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
  await writeFile(
    join(dir, 'jsdoc.json'),
    JSON.stringify({
      plugins: ['plugins/markdown'],
      source: { include: ['src'] },
      opts: { destination: 'out', recurse: true, template: TEMPLATE_ROOT, ...opts },
    }),
    'utf8'
  );
  const r = spawnSync(process.execPath, [JSDOC, '-c', 'jsdoc.json'], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      NO_COLOR: '1',
      CLEAN_JSDOC_THEME_BUILD: '',
      CLEAN_JSDOC_THEME_EXTRACT: extract ?? '',
    },
    // spawnSync blocks the worker, so vitest's own timeout can't fire: bound it here.
    timeout: 90_000,
    killSignal: 'SIGKILL',
  });
  if (r.error) {
    throw new Error(`JSDoc did not finish: ${r.error.message}\n${r.stdout}\n${r.stderr}`);
  }
  const outPath = (rel: string): string => join(dir, ...rel.split('/'));
  return {
    status: r.status,
    output: `${r.stdout}\n${r.stderr}`,
    has: (rel) => existsSync(outPath(rel)),
    read: (rel) => readFileSync(outPath(rel), 'utf8'),
  };
}

const BAD = {
  footer: { file: './missing-footer.html' },
  favicon: './missing-favicon.png',
};
const FOOTER_WARNING = "could not read footer file ('./missing-footer.html')";
const FAVICON_WARNING = "could not read favicon ('./missing-favicon.png')";

describe('JSDoc CLI end to end: option checks in extract mode (#352)', () => {
  it(
    'fails a strict extract run on a bad footer/favicon and writes nothing',
    async () => {
      const run = await runJsdoc(MIN, { strict: true, ...BAD }, 'extract.json');
      expect(run.status, run.output).toBe(1);
      expect(run.output).toContain(FOOTER_WARNING);
      expect(run.output).toContain(FAVICON_WARNING);
      expect(run.output).toContain('option problem(s) in strict mode');
      expect(run.has('extract.json')).toBe(false);
      expect(run.has('out')).toBe(false);
    },
    SPAWN_TEST_TIMEOUT
  );

  it(
    'warns on a bad footer/favicon without strict and still writes only the manifest',
    async () => {
      const run = await runJsdoc(MIN, BAD, 'extract.json');
      expect(run.status, run.output).toBe(0);
      expect(run.output).toContain(FOOTER_WARNING);
      expect(run.output).toContain(FAVICON_WARNING);
      expect(run.has('extract.json')).toBe(true);
      expect(run.has('out')).toBe(false);
    },
    SPAWN_TEST_TIMEOUT
  );
});
