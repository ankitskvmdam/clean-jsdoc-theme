import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import {
  ISLAND_CACHE_MAX_ENTRIES,
  collectCacheInputs,
  readIslandCache,
  writeIslandCache,
} from '../islands-cache';

// A working dir that does not exist on disk: node_modules classification is
// purely path-based, so no fixture files are needed.
const WD = resolve('/nonexistent-cjt-wd/project');

describe('collectCacheInputs()', () => {
  it('skips virtual / non-file namespaces', () => {
    expect(
      collectCacheInputs(
        ['island-virtual:sidebar', '(disabled):fs', 'island-virtual:toc', '<runtime>'],
        WD
      )
    ).toEqual([]);
  });

  it('keeps a relative path whose segment contains a colon', () => {
    expect(collectCacheInputs(['node_modules/we:ird/index.js'], WD)).toEqual([
      resolve(WD, 'node_modules/we:ird/package.json'),
    ]);
  });

  it('hashes pnpm-style @clean-jsdoc-theme files as first-party', () => {
    const key =
      'node_modules/.pnpm/@clean-jsdoc-theme+utils@5.3.0/node_modules/@clean-jsdoc-theme/utils/dist/index.js';
    const pkgDir = resolve(
      WD,
      'node_modules/.pnpm/@clean-jsdoc-theme+utils@5.3.0/node_modules/@clean-jsdoc-theme/utils'
    );
    expect(collectCacheInputs([key], WD)).toEqual(
      [resolve(pkgDir, 'dist/index.js'), resolve(pkgDir, 'package.json')].sort()
    );
  });

  it('maps a scoped third-party file to its package.json only', () => {
    const keys = [
      'node_modules/@scope/lib/dist/a.js',
      'node_modules/@scope/lib/dist/b.js',
      'node_modules/lucide-preact/dist/esm/icons/x.js',
    ];
    expect(collectCacheInputs(keys, WD)).toEqual(
      [
        resolve(WD, 'node_modules/@scope/lib/package.json'),
        resolve(WD, 'node_modules/lucide-preact/package.json'),
      ].sort()
    );
  });

  it('keeps a drive-letter absolute key (not mistaken for a namespace)', () => {
    const key = 'D:/somewhere/node_modules/preact/dist/preact.module.js';
    const [only] = collectCacheInputs([key], WD);
    expect(only?.replace(/\\/g, '/')).toMatch(/node_modules\/preact\/package\.json$/);
  });
});

describe('island cache pruning (#404)', () => {
  let dir: string;
  let input: string;
  const result = { files: [], entryPaths: {} } as unknown as Parameters<typeof writeIslandCache>[3];
  const v3 = (n: number) => `islands-v3-${n.toString(16).padStart(16, '0')}.json`;
  const ago = (ms: number) => new Date(Date.now() - ms);

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'island-prune-'));
    input = join(dir, 'input.js');
    await writeFile(input, 'export {};');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('removes legacy-format entries after a successful write', async () => {
    await writeFile(join(dir, 'islands-0123456789abcdef.json'), '{}');
    await writeFile(join(dir, 'islands-v2-0123456789abcdef.json'), '{}');
    await writeFile(join(dir, 'unrelated.json'), '{}');
    await writeIslandCache(join(dir, v3(1)), [input], [], result);
    expect((await readdir(dir)).sort()).toEqual(['input.js', 'unrelated.json', v3(1)].sort());
  });

  it('leaves files that are not cache-shaped alone (shared cache dir)', async () => {
    const others = [
      'islands-notes.json',
      'islands-v2-notes.json',
      'islands-v3-notes.json',
      'islands-v4-0123456789abcdef.json',
      'islands-notes.json.1.aaaaaaaaaaaa.tmp',
    ];
    for (const name of others) {
      await writeFile(join(dir, name), '{}');
      await utimes(join(dir, name), ago(2 * 3_600_000), ago(2 * 3_600_000));
    }
    await writeIslandCache(join(dir, v3(1)), [input], [], result);
    expect((await readdir(dir)).sort()).toEqual(['input.js', v3(1), ...others].sort());
  });

  it('breaks mtime ties by name so the kept set is deterministic', async () => {
    const t = ago(3_600_000);
    for (let i = 0; i < ISLAND_CACHE_MAX_ENTRIES + 1; i++) {
      await writeFile(join(dir, v3(200 + i)), '{}');
      await utimes(join(dir, v3(200 + i)), t, t);
    }
    await writeIslandCache(join(dir, v3(1)), [input], [], result);
    const kept = (await readdir(dir)).filter((f) => f.startsWith('islands-v3-')).sort();
    const expected = [v3(1)];
    for (let i = 0; i < ISLAND_CACHE_MAX_ENTRIES - 1; i++) expected.push(v3(200 + i));
    expect(kept).toEqual(expected.sort());
  });

  it('keeps only the most recently used current-format entries', async () => {
    const total = ISLAND_CACHE_MAX_ENTRIES + 2;
    for (let i = 0; i < total; i++) {
      const f = join(dir, v3(100 + i));
      await writeFile(f, '{}');
      // Entry i is i hours old: lower i = more recently used.
      await utimes(f, ago(i * 3_600_000), ago(i * 3_600_000));
    }
    // The entry being written is older than all of them on disk; it must survive.
    await writeIslandCache(join(dir, v3(1)), [input], [], result);
    const kept = (await readdir(dir)).filter((f) => f.startsWith('islands-v3-')).sort();
    const expected = [v3(1)];
    for (let i = 0; i < ISLAND_CACHE_MAX_ENTRIES - 1; i++) expected.push(v3(100 + i));
    expect(kept).toEqual(expected.sort());
  });

  it('removes abandoned temp files but not fresh ones (a concurrent writer)', async () => {
    const stale = `${v3(7)}.123.aaaaaaaaaaaa.tmp`;
    const fresh = `${v3(8)}.456.bbbbbbbbbbbb.tmp`;
    await writeFile(join(dir, stale), '{');
    await writeFile(join(dir, fresh), '{');
    await utimes(join(dir, stale), ago(2 * 3_600_000), ago(2 * 3_600_000));
    await writeIslandCache(join(dir, v3(1)), [input], [], result);
    const names = await readdir(dir);
    expect(names).not.toContain(stale);
    expect(names).toContain(fresh);
  });

  it('fails soft when an entry cannot be removed', async () => {
    // A directory with an entry-like name: rm() without `recursive` rejects.
    await mkdir(join(dir, 'islands-v2-00000000000000ff.json'));
    await expect(writeIslandCache(join(dir, v3(1)), [input], [], result)).resolves.toBeUndefined();
    expect(await readdir(dir)).toContain(v3(1));
  });

  it('a cache hit marks the entry as recently used', async () => {
    const file = join(dir, v3(1));
    await writeIslandCache(file, [input], [], result);
    await utimes(file, ago(86_400_000), ago(86_400_000));
    expect(await readIslandCache(file)).toEqual(result);
    expect(Date.now() - (await stat(file)).mtimeMs).toBeLessThan(60_000);
  });
});
