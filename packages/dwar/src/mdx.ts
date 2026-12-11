/**
 * Compile an MDX string into a Preact component.
 *
 * Uses `@mdx-js/mdx`'s `evaluate()` against the preact jsx-runtime so the
 * resulting `MDXContent` is a Preact component the caller can render via
 * `preact-render-to-string`.
 */

import { evaluate } from '@mdx-js/mdx';
import rehypeShiki from '@shikijs/rehype';
import type { ComponentType } from 'preact';
import { h, Fragment } from 'preact';
import { jsx, jsxs } from 'preact/jsx-runtime';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import { createHighlighter } from 'shiki';
import type { SignatureHighlighter } from '@clean-jsdoc-theme/rang';
import {
  htmlCommentRanges,
  maskHtmlComments,
  mdxCodeRanges,
  slugifyHeading,
  type HtmlCommentRange,
  type ShikiGrammar,
  type TextRange,
} from '@clean-jsdoc-theme/utils';
import {
  TAG_CLOSE,
  TAG_OPEN,
  guardTagPlaceholders,
  remarkInlineTags,
  remarkLiteralExpressions,
} from './mdx-literal';
import {
  KNOWN_SHIKI_LANGS,
  SPECIAL_SHIKI_LANGS,
  embeddedClosure,
  resolveUserLangs,
  type ShikiLang,
} from './shiki-langs';

export type { ShikiLang } from './shiki-langs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>;

export interface MdxComponentMap {
  [key: string]: AnyComponent;
}

/**
 * Light/dark Shiki theme names plus any user grammars/aliases, sourced from
 * `ThemeTokens.shiki`.
 */
export interface ShikiThemes {
  light: string;
  dark: string;
  langs?: ShikiGrammar[];
  langAlias?: Record<string, string>;
}

export interface CompiledMdx {
  Component: AnyComponent;
}

/**
 * Common documentation languages always loaded for shiki, regardless of what a
 * given build's fence scan turns up. This guarantees the staples (JS/TS/JSX/TSX,
 * JSON/JSON5, HTML/CSS/SCSS, shell, YAML, Markdown, diff) always highlight — a
 * cheap baseline (~a dozen grammars) on top of which {@link collectUsedLangs}
 * adds any other languages a site actually uses.
 */
const COMMON_LANGS: readonly string[] = [
  'js',
  'ts',
  'jsx',
  'tsx',
  'json',
  'json5',
  'html',
  'css',
  'scss',
  'bash',
  'yaml',
  'markdown',
  'diff',
];

/**
 * The fence names the user's config adds, mapped to the language id shiki
 * should highlight them as (a grammar's `name`, or an alias's bundled target).
 * `undefined` without user config, so the common path stays a plain set lookup.
 */
function userLangIds(shiki?: ShikiThemes): Map<string, string> | undefined {
  const user = resolveUserLangs(shiki).langs;
  if (user.size === 0) return undefined;
  const out = new Map<string, string>();
  for (const [fence, lang] of user) out.set(fence, typeof lang === 'string' ? lang : lang.name);
  return out;
}

/**
 * Report the language of every fence opener in `body` to `add`, lowercased:
 * the first word of the info string after a run of three or more backticks or
 * tildes. One pass over the body, linear in its length. A line ends at `\n`,
 * `\r\n` or a lone `\r` (JSDoc `@example` text from CRLF sources can keep one),
 * and a leading byte-order mark on the body is skipped.
 *
 * Each line first loses its container prefixes, in any order and nesting:
 * spaces/tabs, `>` (blockquote), a bullet `-`/`*`/`+` or an ordered marker of
 * 1-9 digits and `.`/`)` followed by a space or tab (list item), and a footnote
 * label `[^…]:`. MDX turns off indented code, so a fence indented four or more
 * spaces is still a fence and no indent limit applies. A backtick run followed
 * by another backtick on the line is inline code, not a fence (CommonMark).
 *
 * Over-approximates on purpose: there is no open/close state, so a fence line
 * inside another block (an outer ````md fence) still counts, as do fences in
 * `{/* *\/}` or HTML comments; an extra grammar only costs its load time. Not
 * handled: backslash escapes and character references in the info string.
 */
