import { describe, expect, it, vi } from 'vitest';
import { resolveShikiLangs, resolveUserLangs } from '../shiki-langs';

const mylang = {
  name: 'mylang',
  scopeName: 'source.mylang',
  patterns: [{ match: '\\bkw\\b', name: 'keyword.control.mylang' }],
};

/** Resolve `raw` with grammar "files" served from `files`, collecting warnings. */
async function resolve(raw: unknown, files: Record<string, unknown> = {}) {
  const warn = vi.fn();
  const read = async (path: string): Promise<string> => {
    if (!(path in files)) throw new Error(`ENOENT ${path}`);
    return JSON.stringify(files[path]);
  };
  const result = await resolveShikiLangs(raw, { read, warn });
  return { result, warnings: warn.mock.calls.map((c) => c[0] as string) };
}

// The first call loads dwar and shiki's WASM engine, which is slow on a loaded runner.
describe('resolveShikiLangs', { timeout: 60_000 }, () => {
  it('reads grammar files and lowercases langAlias keys', async () => {
    const { result, warnings } = await resolve(
      { langs: ['g.json'], langAlias: { ML: 'mylang' } },
      { 'g.json': mylang }
    );
    expect(result).toEqual({ langs: [mylang], langAlias: { ml: 'mylang' } });
    expect(warnings).toEqual([]);
  });

  it('warns about and skips unreadable or invalid grammars', async () => {
    const { result, warnings } = await resolve(
      { langs: ['bad.json', 'missing.json', 42] },
      { 'bad.json': { name: 'nope' } }
    );
    expect(result).toBeUndefined();
    expect(warnings).toHaveLength(3);
  });

  it('returns undefined when nothing is configured', async () => {
    expect((await resolve(undefined)).result).toBeUndefined();
    expect((await resolve({})).result).toBeUndefined();
  });

  it.each([
    ['an array of non-strings', [1, 'ml'], ['ml']],
    ['a string', 'ml', undefined],
  ])('keeps only string aliases when "aliases" is %s', async (_label, aliases, kept) => {
    const { result, warnings } = await resolve(
      { langs: ['g.json'] },
      { 'g.json': { ...mylang, aliases } }
    );
    expect(result?.langs?.[0].aliases).toEqual(kept);
    expect(warnings).toHaveLength(1);
  });

  it('accepts "aliases": null without a warning', async () => {
    const { result, warnings } = await resolve(
      { langs: ['g.json'] },
      { 'g.json': { ...mylang, aliases: null } }
    );
    expect(result?.langs).toHaveLength(1);
    expect(warnings).toEqual([]);
  });

  it('skips a grammar shiki cannot load, and keeps the others', async () => {
    const broken = { ...mylang, name: 'broken', embeddedLangs: ['not-a-lang'] };
    const { result, warnings } = await resolve(
      { langs: ['broken.json', 'g.json'] },
      { 'broken.json': broken, 'g.json': mylang }
    );
    expect(result?.langs).toEqual([mylang]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/broken\.json.*not-a-lang/);
  });

  it('keeps a grammar that embeds a bundled language or another user grammar', async () => {
    const host = { ...mylang, name: 'host', embeddedLangs: ['javascript', 'mylang'] };
    const { result, warnings } = await resolve(
      { langs: ['host.json', 'g.json'] },
      { 'host.json': host, 'g.json': mylang }
    );
    expect(result?.langs).toEqual([host, mylang]);
    expect(warnings).toEqual([]);
  });

  it('warns about a langAlias target that resolves to nothing', async () => {
    const { result, warnings } = await resolve({
      langAlias: { ml: 'mylnag', basic: 'vb' },
    });
    expect(result).toEqual({ langAlias: { basic: 'vb' } });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/'ml'.*'mylnag'/);
  });

  it('accepts alias chains in any key order and shiki special languages', async () => {
    const { result, warnings } = await resolve(
      { langs: ['g.json'], langAlias: { a: 'b', b: 'mylang', term: 'ansi', log: 'text' } },
      { 'g.json': mylang }
    );
    expect(result?.langAlias).toEqual({ a: 'b', b: 'mylang', term: 'ansi', log: 'text' });
    expect(warnings).toEqual([]);
  });

  it('warns about an alias loop', async () => {
    const { warnings } = await resolve({ langAlias: { a: 'b', b: 'a' } });
    expect(warnings).toHaveLength(2);
  });

  it('warns when a grammar name has a space and nothing points at it', async () => {
    const vb = { ...mylang, name: 'Visual Basic .NET' };
    const unreachable = await resolve({ langs: ['g.json'] }, { 'g.json': vb });
    expect(unreachable.warnings).toHaveLength(1);
    expect(unreachable.warnings[0]).toMatch(/space in its name/);

    const aliased = await resolve(
      { langs: ['g.json'], langAlias: { vbnet: 'Visual Basic .NET' } },
      { 'g.json': vb }
    );
    expect(aliased.warnings).toEqual([]);
  });

  it.each([
    ['a string', './g.tmLanguage.json'],
    ['an array', ['./g.tmLanguage.json']],
  ])('warns when the option is %s', async (_label, raw) => {
    const { result, warnings } = await resolve(raw);
    expect(result).toBeUndefined();
    expect(warnings).toHaveLength(1);
  });

  it('warns about unknown keys, a non-object langAlias and empty targets', async () => {
    const { warnings } = await resolve({ lang: ['g.json'], langAlias: ['x'] });
    expect(warnings).toHaveLength(2);
    expect((await resolve({ langAlias: { x: '' } })).warnings).toHaveLength(1);
  });
});

describe('resolveUserLangs', () => {
  it('resolves alias chains regardless of key order', () => {
    for (const langAlias of [
      { a: 'b', b: 'mylang' },
      { b: 'mylang', a: 'b' },
    ]) {
      const { langs, unresolved } = resolveUserLangs({ langs: [mylang], langAlias });
      expect(langs.get('a')).toBe(mylang);
      expect(langs.get('b')).toBe(mylang);
      expect(unresolved).toEqual([]);
    }
  });
});
