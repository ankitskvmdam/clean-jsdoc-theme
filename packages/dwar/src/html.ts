/**
 * HTML document skeleton + utilities.
 *
 * `renderHtmlDocument` builds the full `<html>...</html>` shell around the
 * SSR'd body. The order in `<head>` is load-bearing:
 *
 *   1. charset + viewport + generator
 *   2. title + description meta
 *   3. pre-hydration theme script (inline) — MUST come before the stylesheet
 *      so `data-theme` is set on `<html>` before any styled paint happens
 *   4. stylesheet `<link>`
 *
 * The body holds the rendered Preact tree plus a single JSON props payload
 * script and a tiny inline loader that lazy-imports island chunks.
 */

import {
  collapseWhitespace,
  inlineCodeSpans,
  JSX_PARAGRAPH_GUARD,
  PASSTHROUGH_INLINE_HTML,
  replaceHtmlComments,
  type HtmlCommentRange,
} from '@clean-jsdoc-theme/utils';
import type { Page, IslandName, MetaTag, ScrollbarMode } from '@clean-jsdoc-theme/utils';
import type { IslandRecord } from './layout';
import { frontmatterLength } from './frontmatter';
import { pageCommentRanges } from './mdx';
import { getPreHydrationThemeScript } from './theme-script';
import { getIslandsLoaderScript } from './islands-loader';
import { getHeadingAnchorsScript } from './heading-anchors';
import { getScrollbarScript } from './scrollbar-script';

/**
 * Theme version, injected at dwar's build time (tsdown `define`). Every theme
 * package is a fixed version group, so this equals the installed
 * clean-jsdoc-theme / bridge version — stamped as the `generator` meta so a
 * generated site carries the version that produced it (bug-report triage).
 */
declare const __PKG_VERSION__: string | undefined;
const THEME_VERSION = typeof __PKG_VERSION__ === 'string' ? __PKG_VERSION__ : '0.0.0-dev';

export interface HtmlDocumentOptions {
  page: Page;
  bodyHtml: string;
  islands: IslandRecord[];
  cssHref: string;
  /** Site name suffix appended to `<title>`. */
  siteName?: string;
  /** Map from island name to its content-hashed chunk href (the loader's import map). */
  islandChunks: Record<string, string>;
  /** Optional base path. */
  basePath?: string;
  /**
   * Favicon href (already resolved + base-path-prefixed by the bridge). Emitted
   * as `<link rel="icon">` in `<head>`; the `type` is derived from the extension.
   */
  favicon?: string;
  /**
   * Site-wide per-provider playground options (`ThemeConfig.playground`'s
   * `codepen`/`jsfiddle`/`codesandbox` records). Emitted as a single
   * `<script data-playground-config>` JSON payload — but only on pages that
   * actually contain a `playground` marker — for the playground island to read.
   * Omitted when the feature is off, so those pages stay byte-identical.
   */
  playground?: Record<string, unknown>;
  /** Google Fonts family names to load for headings, body, and code. */
  fonts?: { heading: string; body: string; mono: string };
  /** Stylesheet hrefs (content-hashed custom-CSS assets), `<link>`ed after the theme stylesheet so they can override. */
  customCssLinks?: string[];
  /** Inline custom CSS, emitted as a `<style>` after the stylesheet/customCssLinks so it can override. */
  customCss?: string;
  /** Script srcs (content-hashed custom-JS assets), referenced before `</body>`, after the theme's own scripts. */
  customJsLinks?: string[];
  /** Inline custom JS, emitted as a classic `<script>` before `</body>`, last of all scripts. */
  customJs?: string;
  /**
   * Site-wide custom `<meta>` tags (`ThemeConfig.meta`). Emitted into `<head>`
   * after the theme's own defaults, which are skipped where an author entry
   * shares the same identifying attribute (de-dupe). Values are escaped and
   * invalid attribute names dropped.
   */
  meta?: MetaTag[];
  /** Active locale code for `<html lang>` (defaults to `en`). */
  lang?: string;
  /** Scrollbar mode (`ThemeConfig.scrollbar`). Defaults to `styled`. Sets the
   *  root `data-scrollbar` attribute and gates the idle-hide script. */
  scrollbar?: ScrollbarMode;
  /**
   * Active-locale chrome i18n, embedded in the per-page payload as `__i18n` so
   * each island root can seed its own `LanguageProvider` at hydration. Omitted
   * for a normal (non-localized) build — the payload then carries only islands.
   */
  i18n?: { locale: string; defaultLocale: string; messages: Record<string, string> };
  /**
   * hreflang alternates for this page (localized builds with >1 locale): one
   * `<link rel="alternate" hreflang>` per locale (root-relative URLs, since the
   * site domain isn't known at build time) plus an `x-default` pointing at the
   * default locale. Omitted for a normal build.
   */
  hreflang?: { alternates: Array<{ code: string; href: string }>; defaultLocale: string };
}