function scanFenceLangs(body: string, add: (lang: string) => void): void {
  if (!body.includes('```') && !body.includes('~~~')) return;
  const n = body.length;
  const bom = body.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (let start = bom; start < n; ) {
    // The line is [start, end); `next` is past its \n, \r\n or lone \r.
    let end = start;
    while (end < n) {
      const e = body.charCodeAt(end);
      if (e === 10 || e === 13) break;
      end++;
    }
    const next = body.charCodeAt(end) === 13 && body.charCodeAt(end + 1) === 10 ? end + 2 : end + 1;
    let i = start;
    // Container prefixes: indent, `>`, list markers, footnote labels.
    for (;;) {
      let c = body.charCodeAt(i);
      while (i < end && (c === 32 || c === 9 || c === 62)) c = body.charCodeAt(++i);
      if (i >= end) break;
      let j = i;
      if (c === 45 || c === 42 || c === 43) {
        j++; // - * +
      } else if (c >= 48 && c <= 57) {
        while (j < end && j - i < 9 && body.charCodeAt(j) >= 48 && body.charCodeAt(j) <= 57) j++;
        const d = body.charCodeAt(j);
        if (d !== 46 && d !== 41) break; // . )
        j++;
      } else if (c === 91 && body.charCodeAt(i + 1) === 94) {
        // [^label]:
        j = i + 2;
        while (j < end && body.charCodeAt(j) !== 93) j++;
        if (j + 1 >= end || body.charCodeAt(j + 1) !== 58) break;
        i = j + 2;
        continue;
      } else {
        break;
      }
      if (j >= end) break;
      const s = body.charCodeAt(j);
      if (s !== 32 && s !== 9) break;
      i = j + 1;
    }
    const f = body.charCodeAt(i);
    if (i < end && (f === 96 || f === 126)) {
      let j = i;
      while (j < end && body.charCodeAt(j) === f) j++;
      if (j - i >= 3) {
        while (j < end && (body.charCodeAt(j) === 32 || body.charCodeAt(j) === 9)) j++;
        let k = j;
        for (; k < end; k++) {
          const c = body.charCodeAt(k);
          if (c === 32 || c === 9 || c === 13) break;
        }
        let ok = k > j;
        // A backtick fence's info string cannot hold a backtick (else it is inline code).
        if (ok && f === 96) {
          for (let m = j; m < end; m++) {
            if (body.charCodeAt(m) === 96) {
              ok = false;
              break;
            }
          }
        }
        if (ok) add(body.slice(j, k).toLowerCase());
      }
    }
    start = next;
  }
}

/**
 * The shiki language set for a build: the {@link COMMON_LANGS} baseline plus any
 * additional languages found by scanning the page bodies' fenced code blocks
 * ({@link scanFenceLangs}: every fence form, including fences in blockquotes and
 * list items, longer fences, and a space before the language — #420).
 * This loads only this curated set (~a dozen-plus grammars) instead of eagerly
 * loading all 235 bundled languages (~4.3s) on the first highlight, while still
 * guaranteeing the common languages always work. Unknown/`text` fences are
 * dropped and fall back to plain text at highlight time. Fences matching a
 * user grammar (`shiki.langs`) or alias (`shiki.langAlias`) add that grammar,
 * or the bundled language the alias points at.
 */
export function collectUsedLangs(bodies: readonly string[], shiki?: ShikiThemes): ShikiLang[] {
  const user = resolveUserLangs(shiki).langs;
  const grammars = shiki?.langs ?? [];
  const seen = new Set<ShikiLang>();
  const out: ShikiLang[] = [];
  const add = (lang: string): void => {
    const target = user.get(lang) ?? (KNOWN_SHIKI_LANGS.has(lang) ? lang : undefined);
    if (target === undefined || seen.has(target)) return;
    if (typeof target === 'string') {
      seen.add(target);
      if (!SPECIAL_SHIKI_LANGS.has(target)) out.push(target);
      return;
    }
    // A grammar's embedded languages must load with it, or shiki rejects it.
    for (const dep of embeddedClosure(target, grammars)) {
      if (seen.has(dep)) continue;
      seen.add(dep);
      out.push(dep);
    }
  };

  // Always include the common documentation languages.
  for (const lang of COMMON_LANGS) add(lang);

  // Then any other language a fence actually uses (see scanFenceLangs).
  for (const body of bodies) scanFenceLangs(body, add);
  return out;
}

/**
 * A backslash escape (skipped), or a JSDoc inline tag. The name is the whole
 * run of letters and digits after the `@` (what follows it starts with any
 * other character), so a long name with no closing `}` is read once, not once
 * per way of splitting it.
 */
const INLINE_TAG = /\\[^\n]|\{@[a-zA-Z][a-zA-Z0-9]*(?:[^{}a-zA-Z0-9][^{}]*)?\}/g;

/**
 * Mark the JSDoc inline tags left in a page body (`{@link Foo}`, from a body
 * setu did not resolve) for {@link remarkInlineTags}. Left raw, MDX reads
 * `{@link Foo}` as a JS expression starting with `@`, which acorn rejects, and
 * the page is skipped.
 *
 * Each tag's braces become the placeholders `TAG_OPEN` and `TAG_CLOSE`
 * (private-use characters, so its text no longer looks like an expression to
 * MDX or to {@link escapeStrayBraces}); nothing else changes, so MDX reads the
 * rest of the page as written and alone decides what is code. The tree pass
 * then shows a tag that turned out to be prose as inline code
 * (`` `@link Foo` ``) and gives every other one its braces back — in a fenced
 * block (an `@example`), an inline code span, an attribute or a link, a tag is
 * the author's text and stays as written (#363). Private-use characters already
 * in the body are guarded first (see `guardTagPlaceholders`), and the YAML
 * frontmatter and a backslash-escaped `\{@link Foo}` are left as they are.
 */
export function preprocessJsdocInlineTags(source: string): string {
  const bodyStart = frontmatterLength(source);
  const body = guardTagPlaceholders(bodyStart ? source.slice(bodyStart) : source);
  const out = body.includes('{@')
    ? body.replace(INLINE_TAG, (m) => (m[0] === '\\' ? m : TAG_OPEN + m.slice(1, -1) + TAG_CLOSE))
    : body;
  return bodyStart ? source.slice(0, bodyStart) + out : out;
}

/** Leading YAML frontmatter (setu prepends it); every pre-pass keeps it verbatim. */
import { frontmatterLength } from './frontmatter';

