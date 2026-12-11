/**
 * User grammars and fence aliases (`ThemeTokens.shiki.langs` / `langAlias`):
 * resolving fence names to what shiki loads, and validating the `shiki` option
 * for the bridges. File reads and warnings are injected, so nothing here
 * touches the filesystem itself.
 */

import { bundledLanguagesInfo, createHighlighter } from 'shiki';
import type { ShikiGrammar } from '@clean-jsdoc-theme/utils';

/** A language for rehype-shiki to load: a bundled id, or a user grammar. */
export type ShikiLang = string | ShikiGrammar;

/** The user grammar/alias half of `ThemeTokens.shiki`. */
export interface ShikiLangOptions {
  langs?: ShikiGrammar[];
  langAlias?: Record<string, string>;
}

/**
 * Every shiki-known language id + alias, lowercased. Built once from shiki's
 * `bundledLanguagesInfo` — a small metadata array (ids/aliases/names), NOT the
 * grammars, so reading it is cheap and does not trigger grammar loading.
 */
export const KNOWN_SHIKI_LANGS: Set<string> = (() => {
  const set = new Set<string>();
  for (const entry of bundledLanguagesInfo) {
    set.add(entry.id.toLowerCase());
    for (const alias of entry.aliases ?? []) set.add(alias.toLowerCase());
  }
  return set;
})();

/**
 * shiki's built-in languages that have no grammar (`isSpecialLang`). Valid
 * alias targets, but there is nothing to load for them.
 */
export const SPECIAL_SHIKI_LANGS: ReadonlySet<string> = new Set([
  'ansi',
  'plaintext',
  'txt',
  'text',
  'plain',
]);

/** Lowercased grammar name and aliases → grammar. Earlier grammars win. */
function grammarNames(grammars: readonly ShikiGrammar[]): Map<string, ShikiGrammar> {
  const out = new Map<string, ShikiGrammar>();
  for (const grammar of grammars) {
    for (const n of [grammar.name, ...(grammar.aliases ?? [])]) {
      if (!out.has(n.toLowerCase())) out.set(n.toLowerCase(), grammar);
    }
  }
  return out;
}

/**
 * Resolve every fence name the user config adds (grammar names/aliases and
 * `langAlias` keys) to what it highlights as: a user grammar, a bundled id, or
 * a special language. Alias chains (`{ a: 'b', b: 'mylang' }`) resolve in any
 * key order. `unresolved` lists the alias keys that lead nowhere (or loop).
 */
export function resolveUserLangs(shiki?: ShikiLangOptions): {
  langs: Map<string, ShikiLang>;
  unresolved: string[];
} {
  const grammars = grammarNames(shiki?.langs ?? []);
  const aliases = new Map<string, string>();
  for (const [key, target] of Object.entries(shiki?.langAlias ?? {})) {
    aliases.set(key.toLowerCase(), target.toLowerCase());
  }
  const resolve = (name: string, seen: Set<string>): ShikiLang | undefined => {
    const grammar = grammars.get(name);
    if (grammar) return grammar;
    const next = aliases.get(name);
    if (next !== undefined && !seen.has(name)) return resolve(next, seen.add(name));
    if (KNOWN_SHIKI_LANGS.has(name) || SPECIAL_SHIKI_LANGS.has(name)) return name;
    return undefined;
  };

  const langs = new Map<string, ShikiLang>(grammars);
  const unresolved: string[] = [];
  for (const key of aliases.keys()) {
    if (grammars.has(key)) continue;
    const target = resolve(key, new Set());
    if (target === undefined) unresolved.push(key);
    else langs.set(key, target);
  }
  return { langs, unresolved };
}

/** File reads and warnings for {@link resolveShikiLangs}. */
export interface ShikiLangsIo {
  /** Read a grammar file's text. The path is as configured. */
  read: (path: string) => Promise<string>;
  /** Report a problem. Messages carry no `clean-jsdoc-theme` prefix. */
  warn: (message: string) => void;
}