/** Map a favicon file extension to its `<link>` `type` (empty when unknown → omit). */
function faviconType(href: string): string {
  const ext = href.split('?')[0].split('#')[0].split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'png') return 'image/png';
  if (ext === 'ico') return 'image/x-icon';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  return '';
}

/** Build the `<link rel="icon">` for the configured favicon (empty when unset). */
function buildFaviconLink(favicon?: string): string {
  if (!favicon) return '';
  const type = faviconType(favicon);
  return `<link rel="icon"${type ? ` type="${type}"` : ''} href="${escapeHtml(favicon)}" />`;
}

/** Build the `<link rel="alternate" hreflang>` tags (incl. `x-default`). */
function buildHreflangLinks(hreflang: HtmlDocumentOptions['hreflang']): string {
  if (!hreflang || hreflang.alternates.length === 0) return '';
  const links = hreflang.alternates.map(
    (a) => `<link rel="alternate" hreflang="${escapeHtml(a.code)}" href="${escapeHtml(a.href)}" />`
  );
  const def = hreflang.alternates.find((a) => a.code === hreflang.defaultLocale);
  if (def) {
    links.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(def.href)}" />`);
  }
  return links.join('');
}

/** HTML attribute name shape — a crafted key can't inject extra attributes. */
const META_ATTR_NAME_RE = /^[A-Za-z][A-Za-z0-9-]*$/;

/**
 * The de-dupe identity of a `<meta>` tag: the value of its first identifying
 * attribute (`charset`, then `name` / `property` / `http-equiv`), or `undefined`
 * when it has none. `charset` collapses to the bare key (there's only one
 * charset); the others key off `attr=value` (case-insensitive). An author tag
 * sharing an identity with a theme default makes the theme skip its own.
 */
function metaIdentity(tag: MetaTag): string | undefined {
  const charset = tag.charset;
  if (typeof charset === 'string' && charset.trim()) return 'charset';
  for (const attr of ['name', 'property', 'http-equiv'] as const) {
    const v = tag[attr];
    if (typeof v === 'string' && v.trim()) return `${attr}=${v.trim().toLowerCase()}`;
  }
  return undefined;
}

/**
 * Render one author `<meta>` tag from its attribute map. Attribute names that
 * aren't simple HTML names are dropped (so a crafted key can't inject markup),
 * and every value is HTML-escaped. Returns '' when nothing valid remains.
 */
function renderMetaTag(tag: MetaTag): string {
  const attrs: string[] = [];
  for (const [k, v] of Object.entries(tag)) {
    if (!META_ATTR_NAME_RE.test(k) || typeof v !== 'string') continue;
    attrs.push(`${k}="${escapeHtml(v)}"`);
  }
  return attrs.length > 0 ? `<meta ${attrs.join(' ')} />` : '';
}

/** CSS generic family keywords — never requested from Google Fonts. */
const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'math',
  'emoji',
  'fangsong',
  'inherit',
  'initial',
  'revert',
  'unset',
]);

/**
 * The first concrete family in a CSS font stack — unquoted and trimmed. Returns
 * '' when the stack leads with a generic keyword (e.g. the default `mono` stack
 * `ui-monospace, …`), so a system stack never gets requested from Google Fonts.
 */