/**
 * Backslash-escape stray `{` / `}` so MDX doesn't treat them as JS expression
 * delimiters. setu emits plain Markdown plus `<Callout>` JSX elements — it never
 * emits real MDX `{expression}`s — but JSDoc content is full of literal braces
 * (`{namepath}` in `@see`, Mongo-style `{$gt: 1}` operators, object literals in
 * descriptions). Left raw, a single `{...}` aborts the whole page compile
 * ("Could not parse expression with acorn" / "Unexpected lazy line in
 * expression in container").
 *
 * Braces inside code and the YAML frontmatter are left untouched — MDX doesn't
 * parse expressions there, and escaping would leak visible backslashes. Code is
 * what the shared `mdxCodeRanges` scanner (utils) finds: fenced blocks, read
 * the way MDX reads them (a ```` fence around ``` lines is one block, #372),
 * inline code spans and MDX JSX tags. Run this AFTER
 * {@link preprocessJsdocInlineTags}: the tags it marks hold no braces any more,
 * so none of theirs is escaped, and a backslash-escaped `\{@link}` it left as
 * written gets its `}` escaped (it then shows as literal text).
 *
 * The JSX tags protect braces inside an attribute value — setu emits
 * signatures as `<MemberHeading sig="fn(): { x: T }" />` / `<Signature
 * code="…" />`, whose object-type braces are a literal string, not an MDX
 * expression (a README `<img alt='{x}'>` likewise). A bare `a < b` in prose is
 * no tag, and nor is a backslash-escaped `\<Foo bar="{x}">`: that's the literal
 * text setu writes for a non-markup tag in prose, so its braces are prose
 * braces and get escaped. A backslash escape in prose is left as it is, so an
 * author's `\{x\}` stays put.
 *
 * A code span follows CommonMark: it cannot cross a blank line (or another
 * line that ends the paragraph). This matters on a big aggregated page (e.g.
 * Globals): a single unbalanced backtick in one doc comment must not pair with
 * a far-away backtick in another, swallowing everything between as "code" and
 * leaving its braces un-escaped — MDX, which stops a code span at the blank
 * line, would then read those braces as a JS expression and abort the page
 * (issue #333, dwv `splitKeyValueString`). So a stray backtick that has no
 * equal-length partner in its paragraph is left literal, and the braces around
 * it are escaped like any other prose.
 *
 * The empty comment expressions {@link stripHtmlComments} leaves — `{/**\/}`
 * where a comment stood, and one wrapping a single newline (`{/*`, the newline,
 * then any quote markers or indentation and `*\/}`) for each line break of a
 * comment inside a paragraph — become empty expressions, `{}` and `{`, the
 * newline and its prefix, `}`. Neither renders, but a comment expression keeps
 * its `/**\/` as the node's value, and an image's alt is its label's text,
 * expressions included (`![a <!-- x --> b](p.png)` had the alt `a /**\/ b`); an
 * empty one has no text. Only in prose: a `{/**\/}` in code is the user's own
 * text.
 */
export function escapeStrayBraces(source: string): string {
  // Keep leading YAML frontmatter verbatim (braces there are YAML, not MDX).
  const bodyStart = frontmatterLength(source);
  const body = bodyStart ? source.slice(bodyStart) : source;
  if (!body.includes('{') && !body.includes('}')) return source;
  const out = mapProse(body, mdxCodeRanges(body).code, (prose) =>
    prose.replace(
      PROSE_BRACE,
      (m, placeholder: string | undefined, gap: string | undefined, brace: string | undefined) =>
        placeholder ? `{${gap ?? ''}}` : brace ? `\\${brace}` : m
    )
  );
  return bodyStart ? source.slice(0, bodyStart) + out : out;
}

/**
 * In prose: a backslash escape (left as it is), a comment placeholder (group
 * 1, the newline and prefix it wraps in group 2), or a lone brace (group 3).
 */
const PROSE_BRACE = /\\[^\n]|(\{\/\*(\n[ \t>]*)?\*\/\})|([{}])/g;

/**
 * `body` with each stretch outside the sorted, disjoint `code` ranges passed
 * through `rewrite`, and the code copied as it is.
 */
function mapProse(
  body: string,
  code: readonly TextRange[],
  rewrite: (prose: string) => string
): string {
  if (code.length === 0) return rewrite(body);
  const parts: string[] = [];
  let cursor = 0;
  for (const r of code) {
    if (r.start > cursor) parts.push(rewrite(body.slice(cursor, r.start)));
    parts.push(body.slice(r.start, r.end));
    cursor = r.end;
  }
  if (cursor < body.length) parts.push(rewrite(body.slice(cursor)));
  return parts.join('');
}