const SHIKI_KEYS = new Set(['langs', 'langAlias']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validate the `shiki` option: read each `langs` grammar file (a
 * `.tmLanguage.json` path), and keep the usable `langAlias` entries with keys
 * lowercased to match fence lookup. A grammar that can't be read, is missing
 * `name`/`scopeName`, or that shiki fails to load is warned about and skipped,
 * so it can't break pages that don't use it. Returns `undefined` when nothing
 * usable is configured.
 */
export async function resolveShikiLangs(
  raw: unknown,
  io: ShikiLangsIo
): Promise<ShikiLangOptions | undefined> {
  if (raw === undefined || raw === null) return undefined;
  const { warn } = io;
  if (!isRecord(raw)) {
    warn('shiki must be an object with `langs` and/or `langAlias`; ignoring it.');
    return undefined;
  }
  for (const key of Object.keys(raw)) {
    if (!SHIKI_KEYS.has(key)) {
      warn(`unknown shiki option '${key}' (expected \`langs\` or \`langAlias\`); ignoring it.`);
    }
  }

  const sources = new Map<ShikiGrammar, string>();
  for (const path of grammarPaths(raw.langs, warn)) {
    const grammar = await readGrammar(path, io);
    if (grammar) sources.set(grammar, path);
  }
  const langs = await loadableGrammars([...sources.keys()], sources, warn);
  const langAlias = aliasEntries(raw.langAlias, warn);

  const out: ShikiLangOptions = {};
  if (langs.length > 0) out.langs = langs;
  if (langAlias) {
    const { unresolved } = resolveUserLangs({ langs, langAlias });
    for (const key of unresolved) {
      warn(
        `shiki.langAlias '${key}' points at '${langAlias[key]}', which is neither a bundled ` +
          'shiki language nor a `shiki.langs` grammar; ignoring it.'
      );
      delete langAlias[key];
    }
    if (Object.keys(langAlias).length > 0) out.langAlias = langAlias;
  }

  // A name with whitespace can't be a fence word, so it needs another way in.
  const reachable = resolveUserLangs(out).langs;
  for (const grammar of langs) {
    if (!/\s/.test(grammar.name)) continue;
    const used = [...reachable].some(([fence, lang]) => lang === grammar && !/\s/.test(fence));
    if (!used) {
      warn(
        `shiki grammar '${grammar.name}' ('${sources.get(grammar)}') has a space in its name, ` +
          'so no code fence can use it. Add a `shiki.langAlias` entry for it, ' +
          `e.g. { "mylang": "${grammar.name}" }.`
      );
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function grammarPaths(raw: unknown, warn: (message: string) => void): string[] {
  if (raw === undefined) return [];
  if (typeof raw !== 'string' && !Array.isArray(raw)) {
    warn('shiki.langs must be a grammar file path or an array of them; ignoring it.');
    return [];
  }
  const out: string[] = [];
  for (const entry of Array.isArray(raw) ? raw : [raw]) {
    const path = typeof entry === 'string' ? entry.trim() : '';
    if (path) out.push(path);
    else warn('shiki.langs entries must be grammar file paths; skipping one.');
  }
  return out;
}

async function readGrammar(path: string, io: ShikiLangsIo): Promise<ShikiGrammar | undefined> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await io.read(path));
  } catch {
    io.warn(`could not read shiki grammar ('${path}'); skipping it.`);
    return undefined;
  }
  if (
    !isRecord(parsed) ||
    typeof parsed.name !== 'string' ||
    !parsed.name.trim() ||
    typeof parsed.scopeName !== 'string'
  ) {
    io.warn(`shiki grammar '${path}' needs a "name" and "scopeName"; skipping it.`);
    return undefined;
  }
  const { aliases, ...rest } = parsed;
  const grammar = rest as ShikiGrammar;
  if (aliases === undefined || aliases === null) return grammar;
  const list = Array.isArray(aliases) ? aliases : [];
  const kept = list.filter((a): a is string => typeof a === 'string' && a.trim().length > 0);
  if (!Array.isArray(aliases) || kept.length !== list.length) {
    io.warn(`shiki grammar '${path}' has "aliases" that are not all strings; dropping those.`);
  }
  if (kept.length > 0) grammar.aliases = kept;
  return grammar;
}

/**
 * Keep the grammars shiki can actually load. A grammar it rejects (e.g. an
 * `embeddedLangs` entry that doesn't exist) would otherwise fail every page,
 * and stay stuck on rehype-shiki's process-wide highlighter. Each grammar is
 * tried in a throwaway highlighter along with the languages it embeds; a
 * failure also drops the grammars that embed it.
 */
async function loadableGrammars(
  grammars: ShikiGrammar[],
  sources: Map<ShikiGrammar, string>,
  warn: (message: string) => void
): Promise<ShikiGrammar[]> {
  let kept = grammars;
  for (;;) {
    const next: ShikiGrammar[] = [];
    for (const grammar of kept) {
      try {
        const highlighter = await createHighlighter({
          themes: [],
          langs: embeddedClosure(grammar, kept) as never[],
        });
        highlighter.dispose();
        next.push(grammar);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        warn(`shiki could not load grammar '${sources.get(grammar)}' (${reason}); skipping it.`);
      }
    }
    if (next.length === kept.length) return next;
    kept = next;
  }
}

/**
 * A grammar plus every language it embeds, transitively: other user grammars,
 * and bundled ids. Unknown names pass through as-is so shiki reports them.
 */
export function embeddedClosure(
  grammar: ShikiGrammar,
  grammars: readonly ShikiGrammar[]
): ShikiLang[] {
  const byName = grammarNames(grammars);
  const out: ShikiLang[] = [];
  const seen = new Set<ShikiLang>();
  const visit = (lang: ShikiLang): void => {
    if (seen.has(lang)) return;
    seen.add(lang);
    if (typeof lang !== 'string') {
      for (const dep of embeddedLangs(lang)) visit(byName.get(dep.toLowerCase()) ?? dep);
    }
    if (typeof lang !== 'string' || !SPECIAL_SHIKI_LANGS.has(lang)) out.push(lang);
  };
  visit(grammar);
  return out;
}

/** A grammar's `embeddedLangs`, ignoring anything that isn't a string. */
export function embeddedLangs(grammar: ShikiGrammar): string[] {
  const raw = grammar.embeddedLangs;
  return Array.isArray(raw) ? raw.filter((l): l is string => typeof l === 'string') : [];
}

function aliasEntries(
  raw: unknown,
  warn: (message: string) => void
): Record<string, string> | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    warn('shiki.langAlias must be an object of { alias: language }; ignoring it.');
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const target = typeof value === 'string' ? value.trim() : '';
    if (key.trim() && target) out[key.trim().toLowerCase()] = target;
    else warn(`shiki.langAlias entry '${key}' needs a non-empty language name; ignoring it.`);
  }
  return out;
}