function primaryFamily(value: string): string {
  const first = (value.split(',')[0] ?? '').trim().replace(/^['"]|['"]$/g, '');
  return !first || GENERIC_FAMILIES.has(first.toLowerCase()) ? '' : first;
}

/**
 * Build the Google Fonts `<link>` block for the configured heading/body/mono
 * families. Each family is reduced to its primary name (so a `mono` value that
 * is a system stack contributes nothing), deduped (heading === body emits one),
 * and requested at the weights the theme uses (400–700). Returns '' when no
 * loadable family is set.
 */
export function buildGoogleFontsLinks(fonts?: {
  heading: string;
  body: string;
  mono: string;
}): string {
  if (!fonts) return '';
  const families = [
    ...new Set([fonts.heading, fonts.body, fonts.mono].map(primaryFamily).filter(Boolean)),
  ];
  if (families.length === 0) return '';
  const params = families
    .map(
      (family) => `family=${encodeURIComponent(family).replace(/%20/g, '+')}:wght@400;500;600;700`
    )
    .join('&');
  const href = `https://fonts.googleapis.com/css2?${params}&display=swap`;
  return (
    `<link rel="preconnect" href="https://fonts.googleapis.com" />` +
    `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />` +
    `<link rel="stylesheet" href="${escapeHtml(href)}" />`
  );
}

/**
 * Guard raw user CSS against breaking out of its `<style>` element. CSS has no
 * comment/quote that can terminate the element, so the only break-out is a
 * literal `</style` — split it so the parser never sees a closing tag. The CSS
 * itself is otherwise emitted verbatim (it must not be HTML-escaped).
 */
function escapeStyleContent(css: string): string {
  return css.replace(/<\/(style)/gi, '<\\/$1');
}

/**
 * Guard raw user JS against breaking out of its `<script>` element: a literal
 * `</script` in a string/regex/comment would close the block. Split it the
 * standard way (`<\/script`) — harmless in JS source, parser-safe in HTML.
 */
function escapeScriptContent(js: string): string {
  return js.replace(/<\/(script)/gi, '<\\/$1');
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Built from code points so the source file stays plain ASCII.
const U2028 = String.fromCharCode(0x2028);
const U2029 = String.fromCharCode(0x2029);

function escapeJsonForScript(json: string): string {
  // Defend against `</script>` injection and Unicode line separators that
  // break in JavaScript string contexts.
  return json.split('</').join('<\\/').split(U2028).join('\\u2028').split(U2029).join('\\u2029');
}

export function buildIslandsPropsPayload(
  islands: IslandRecord[],
  i18n?: { locale: string; defaultLocale: string; messages: Record<string, string> }
): string {
  const obj: Record<string, unknown> = {};
  for (const island of islands) obj[island.id] = island.props;
  // `__i18n` is a reserved key (island ids are `i0`, `i1`, …) read by the island
  // loader to seed each root's `LanguageProvider`. Only present in localized builds.
  if (i18n) obj.__i18n = i18n;
  return escapeJsonForScript(JSON.stringify(obj));
}

export function collectIslandNamesOnPage(islands: IslandRecord[]): IslandName[] {
  const set = new Set<IslandName>();
  for (const island of islands) set.add(island.name);
  return [...set];
}

export function renderHtmlDocument(opts: HtmlDocumentOptions): string {
  const { page, bodyHtml, islands, cssHref, siteName, islandChunks, fonts } = opts;
  const { customCssLinks, customCss, customJsLinks, customJs } = opts;
  const lang = opts.lang || 'en';
  const scrollbarMode = opts.scrollbar ?? 'styled';
  const titleSuffix = siteName ? ` | ${escapeHtml(siteName)}` : '';
  const title = `${escapeHtml(page.frontmatter.title)}${titleSuffix}`;
  const description = escapeHtml(page.frontmatter.description ?? '');
  const propsPayload = buildIslandsPropsPayload(islands, opts.i18n);
  const islandNames = collectIslandNamesOnPage(islands);
  const loaderScript = getIslandsLoaderScript(islandNames, islandChunks);
  const themeScript = getPreHydrationThemeScript();

  // Author <meta> tags (site-wide). Theme defaults are emitted first, then these
  // — but a theme default is skipped when an author entry shares its identifying
  // attribute (so `name: "description"` replaces the auto description, etc.).
  const authorMeta = opts.meta ?? [];
  const authorIdentities = new Set(
    authorMeta.map(metaIdentity).filter((id): id is string => Boolean(id))
  );
  const authorMetaHtml = authorMeta.map(renderMetaTag).join('');

  // Site-wide playground options, emitted once per page — but only when the body
  // actually carries a playground marker, so pages without one stay byte-identical.
  const playgroundConfig =
    opts.playground && bodyHtml.includes('data-island="playground"')
      ? escapeJsonForScript(JSON.stringify(opts.playground))
      : undefined;

  return (
    `<!doctype html>` +
    `<html lang="${escapeHtml(lang)}" data-scrollbar="${scrollbarMode}">` +
    `<head>` +
    (authorIdentities.has('charset') ? '' : `<meta charset="utf-8" />`) +
    (authorIdentities.has('name=viewport')
      ? ''
      : `<meta name="viewport" content="width=device-width, initial-scale=1" />`) +
    (authorIdentities.has('name=generator')
      ? ''
      : `<meta name="generator" content="clean-jsdoc-theme ${escapeHtml(THEME_VERSION)}" />`) +
    `<title>${title}</title>` +
    (description && !authorIdentities.has('name=description')
      ? `<meta name="description" content="${description}" />`
      : '') +
    authorMetaHtml +
    buildFaviconLink(opts.favicon) +
    buildHreflangLinks(opts.hreflang) +
    `<script>${themeScript}</script>` +
    buildGoogleFontsLinks(fonts) +
    `<link rel="stylesheet" href="${escapeHtml(cssHref)}" />` +
    // Custom CSS comes AFTER the theme stylesheet so it can override: the file
    // links first (in order), then the inline string (so inline beats the files).
    (customCssLinks ?? [])
      .map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}" />`)
      .join('') +
    (customCss ? `<style>${escapeStyleContent(customCss)}</style>` : '') +
    `</head>` +
    `<body>` +
    bodyHtml +
    `<script type="application/json" data-island-props>${propsPayload}</script>` +
    (playgroundConfig
      ? `<script type="application/json" data-playground-config>${playgroundConfig}</script>`
      : '') +
    `<script type="module">${loaderScript}</script>` +
    `<script>${getHeadingAnchorsScript()}</script>` +
    (scrollbarMode === 'styled' ? `<script>${getScrollbarScript()}</script>` : '') +
    // Custom JS runs last, after the theme's own scripts: the file links first
    // (in order), then the inline string. Classic scripts (not modules) for v4 parity.
    (customJsLinks ?? []).map((src) => `<script src="${escapeHtml(src)}"></script>`).join('') +
    (customJs ? `<script>${escapeScriptContent(customJs)}</script>` : '') +
    `</body>` +
    `</html>`
  );
}

/** A backslash escape (`\<`, `\*`, `\[`, …), in prose outside inline code. */
const ESCAPE = /\\([!-/:-@[-`{-~])/g;

/** `[from-to]` as a character class, built from code points. */
const charRange = (from: number, to: number): string =>
  `[${String.fromCharCode(from)}-${String.fromCharCode(to)}]`;

/**
 * Parking lot: an escaped ASCII character `c` is held as `PARK_BASE + c` (all
 * below `PARK_BASE + 0x80`). A private-use character already in the text in
 * `PARK_BASE…PARK_BASE + 0xff` is first rewritten to `GUARD` + itself shifted by
 * 0x100, so {@link unparkAll} can tell the two apart and restore both.
 */
const PARK_BASE = 0xe000;
const GUARD = String.fromCharCode(PARK_BASE + 0xff);
const GENUINE = new RegExp(charRange(PARK_BASE, PARK_BASE + 0xff), 'g');
/**
 * A decoded `&#x2060;` is held here, outside the ASCII park, so the tag strip
 * doesn't take it for setu's {@link JSX_PARAGRAPH_GUARD} and drop it (#408).
 */
const PARKED_JOINER = String.fromCharCode(PARK_BASE + 0x80);
const PARKED = new RegExp(
  `${GUARD}(${charRange(PARK_BASE + 0x100, PARK_BASE + 0x1ff)})|${charRange(PARK_BASE, PARK_BASE + 0x80)}`,
  'g'
);
const parkChar = (ch: string): string => String.fromCharCode(PARK_BASE + ch.charCodeAt(0));
const PUNCTUATION = /[!-/:-@[-`{-~]/g;

/**
 * A code span the excerpt keeps (#408): a JSDoc namepath such as `Queue`,
 * `Other#run` or `module:queue~Job.run()` — what an unresolved `{@link}` falls
 * back to — rather than an expression or snippet, which is still dropped. Each
 * segment starts with a letter, `_` or `$`; only a `module:`/`event:`/
 * `external:` name may hold `/` or `-` (`module:a/b~C`), so a URL, a number, a
 * file path, `kebab-case` or a literal (`true`, `null`) is not a namepath.
 */
const NAMEPATH =
  /^(?!(?:true|false|null|undefined)$)(?:(?:module|event|external):[\p{L}_$][\p{L}\p{N}_$./-]*|[\p{L}_$][\p{L}\p{N}_$]*)(?:[.#~][\p{L}_$][\p{L}\p{N}_$]*)*(?:\(\))?$/u;

/** A decimal or hex numeric character reference (`&#x20;`, `&#42;`). */
const CHAR_REF = /&#(?:[xX]([0-9a-fA-F]{1,6})|([0-9]{1,7}));/g;

/**
 * Decode numeric character references in prose (#408): setu writes a trailing
 * space inside bold as `&#x20;` (`**Extends:&#x20;**`), and the mark strip would
 * otherwise eat its `#` and leave `& x20;`. A decoded ASCII punctuation mark is
 * parked, so `&#x3C;` reads as a literal `<`, not a tag; a decoded character in
 * the parking range is guarded like one already in the text, and a decoded
 * U+2060 is parked so the tag strip keeps it; an invalid code point stays as
 * written.
 */
function decodeCharRefs(text: string): string {
  return text.replace(CHAR_REF, (ref, hex?: string, dec?: string) => {
    const cp = hex !== undefined ? parseInt(hex, 16) : Number(dec);
    if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return ref;
    if (cp >= PARK_BASE && cp <= PARK_BASE + 0xff) {
      return GUARD + String.fromCharCode(cp + 0x100);
    }
    const ch = String.fromCodePoint(cp);
    if (ch === JSX_PARAGRAPH_GUARD) return PARKED_JOINER;
    return ch.replace(PUNCTUATION, parkChar);
  });
}

/**
 * Move escaped punctuation out of the way of the extractors' tag/mark stripping.
 *
 * setu's serializer backslash-escapes prose punctuation MDX would otherwise read
 * as syntax — a literal `Promise<User>` is written `Promise\<User>` — and the
 * page renders the bare character. Each escaped character outside inline code
 * is parked in the Private Use Area (so `\<User>` isn't taken for a tag, nor
 * `\*` for emphasis) and {@link unparkAll}ed at the end, so the search text reads
 * like the page.
 *
 * Inline code is decided here too, once, by `inlineCodeSpans` (CommonMark's
 * rules, any backtick count; an unmatched run or an escaped backtick stays
 * literal text). With `code: 'drop'` (the excerpt) each span becomes a space,
 * except a link's whole label or a {@link NAMEPATH}, which is kept as with
 * `'keep'` (#408); with `'keep'` (the search text) it is unwrapped: its delimiters go, and as a
 * code span renders verbatim, all of its punctuation is parked (backslashes,
 * `<T>`, `snake_case` survive the strip passes as typed). setu escapes only a literal
 * tag's `<`, so the `>` closing an escaped `<` on the same line is parked too,
 * or the blockquote-mark pass would eat it. Only an escaped `<` waits for one: a
 * `<` in a code span opens no tag, so it must not claim the `>` of a real tag
 * later on the line (`` `Array<T>` then <b>x</b> `` still strips the `<b>`).
 *
 * Prose is copied by slice, not character by character: appending each
 * character of a multi-megabyte page to a string was the largest superlinear
 * cost in the extractors (#383). Only a line with an escaped `<` still open is
 * scanned, and only until its `>`s are found or the line ends.
 */
function parkEscapes(text: string, code: 'drop' | 'keep'): string {
  const guarded = text.replace(
    GENUINE,
    (ch) => GUARD + String.fromCharCode(ch.charCodeAt(0) + 0x100)
  );
  // Escaped `<`s on the current line still waiting for their `>`.
  let open = 0;
  let out = '';
  const copy = (segment: string): void => {
    // Nothing is waiting for a `>`: the segment goes through as it is.
    if (open === 0) {
      out += segment;
      return;
    }
    let from = 0;
    for (let i = 0; i < segment.length && open > 0; i++) {
      const c = segment.charCodeAt(i);
      if (c === 0x0a) open = 0;
      else if (c === 0x3e) {
        open--;
        out += segment.slice(from, i) + parkChar('>');
        from = i + 1;
      }
    }
    out += segment.slice(from);
  };
  // Prose between code spans: copy it, parking each escaped character.
  const prose = (from: number, to: number): void => {
    const segment = guarded.slice(from, to);
    let last = 0;
    for (const m of segment.matchAll(ESCAPE)) {
      copy(segment.slice(last, m.index));
      last = m.index + m[0].length;
      const ch = m[1];
      out += parkChar(ch);
      if (ch === '<') open++;
    }
    copy(segment.slice(last));
  };
  let last = 0;
  for (const s of inlineCodeSpans(guarded)) {
    prose(last, s.start);
    last = s.end;
    const content = guarded.slice(s.start + s.ticks, s.end - s.ticks);
    // The excerpt keeps a span that is a link's whole label (`{@linkcode X}`
    // renders ``[`X`](url)``) or a namepath (#408); other code is dropped.
    const keep =
      code === 'keep' ||
      (guarded[s.start - 1] === '[' && guarded.startsWith('](', s.end)) ||
      NAMEPATH.test(content.trim());
    out += keep ? content.replace(PUNCTUATION, parkChar) : ' ';
    if (content.includes('\n')) open = 0;
  }
  prose(last, guarded.length);
  return out;
}

/** Restore what {@link parkEscapes} parked, and any guarded private-use character. */
function unparkAll(text: string): string {
  return text.replace(PARKED, (ch, guarded?: string) =>
    ch === PARKED_JOINER
      ? JSX_PARAGRAPH_GUARD
      : String.fromCharCode(
          guarded !== undefined ? guarded.charCodeAt(0) - 0x100 : ch.charCodeAt(0) - PARK_BASE
        )
  );
}

/**
 * Remove the HTML comments, which never render (dwar's MDX pre-pass drops
 * them), before the search text is derived — with the same ranges, so a
 * backtick or `>` inside a comment can't pair with real inline code or end a
 * tag strip early. An unterminated `<!--` is left as the literal text the page
 * shows. `render()` passes the page's ranges (computed once); a direct call
 * scans the body itself with the same `pageCommentRanges`, which skips the
 * YAML frontmatter.
 */
function dropHtmlComments(body: string, comments: readonly HtmlCommentRange[]): string {
  return replaceHtmlComments(body, comments, (c, text) => (c.closed ? ' ' : text));
}

/**
 * A raw HTML / JSX tag for the search-text strip. Quoted attribute values may
 * hold `>` or `<` (setu's `sig="fn(): Promise<T>"`), so they are matched whole;
 * outside quotes a `<` ends the attempt. That keeps the strip linear: the old
 * `/<[^>]+>/` rescanned to the end of the page from every `<` with no `>` after
 * it, so a page full of stray `<` (or an unclosed `<!--`) took minutes. Also
 * matches setu's {@link JSX_PARAGRAPH_GUARD}, so it is stripped with the tags.
 */
const TAG = /<(?:"[^"]*"|'[^']*'|[^"'<>])+>|\u2060/g;

/** An open/close tag of an inline element setu passes through (`<sub>`, `</abbr>`). */
const INLINE_TAG = new RegExp(`^</?(?:${PASSTHROUGH_INLINE_HTML.join('|')})(?=[\\s/>])`);

/**
 * What a stripped {@link TAG} leaves behind: nothing for an inline passthrough
 * tag or the guard (`H<sub>2</sub>O` → `H2O`), a space for anything else.
 */
const tagGap = (m: string): string => (m === JSX_PARAGRAPH_GUARD || INLINE_TAG.test(m) ? '' : ' ');

/**
 * Strip an MDX/HTML body to a plain-text excerpt for search snippets.
 * Heuristic, not exhaustive: fences, headings, links, images, formatting marks,
 * and any HTML tags get peeled away.
 */
export function extractExcerpt(
  mdxBody: string,
  max = 200,
  comments: readonly HtmlCommentRange[] = pageCommentRanges(mdxBody)
): string {
  const visible = dropHtmlComments(mdxBody, comments);
  const prose = visible
    .slice(frontmatterLength(visible)) // frontmatter
    .replace(/```[\s\S]*?```/g, ' '); // fenced code
  const stripped = decodeCharRefs(parkEscapes(prose, 'drop')) // most inline code → a space
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ') // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links → label
    .replace(TAG, tagGap) // raw HTML / JSX
    .replace(/^#{1,6}\s+/gm, '') // ATX headings
    .replace(/[*_~>#]+/g, ' '); // emphasis & blockquotes
  // One character past `max` is enough to tell whether the text was cut.
  let text = collapseWhitespace(unparkAll(stripped), max + 1);
  if (text.length > max) {
    text = text.slice(0, max).replace(/\s+\S*$/, '') + '…';
  }
  return text;
}

/**
 * Full plain-text of an MDX body for the search index's `content` field — the
 * whole page, not a 200-char snippet, so README prose and member descriptions
 * are searchable. Differs from {@link extractExcerpt} in two ways that matter
 * for code docs: inline code is **unwrapped** (`` `foo` `` → `foo`) rather than
 * dropped, so member/field/method identifiers stay searchable; and there is no
 * length cap. Fenced code blocks are still dropped (too noisy/large for fuzzy
 * ranking). The result is capped at `max` to keep the index from ballooning on
 * a pathologically long page.
 */
export function extractSearchText(
  mdxBody: string,
  max = 20000,
  comments: readonly HtmlCommentRange[] = pageCommentRanges(mdxBody)
): string {
  const visible = dropHtmlComments(mdxBody, comments);
  const prose = visible
    .slice(frontmatterLength(visible)) // frontmatter
    .replace(/```[\s\S]*?```/g, ' '); // fenced code (noisy/large)
  // Inline code → keep the identifier; its punctuation is parked, so a
  // generic (`Array<Map<K, V>>`) is a type, not a tag, to the strip below.
  const stripped = decodeCharRefs(parkEscapes(prose, 'keep'))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ') // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links → label
    .replace(TAG, tagGap) // raw HTML / JSX
    .replace(/^#{1,6}\s+/gm, '') // ATX heading markers (keep the text)
    .replace(/[*_~>#|]+/g, ' '); // emphasis / blockquote / table marks
  return collapseWhitespace(unparkAll(stripped), max);
}

/**
 * Slug → output HTML path. Only the empty/root slug (the home page) maps to
 * `index.html`; a symbol literally named `index` keeps its own slug and lands at
 * `index/index.html` (`/index/`), so it can't clobber the home page (issue #333).
 */
export function htmlPathFor(slug: string): string {
  const clean = slug.replace(/^\/+|\/+$/g, '');
  if (clean === '') return 'index.html';
  return `${clean}/index.html`;
}

/**
 * Slug → companion Markdown path, co-located with the HTML (`index.html` →
 * `index.md`). This is the page's MDX body with `basePath` applied to its
 * root-relative URLs (verbatim at the root base), so an LLM (or a future "copy
 * page" button) can fetch the source markdown for the page it's on by swapping
 * `index.html` for `index.md`.
 */
export function mdPathFor(slug: string): string {
  return htmlPathFor(slug).replace(/\.html$/, '.md');
}