/**
 * Neutralize prose lines that MDX would read as ES module statements (issue
 * #347). MDX's ESM construct claims any flow-level line that starts at column 0
 * with `import` or `export` followed by whitespace — so a doc comment whose
 * description begins "import these functions to your own project." is handed
 * to acorn as JavaScript, which rejects it ("Could not parse import/exports
 * with acorn") and the whole page is skipped. setu never emits real ESM (its
 * only JSX is the capitalized component tags), so every such line in a page
 * body is prose.
 *
 * The keyword's first letter becomes a numeric character reference
 * (`&#x69;mport` / `&#x65;xport`). A backslash is not an option — CommonMark only
 * escapes ASCII punctuation, so `\import` would render a literal backslash —
 * whereas MDX's tokenizer sees `&`, never starts the ESM construct, and the
 * reference decodes back to the plain letter in the rendered text. Lines inside
 * code — fenced code blocks (read the way MDX reads them, #372), inline code
 * spans and MDX JSX tags, as the shared `mdxCodeRanges` scanner (utils) finds
 * them — and the YAML frontmatter are left untouched (a real `import x from
 * 'y'` in an `@example` must stay code). Only column-0 lines are touched — an indented line is never ESM — and
 * words that merely start with the keyword (`important`, `imports`) don't match
 * because the keyword must be followed by whitespace. A column-0 lazy
 * continuation line ("Use it.\nimport it anywhere.") is also rewritten: it isn't
 * ESM, but a flow line right after a JSX element is, and telling the two apart
 * needs a block parser; the reference decodes to the same letter either way,
 * so the over-escape is invisible.
 * The `.md` companion is written from the original body, so it never sees the
 * reference.
 */
export function escapeEsmLookalikes(source: string): string {
  // Keep leading YAML frontmatter verbatim.
  const bodyStart = frontmatterLength(source);
  const body = bodyStart ? source.slice(bodyStart) : source;
  const keyword = /^(import|export)(?=\s)/gm;
  let m = keyword.exec(body);
  if (m === null) return source;
  const code = mdxCodeRanges(body).code;
  const parts: string[] = [];
  let cursor = 0;
  // Code ranges are sorted and the matches come in order: one pointer serves.
  let c = 0;
  for (; m !== null; m = keyword.exec(body)) {
    while (c < code.length && code[c].end <= m.index) c++;
    if (c < code.length && code[c].start <= m.index) {
      // Inside code: resume after it.
      keyword.lastIndex = Math.max(code[c].end, m.index + 1);
      continue;
    }
    parts.push(body.slice(cursor, m.index), `&#x${m[1].charCodeAt(0).toString(16)};`);
    cursor = m.index + 1;
  }
  parts.push(body.slice(cursor));
  const out = parts.join('');
  return bodyStart ? source.slice(0, bodyStart) + out : out;
}

/**
 * The HTML comments of a page body, with offsets into `source` itself. The YAML
 * frontmatter is skipped — a `<!--` in a YAML string is YAML, not a comment.
 * `render()` computes this once per page and hands it to every pass that needs
 * it ({@link stripHtmlComments}, {@link findStrayBackticks}, the search-text
 * extractors in `html.ts`); each also accepts a call without it.
 */
export function pageCommentRanges(source: string): HtmlCommentRange[] {
  const bodyStart = frontmatterLength(source);
  if (bodyStart === 0) return htmlCommentRanges(source);
  return htmlCommentRanges(source.slice(bodyStart)).map((c) => ({
    ...c,
    start: c.start + bodyStart,
    end: c.end + bodyStart,
  }));
}

/**
 * Remove HTML comments (`<!-- … -->`) from prose. MDX has no HTML-comment
 * syntax — its JSX tokenizer sees `<` + `!`, rejects it ("Unexpected character
 * `!` … to create a comment in MDX, use `{/* text *\/}`") and the whole page is
 * skipped. Comments are everywhere in real Markdown — README badge blocks,
 * all-contributors `START`/`END` markers, notes left in tutorials and doc
 * comments — and a single one loses the page (a README one loses the site's
 * home page). setu drops comments while lowering prose (its `dropComments`),
 * so this pass is the safety net for any body that still holds one.
 *
 * The comment's text is dropped (so a `*\/` inside it needs no escaping) and an
 * empty MDX comment expression, `{/**\/}`, stands where it was: it renders to
 * nothing, but unlike nothing at all it keeps the comment's place — a list item
 * holding only a comment keeps its marker followed by content (a bare `- ` or
 * `1. ` after a paragraph line can't interrupt it, so the list would fold into
 * the paragraph or a setext heading), the inline syntax on either side doesn't
 * join (`` `a`<!-- x -->`b` `` stays two code spans, `[a]<!-- -->[b]` two
 * references), and the `<!-- -->` idiom between two lists still separates
 * them. Right after a bare URL an empty JSX fragment, `<></>`, comes first: a
 * GFM autolink literal would take the placeholder as more of its URL, and runs
 * only up to a `<` — where the comment's own `<` ends it on GitHub. The
 * newlines are kept, outside the expression, so later line numbers (and
 * `codeFrame`) stay exact, which decides what a comment spanning lines leaves
 * behind:
 *   - one that starts a line (an HTML block in CommonMark) leaves the
 *     placeholder and then its other lines blank — ending the paragraph
 *     before it, as CommonMark's HTML block does (a list item that continues
 *     after one turns loose: its blank lines separate the item's blocks);
 *   - one inside a paragraph or list item must not leave a blank line, which
 *     would split the paragraph (or the list) in two where CommonMark keeps
 *     one. Each of its newlines becomes an empty MDX comment expression
 *     wrapping that newline (`{/*`, newline, `*\/}`), chained, so a three-line
 *     comment leaves `text {/*` / `*\/}{/*` / `*\/} more`. No line is blank,
 *     nothing renders, and the line count is unchanged (one expression cannot
 *     hold the whole comment: it may not span a blank line). Any quote
 *     marker or indentation that opened a continuation line is kept inside its
 *     expression. {@link escapeStrayBraces} empties both forms, so the
 *     expression has no text for an image's alt to pick up.
 * "Starts a line" is judged on the output: a comment after only quote or list
 * markers and whitespace — or after an earlier comment on its line that was
 * dropped — takes the first form, since a multi-line expression there would
 * open an MDX flow expression, which rejects a lazy continuation line in a
 * list item (the one-line placeholder is complete on its line).
 *
 * What counts as a comment is decided by the shared, code-aware
 * `htmlCommentRanges` (utils), the same scanner setu uses: fenced code blocks
 * (line-anchored, closed only by a long-enough run of the same character),
 * inline code spans, MDX JSX tags, link/image destinations and titles, a
 * backslash-escaped `\<!--` and the YAML frontmatter are left untouched — an
 * `<!-- -->` in an HTML `@example` stays code. A comment that starts a line
 * runs to the first `-->` even across code blocks (commenting out a section);
 * one inside a paragraph cannot cross a line that ends the paragraph.
 *
 * An opener with no valid `-->` is not a comment: it becomes `\<!--`, so it
 * renders as the literal text the author typed and the rest of the page stays
 * visible (a browser would hide everything after it). A stray `-->` needs
 * nothing — `>` is not special to MDX. The `.md` companion is written from the
 * original body, so it keeps any comment this pass dropped; the search index
 * drops them too (see `extractSearchText`).
 */
export function stripHtmlComments(
  source: string,
  comments: readonly HtmlCommentRange[] = pageCommentRanges(source)
): string {
  // Only the comment's characters go; its newlines stay, so every later line
  // keeps its number and an MDX error position still maps onto the page body
  // (`codeFrame` relies on the pre-passes preserving line counts).
  if (comments.length === 0) return source;
  let out = '';
  // The output since its last newline: what precedes the next comment on its line.
  let line = '';
  const append = (text: string): void => {
    out += text;
    const nl = text.lastIndexOf('\n');
    line = nl === -1 ? line + text : text.slice(nl + 1);
  };
  let cursor = 0;
  for (const c of comments) {
    const before = source.slice(cursor, c.start);
    append(before);
    cursor = c.end;
    if (!c.closed) {
      append('\\<!--');
      continue;
    }
    // Glued to a bare URL, the placeholder would be read as more of the URL
    // (GFM autolink literals run up to whitespace or `<`): an empty fragment
    // goes first, ending the link where the comment's `<` ends it on GitHub.
    // (Only the text since the previous comment can hold one: a URL before
    // that comment was ended there.)
    if (endsInAutolink(before)) append(EMPTY_FRAGMENT);
    const lines = source.slice(c.start, c.end).split('\n');
    if (lines.length === 1) {
      append(EMPTY_COMMENT);
    } else if (LINE_START.test(line.split(EMPTY_COMMENT).join(''))) {
      // A placeholder, then its other lines left blank, as CommonMark's HTML
      // block leaves them — each keeping its quote markers (up to the opening
      // line's depth, so a blank `> >` can't open an empty inner quote) and
      // indentation, so the blockquote or list item the comment sits in
      // carries on past it, text after the `-->` included.
      const depth = quoteDepth(line);
      append(
        EMPTY_COMMENT +
          lines
            .slice(1)
            .map((l) => '\n' + continuationPrefix(l, depth))
            .join('')
      );
    } else {
      // Inline: one empty comment expression per newline, so no line is blank.
      append(
        lines
          .slice(1)
          .map((l) => `{/*\n${CONTINUATION_PREFIX.exec(l)![0]}*/}`)
          .join('')
      );
    }
  }
  append(source.slice(cursor));
  return out;
}

/**
 * What {@link stripHtmlComments} leaves where a comment's first line stood: a
 * marker {@link escapeStrayBraces} tells from a user's literal `{}` (which it
 * escapes) and empties to `{}`.
 */
const EMPTY_COMMENT = '{/**/}';
/** An empty JSX fragment: renders nothing, and its `<` ends an autolink literal. */
const EMPTY_FRAGMENT = '<></>';

/**
 * Whether `text` ends in a GFM autolink literal (`https://…`, `www.…`): its
 * last run without whitespace or `<` holds a protocol or `www.`. Linear — a
 * regex tried at every protocol in a long run would rescan the run each time.
 */
function endsInAutolink(text: string): boolean {
  let i = text.length;
  while (i > 0 && !/[\s<]/.test(text[i - 1])) i--;
  return /https?:\/\/|www\./i.test(text.slice(i));
}

/** Text that may precede a line-starting (block) comment: quote/list markers and whitespace. */
const LINE_START = /^(?:[ \t]{0,3}>[ \t]?)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?$/;
/** The quote markers and indentation opening a continuation line. */
const CONTINUATION_PREFIX = /^(?:[ \t]{0,3}>[ \t]?)*[ \t]*/;
/** One blockquote marker, with the indentation before it and the space after. */
const QUOTE_MARKER = /[ \t]{0,3}>[ \t]?/y;

/** The number of blockquote markers opening `text`. */
function quoteDepth(text: string): number {
  let depth = 0;
  QUOTE_MARKER.lastIndex = 0;
  while (QUOTE_MARKER.test(text)) depth++;
  return depth;
}

/**
 * The quote markers and indentation opening `text` (see
 * {@link CONTINUATION_PREFIX}), or, when it is quoted deeper than `depth`, just
 * its first `depth` quote markers.
 */
function continuationPrefix(text: string, depth: number): string {
  if (quoteDepth(text) <= depth) return CONTINUATION_PREFIX.exec(text)![0];
  QUOTE_MARKER.lastIndex = 0;
  for (let i = 0; i < depth; i++) QUOTE_MARKER.test(text);
  return text.slice(0, QUOTE_MARKER.lastIndex);
}

/** A backtick run that opened no inline-code span — i.e. an unbalanced backtick. */
export interface StrayBacktick {
  /** 1-based source line of the stray backtick run. */
  line: number;
  /** 1-based source column of the stray backtick run. */
  column: number;
  /** The full source line containing it (for a one-line snippet). */
  lineText: string;
}

/**
 * Find inline-code backtick runs that never get a matching closer before the
 * next blank line — i.e. **unbalanced** backticks. {@link escapeStrayBraces} now
 * leaves these literal (so they no longer break the page), but an unclosed
 * `` `code` `` span is almost always an authoring slip, so the bridge surfaces
 * them as a non-fatal warning. Reads code like `escapeStrayBraces`, through the
 * shared `mdxCodeRanges` scanner (utils): fenced code blocks (read the way MDX
 * reads them, #372), JSX tags and the YAML frontmatter are skipped (their
 * backticks are legitimate), balanced spans are consumed, and whatever backtick
 * run is left over is stray. Comments are blanked out first (same ranges
 * {@link stripHtmlComments} drops), so a backtick inside one is neither
 * reported nor paired with one outside. Positions are 1-based, against the
 * same `source` the `.md`/snippets use.
 */
export function findStrayBackticks(
  source: string,
  comments: readonly HtmlCommentRange[] = pageCommentRanges(source)
): StrayBacktick[] {
  const out: StrayBacktick[] = [];
  if (!source.includes('`')) return out;
  // Skip leading YAML frontmatter (backticks there aren't MDX inline code).
  const bodyStart = frontmatterLength(source);
  // Scan a copy with every comment blanked out (same length, same line
  // breaks): the compiled page holds no comments, so a backtick inside one must
  // neither pair with a real one outside nor be reported itself. Positions and
  // line text are read from `source` — the mask keeps every offset.
  const masked = maskHtmlComments(source, comments);
  const { strayTicks } = mdxCodeRanges(bodyStart ? masked.slice(bodyStart) : masked);
  // One forward pass over the newlines for all the strays (they come in order).
  // `lineEnd` (the newline ending the current line, -1 on the last line) is
  // looked up once per line, not once per stray: many strays on one long line
  // would otherwise rescan the rest of that line for each of them.
  let line = 1;
  let lineStart = 0;
  let lineEnd = source.indexOf('\n');
  for (const tick of strayTicks) {
    const idx = tick.start + bodyStart;
    while (lineEnd !== -1 && lineEnd < idx) {
      line++;
      lineStart = lineEnd + 1;
      lineEnd = source.indexOf('\n', lineStart);
    }
    out.push({
      line,
      column: idx - lineStart + 1,
      lineText: source.slice(lineStart, lineEnd === -1 ? source.length : lineEnd),
    });
  }
  return out;
}

/** Minimal hast shape — enough to walk headings without pulling in @types/hast. */
interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** Concatenate the visible text of a hast node (recursively). */
function hastText(node: HastNode): string {
  if (node.type === 'text') return node.value ?? '';
  if (!node.children) return '';
  return node.children.map(hastText).join('');
}

/**
 * Assign slugified `id`s to heading elements so the rendered anchors line up
 * 1:1 with the TOC entries setu emitted. This MIRRORS setu's `extractHeadings`
 * exactly: same `slugifyHeading`, same per-page registry, same top-level
 * h2..h6 walk in document order — that identical sequence is what keeps the
 * duplicate-dedup numbering (`-1`, `-2`, …) in sync, so every `#id` the TOC
 * links to resolves to a real element.
 *
 * h1 handling mirrors setu's adaptive rule (see `extractHeadings`): we first
 * count the page's h1s. A lone h1 is the page title — kept out of the TOC, so
 * it gets a standalone slug that does NOT touch the shared registry and the
 * h2..h6 numbering stays identical to setu's. But two or more h1s means the
 * author uses h1 as section structure, so they join the registry like any other
 * heading — exactly as setu does. Headings that already carry an explicit `id`
 * are left untouched.
 */
function rehypeSlugHeadings() {
  return (tree: HastNode): void => {
    let h1Count = 0;
    for (const node of tree.children ?? []) {
      if (node.type === 'element' && node.tagName === 'h1') h1Count++;
    }
    const includeH1 = h1Count >= 2;

    const registry = new Map<string, number>();
    for (const node of tree.children ?? []) {
      if (node.type !== 'element' || !node.tagName) continue;
      const match = /^h([1-6])$/.exec(node.tagName);
      if (!match) continue;
      const props = node.properties ?? (node.properties = {});
      if (typeof props.id === 'string' && props.id) continue;
      const text = hastText(node).trim();
      if (!text) continue;
      const depth = Number(match[1]);
      props.id = depth === 1 && !includeH1 ? slugifyHeading(text) : slugifyHeading(text, registry);
    }
  };
}

/**
 * Lower-case the `language-*` class of fenced code blocks shiki knows (#415).
 * rehype-shiki matches the class against the loaded languages case-sensitively,
 * so ```JS / ~~~TS / ```C# would fall back to plain text even though
 * `collectUsedLangs` loaded `js` / `ts` / `c#`. Aliases need no mapping — shiki
 * resolves `c#` → csharp itself. User fence names (`shiki.langs` aliases,
 * `shiki.langAlias` keys) are rewritten to their language id here instead of
 * passing `langAlias` to shiki: rehype-shiki shares one process-wide
 * highlighter, which only takes aliases when it's first created. Unknown
 * languages are left as written (plain text, as before). Only the hast is
 * touched; the `.md` info string is not.
 */
function rehypeNormalizeCodeLang(user?: Map<string, string>) {
  const prefix = 'language-';
  const walk = (node: HastNode): void => {
    if (node.type === 'element' && node.tagName === 'pre') {
      const code = node.children?.find((c) => c.type === 'element' && c.tagName === 'code');
      const classes = code?.properties?.className;
      if (code?.properties && Array.isArray(classes)) {
        code.properties.className = classes.map((c: unknown) => {
          if (typeof c !== 'string' || !c.startsWith(prefix)) return c;
          const lower = c.slice(prefix.length).toLowerCase();
          // user names first: aliases are rewritten to the id shiki knows
          const id = user?.get(lower) ?? (KNOWN_SHIKI_LANGS.has(lower) ? lower : undefined);
          return id ? prefix + id : c;
        });
      }
      return;
    }
    for (const child of node.children ?? []) walk(child);
  };
  return (tree: HastNode): void => walk(tree);
}

export async function compileMdxToComponent(
  source: string,
  components: MdxComponentMap,
  shiki: ShikiThemes,
  langs: readonly ShikiLang[],
  comments?: readonly HtmlCommentRange[]
): Promise<CompiledMdx> {
  // `comments`: the page's HTML-comment ranges when the caller already has them
  // (`render()` computes them once per page; see `pageCommentRanges`).
  // Pre-passes, in order: HTML comments dropped, the braces of each `{@tag}` →
  // placeholders (remarkInlineTags below shows a prose tag as inline code and
  // gives the others their braces back), ESM look-alike prose lines → character
  // references (issue #347), then stray-brace escaping. Comments go first so no
  // later pass sees their (unrendered) contents — a backtick inside one can't
  // pair with a real code span — and so a line left starting with
  // `import`/`export` by a dropped leading comment is still neutralized. The
  // ESM pass runs before the brace pass only so each sees the same code-span
  // boundaries; neither produces input for the other. The brace pass also
  // empties the comment placeholders (`{/**/}` → `{}`), so none of a comment's
  // text reaches an image's alt.
  const cleaned = escapeStrayBraces(
    escapeEsmLookalikes(preprocessJsdocInlineTags(stripHtmlComments(source, comments)))
  );
  // The MDX `evaluate` runtime types target the React jsx-runtime signature;
  // Preact's runtime is shape-compatible at runtime but the structural types
  // diverge enough that we use `unknown` plus a cast at the call site.
  const mod = await evaluate(cleaned, {
    jsx: jsx as never,
    jsxs: jsxs as never,
    Fragment: Fragment as never,
    development: false,
    // No provider: we pass components directly to MDXContent below.
    useMDXComponents: undefined,
    // Setu prepends YAML frontmatter to the body string. Without remarkFrontmatter,
    // MDX parses the `---` lines as thematic breaks and the YAML keys as
    // paragraph text, leaking raw frontmatter into the rendered output. remarkGfm
    // adds tables / strikethrough / task-lists / autolinks — common in README and
    // tutorial Markdown, and rendered by rang's MDX component map.
    // remarkLiteralExpressions runs first among the tree passes: whatever the
    // pre-passes above did not escape, a `{…}` in the page text, an attribute
    // written `a={…}` or an `import`/`export` block shows as the text it was
    // written as (setu emits none of them; its tags take string attributes).
    // remarkInlineTags then turns the tag placeholders back into text, on the
    // tree MDX parsed (see preprocessJsdocInlineTags).
    remarkPlugins: [remarkLiteralExpressions, remarkInlineTags, remarkFrontmatter, remarkGfm],
    // Syntax highlighting at compile time. Shiki keeps render() pure (it loads
    // grammars/themes from bundled JS — no fs, no network) while emitting
    // meaningful SSR HTML. Dual themes encode both palettes into CSS variables:
    // light colors apply inline; `[data-theme="dark"]` CSS (see css.ts /
    // tailwind.css base layer) swaps to the `--shiki-dark*` vars, staying in
    // sync with the theme toggle. Unknown / langless fences fall back to plain
    // text so an unrecognised `@example` language never throws mid-render.
    //
    // `langs` is the curated set of languages the site actually uses (see
    // `collectUsedLangs`). Without it, rehype-shiki eagerly loads ALL 235
    // bundled grammars on the first highlight — ~4.3s, the dominant cost of the
    // render stage. Passing only the used languages collapses that to ~150ms
    // with zero fidelity loss: every fence in use is still highlighted, and
    // unknown ones fall back to plain text via `fallbackLanguage` as before.
    rehypePlugins: [
      // Heading ids first, so they're set before Shiki rewrites code subtrees
      // (headings carry no code, but order keeps the pass independent).
      rehypeSlugHeadings,
      // Before Shiki: its language lookup is case-sensitive (#415).
      [rehypeNormalizeCodeLang, userLangIds(shiki)],
      [
        rehypeShiki,
        {
          themes: { light: shiki.light, dark: shiki.dark },
          defaultColor: 'light',
          defaultLanguage: 'text',
          fallbackLanguage: 'text',
          // User grammars are plain objects; shiki validates them on load.
          langs: [...langs] as never[],
        },
      ],
    ],
  });

  const MDXContent = mod.default as AnyComponent;

  function Wrapped() {
    return h(MDXContent, { components });
  }
  (Wrapped as { displayName?: string }).displayName = 'MDXContent';

  return { Component: Wrapped as AnyComponent };
}

/**
 * A shiki highlighter for member/function **signatures**, rendered inline in the
 * heading (rang's `MemberHeading` / `Signature` read it via context). Separate
 * from rehype-shiki's code-fence highlighting: `structure: 'inline'` drops the
 * `<pre>`/`<code>`/line wrappers so the result is just the coloured token
 * `<span>`s, which rang wraps in its own `<code>`. Dual themes encode both
 * palettes (light inline, dark via `--shiki-dark`), staying in sync with the
 * toggle exactly like the code fences. TypeScript is the one grammar loaded, so
 * creation is cheap. Stays pure — shiki loads grammars/themes from bundled JS.
 */
export async function createSignatureHighlighter(
  shiki: ShikiThemes
): Promise<SignatureHighlighter> {
  const highlighter = await createHighlighter({
    themes: [shiki.light, shiki.dark],
    langs: ['ts'],
  });
  return (code: string): string => {
    // `structure: 'classic'` keeps a `<span class="line">` per line WITH its
    // leading whitespace — unlike `'inline'`, which trims each line's indent and
    // turns the wrap into `<br>`s. A wide signature wraps onto tab-indented lines
    // (setu's `formatCallable`), so we need that indentation preserved. We then
    // strip shiki's outer `<pre>`/`<code>` wrapper (we don't want a code-block
    // card or its background) and let rang's `<code class="shiki-inline">` host
    // the line spans (`white-space: pre-wrap`, `tab-size: 2`).
    const options = {
      lang: 'ts',
      themes: { light: shiki.light, dark: shiki.dark },
      defaultColor: 'light',
      structure: 'classic' as const,
    };
    // Wrap each parameter (`name: type`) in a `sig-param` span so CSS can render
    // it slightly smaller than the function name. Best-effort + fail-safe: if the
    // decorations don't apply (odd signature, shiki rejects a range), highlight
    // without them rather than dropping the signature.
    const decorations = signatureParamRanges(code).map((r) => ({
      start: r.start,
      end: r.end,
      properties: { class: 'sig-param' },
    }));
    let html: string;
    try {
      html = highlighter.codeToHtml(
        code,
        decorations.length > 0 ? { ...options, decorations } : options
      );
    } catch {
      html = highlighter.codeToHtml(code, options);
    }
    return unwrapShikiBlock(html);
  };
}

/**
 * Strip shiki's outer `<pre …><code …>` … `</code></pre>` wrapper, returning just
 * the inner `<span class="line">` markup. The signature is hosted inline by rang's
 * own `<code>`, so the `<pre>` (and its background) is unwanted.
 */
function unwrapShikiBlock(html: string): string {
  const start = html.indexOf('<code');
  const open = start >= 0 ? html.indexOf('>', start) : -1;
  const end = html.lastIndexOf('</code>');
  if (open < 0 || end < 0 || end <= open) return html;
  return html.slice(open + 1, end);
}

/**
 * Character ranges of each parameter (`name: type`) inside a callable signature
 * — drives the `sig-param` decoration that renders params a touch smaller than
 * the function name. Best-effort and fail-safe: anything ambiguous (no parens,
 * unbalanced nesting) yields `[]`, so the signature simply renders without the
 * size tweak. Matching the outer `)` balances on parens only, so a function-type
 * param (`cb: (x) => y`) is handled; the comma split tracks `()[]{}<>` nesting
 * (skipping the `>` in `=>`) so `Map<K, V>` / tuples stay one parameter.
 */
export function signatureParamRanges(code: string): { start: number; end: number }[] {
  const open = code.indexOf('(');
  if (open < 0) return [];
  let parenDepth = 0;
  let close = -1;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '(') parenDepth++;
    else if (code[i] === ')' && --parenDepth === 0) {
      close = i;
      break;
    }
  }
  if (close < 0 || close <= open + 1) return [];

  const ranges: { start: number; end: number }[] = [];
  const pushSeg = (from: number, to: number): void => {
    let s = from;
    let e = to;
    while (s < e && /\s/.test(code[s])) s++;
    while (e > s && /\s/.test(code[e - 1])) e--;
    if (e > s) ranges.push({ start: s, end: e });
  };
  let depth = 0;
  let segStart = open + 1;
  for (let i = open + 1; i < close; i++) {
    const c = code[i];
    if (c === '(' || c === '[' || c === '{' || c === '<') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === '>' && code[i - 1] !== '=') depth--;
    else if (c === ',' && depth === 0) {
      pushSeg(segStart, i);
      segStart = i + 1;
    }
  }
  pushSeg(segStart, close);
  // Nesting didn't balance → don't trust the split.
  return depth === 0 ? ranges : [];
}
