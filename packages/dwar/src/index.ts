/**
 * @clean-jsdoc-theme/dwar
 *
 * Renders a SiteManifest into HTML/CSS/JS files (Preact + MDX + utility CSS +
 * esbuild islands).
 *
 * `render()` is pure: it returns an in-memory RenderResult. Callers write the
 * files themselves.
 */

import { cpus } from 'node:os';
import { h, Fragment } from 'preact';
import type { ComponentChildren, VNode } from 'preact';
import { render as renderToString } from 'preact-render-to-string';
import {
  defaultMdxComponents,
  CodeViewer,
  CopyPageButton,
  PageNav,
  HeaderSlotContext,
  LanguageProvider,
  createI18n,
} from '@clean-jsdoc-theme/rang';
import type { PageNavLink, SignatureHighlighter } from '@clean-jsdoc-theme/rang';
import { siteNameText, slugPath, withBase } from '@clean-jsdoc-theme/utils';
import { BasePathContext, InlineSvgContext, SignatureHighlightContext } from '@clean-jsdoc-theme/rang';
import type {
  OutputFile,
  Page,
  RenderError,
  RenderLocale,
  RenderOptions,
  RenderResult,
  RenderWarning,
  SearchEntry,
  SiteManifest,
  SiteName,
  IslandName,
  NavNode,
  CopyPageAction,
  MetaTag,
  ScrollbarMode,
  HtmlCommentRange,
} from '@clean-jsdoc-theme/utils';

import {
  collectUsedLangs,
  compileMdxToComponent,
  createSignatureHighlighter,
  findStrayBackticks,
  pageCommentRanges,
  type MdxComponentMap,
  type ShikiLang,
  type ShikiThemes,
} from './mdx';
import { SsrLayout, renderIsland, type IslandRecord } from './layout';
import {
  renderHtmlDocument,
  htmlPathFor,
  mdPathFor,
  extractExcerpt,
  extractSearchText,
} from './html';
import { bundleIslands, ALL_ISLANDS } from './islands-bundle';
import { buildCss } from './css';
import { buildSitemapXml } from './sitemap';
import { buildLlmsTxt } from './llms-txt';
import { prefixRootRelativeUrls } from './md-base-path';

/**
 * Injected from package.json at build time (see tsdown.config.ts `define`). The
 * `typeof` guard keeps it safe under vitest, which doesn't apply the define.
 */
declare const __PKG_VERSION__: string | undefined;
export const DWAR_PACKAGE_VERSION =
  typeof __PKG_VERSION__ === 'string' ? __PKG_VERSION__ : '0.0.0-dev';

function mergeMdxComponents(override?: Record<string, unknown>): MdxComponentMap {
  if (!override) return { ...defaultMdxComponents };
  // ComponentOverrides.mdxComponents is typed `ComponentType<any>`; the cast is safe.
  return { ...defaultMdxComponents, ...(override as MdxComponentMap) };
}

/** A positioned thrown error (e.g. MDX's `VFileMessage`) carries a numeric line. */
interface PositionedError {
  line: number;
  column?: number;
}

/**
 * Narrow a thrown value to one carrying a numeric `line` (MDX compile failures
 * throw a `VFileMessage`, whose `.line`/`.column` point at the source position).
 * Other failures have no position and fall through to a bare slug + message.
 */
function isPositionedError(err: unknown): err is PositionedError {
  return typeof (err as { line?: unknown }).line === 'number';
}

/**
 * A small numbered code-frame around `line` in `body`, for locating a render
 * failure on a large aggregated page (e.g. Globals). Emits the `context` lines
 * on either side of `line`, each with a right-aligned 1-based gutter and ` | `,
 * and — when `column` is known — a caret row under the offending line aligned to
 * it. The line is exact (the MDX pre-passes preserve line counts); the caret
 * column is best-effort (earlier same-line escapes may shift it). See issue #333.
 */
export function codeFrame(body: string, line: number, column?: number, context = 2): string {
  const lines = body.split('\n');
  const start = Math.max(1, line - context);
  const end = Math.min(lines.length, line + context);
  const gutterWidth = String(end).length;
  const out: string[] = [];
  for (let n = start; n <= end; n++) {
    out.push(`${String(n).padStart(gutterWidth)} | ${lines[n - 1] ?? ''}`);
    if (n === line && typeof column === 'number' && column >= 1) {
      // Caret aligned under `column`, beneath an empty gutter of the same width.
      out.push(`${' '.repeat(gutterWidth)} | ${' '.repeat(column - 1)}^`);
    }
  }
  return out.join('\n');
}

/** Cap per-page backtick warnings so a pathological page can't flood the log. */
const MAX_BACKTICK_WARNINGS_PER_PAGE = 10;

/**
 * Turn a page body's unbalanced backticks (see {@link findStrayBackticks}) into
 * non-fatal {@link RenderWarning}s with a one-line code-frame each. Capped per
 * page; the overflow is summarized in a final entry so the count stays honest.
 */
function collectBacktickWarnings(
  slug: string,
  body: string,
  comments: readonly HtmlCommentRange[]
): RenderWarning[] {
  const stray = findStrayBackticks(body, comments);
  if (stray.length === 0) return [];
  const shown = stray.slice(0, MAX_BACKTICK_WARNINGS_PER_PAGE);
  const warnings: RenderWarning[] = shown.map((s) => ({
    slug,
    message:
      'unbalanced inline-code backtick (no matching closing backtick before the next ' +
      'blank line) — it renders literally; likely a missing closing backtick.',
    line: s.line,
    column: s.column,
    snippet: codeFrame(body, s.line, s.column, 1),
  }));
  if (stray.length > shown.length) {
    warnings.push({
      slug,
      message: `… and ${stray.length - shown.length} more unbalanced backtick(s) on this page.`,
    });
  }
  return warnings;
}

/**
 * Bounded-concurrency `map`: runs `fn` over `items` with at most `limit` tasks
 * in flight, and returns results in the SAME order as `items` (result[i] for
 * items[i]) regardless of which task settles first. Dependency-free worker-pool:
 * `limit` workers race to pull the next index off a shared cursor, so a slow
 * page never blocks faster ones, but each result is written to its own slot.
 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    // Each worker grabs the next unclaimed index until the queue is drained.
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index], index);
    }
  };
  const workerCount = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

/**
 * Build a page's URL in a given locale for the language switcher: the default
 * locale is unprefixed (`<siteBase>/<slug>`), others nest under `/<code>`
 * (`<siteBase>/<code>/<slug>`). `slug` may be `''` (the home page).
 */
function localeHref(siteBase: string, code: string, defaultLocale: string, slug: string): string {
  const seg = code === defaultLocale ? '' : '/' + code;
  const path = slug ? `${seg}${slugPath(slug)}` : seg || '/';
  return withBase(siteBase, path);
}

/** A page's adjacent pages in sidebar reading order, for the prev/next pager. */
interface PageNeighbors {
  prev?: PageNavLink;
  next?: PageNavLink;
}

/** Max length of a neighbor-card description before it's truncated. */
const PAGE_NAV_DESC_MAX = 100;

/**
 * The source section: the "Source Files" index (slug `source`) and its per-file
 * viewer pages (`source/<path>`). Documentation chrome (copy-page, the prev/next
 * pager) excludes it. Mirrors setu's `SOURCE_SLUG_PREFIX`.
 */
function inSourceSection(slug: string): boolean {
  return slug === 'source' || slug.startsWith('source/');
}

/**
 * Flatten the nav tree into the linear reading order the prev/next pager walks: a
 * depth-first collection of the real content pages — the Home page plus the API/
 * docs/tutorial section entries. Excluded: external links (`href`), the Source
 * Files section, and top-region menu entries EXCEPT Home (which is a `menu`
 * entry in menu mode but is still the start of the reading flow).
 */
function flattenNavSlugs(nav: NavNode[]): string[] {
  const out: string[] = [];
  const walk = (nodes: NavNode[]): void => {
    for (const node of nodes) {
      const { slug } = node;
      if (
        slug !== undefined &&
        !node.href &&
        !inSourceSection(slug) &&
        (!node.menu || slug === '')
      ) {
        out.push(slug);
      }
      if (node.children) walk(node.children);
    }
  };
  walk(nav);
  return out;
}

/** Truncate a card description to {@link PAGE_NAV_DESC_MAX}, on a word boundary. */
function truncateDesc(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const t = text.trim();
  if (t.length <= PAGE_NAV_DESC_MAX) return t || undefined;
  const slice = t.slice(0, PAGE_NAV_DESC_MAX);
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace > 40 ? slice.slice(0, lastSpace) : slice).trimEnd() + '…';
}

/**
 * Map each non-hidden page to its previous/next neighbors in reading order.
 * Returns an empty map when the pager is disabled.
 */
function computeNeighbors(manifest: SiteManifest, enabled: boolean): Map<string, PageNeighbors> {
  const map = new Map<string, PageNeighbors>();
  if (!enabled) return map;
  const pageBySlug = new Map(manifest.pages.map((p) => [p.slug, p]));
  const ordered = flattenNavSlugs(manifest.nav).filter((slug) => {
    const p = pageBySlug.get(slug);
    return !!p && !p.frontmatter.hidden;
  });
  const toLink = (slug: string): PageNavLink | undefined => {
    const p = pageBySlug.get(slug);
    if (!p) return undefined;
    return {
      slug,
      title: p.frontmatter.title,
      description: truncateDesc(p.frontmatter.description),
    };
  };
  ordered.forEach((slug, i) => {
    map.set(slug, {
      prev: i > 0 ? toLink(ordered[i - 1]) : undefined,
      next: i < ordered.length - 1 ? toLink(ordered[i + 1]) : undefined,
    });
  });
  return map;
}

async function renderPage(
  page: Page,
  manifest: SiteManifest,
  components: MdxComponentMap,
  basePath: string,
  cssHref: string,
  islandChunks: Record<string, string>,
  searchIndexUrl: string,
  siteName: SiteName | undefined,
  footer: string | undefined,
  aiPrompt: string | undefined,
  copyPageEnabled: boolean,
  copyPageActions: CopyPageAction[] | undefined,
  fonts: { heading: string; body: string; mono: string },
  shiki: ShikiThemes,
  langs: readonly ShikiLang[],
  highlightSignature: SignatureHighlighter | null,
  custom: {
    cssLinks?: string[];
    css?: string;
    jsLinks?: string[];
    js?: string;
    meta?: MetaTag[];
    favicon?: string;
    scrollbar?: ScrollbarMode;
  },
  neighbors: PageNeighbors | undefined,
  inlineSvgs: Record<string, string>,
  locale: RenderLocale | undefined,
  playgroundOptions: Record<string, unknown> | undefined,
  comments: readonly HtmlCommentRange[]
): Promise<{ file: OutputFile; search: SearchEntry; islands: IslandRecord[] }> {
  const islands: IslandRecord[] = [];

  // `kind: 'source'` pages are whole-file viewers, not MDX. We skip the MDX
  // compile entirely and render the file as a `code-viewer` island so it gets a
  // real `data-island` marker. The SSR `<pre>` carries the file text (via
  // `ssrProps.code`), while the JSON payload deliberately omits `code` — the
  // hydration chunk reads it back from the DOM (see islands-loader.ts).
  let mainContent: ComponentChildren;
  if (page.frontmatter.kind === 'source' && page.source) {
    const { code, language, filename } = page.source;
    // No per-page highlight line for a whole-file view; the `#L42` deep-link is
    // a browser-hash concern handled client-side, so leave highlightLine unset.
    mainContent = renderIsland({
      name: 'code-viewer',
      islands,
      Component: CodeViewer,
      props: { language, filename, highlightLine: undefined },
      ssrProps: { code, language, filename, highlightLine: undefined },
    });
  } else {
    const { Component: MdxComponent } = await compileMdxToComponent(
      page.body,
      components,
      shiki,
      langs,
      comments
    );
    // The copy-page button is for documentation content only — never the source
    // section (its viewer pages are `kind: 'source'` and skip this branch; the
    // "Source Files" index lives at the `source` slug and is excluded here too).
    if (copyPageEnabled && !inSourceSection(page.slug)) {
      // Copy-page split button: copies the page's companion .md, or opens it /
      // hands it to ChatGPT/Claude/Perplexity. It's handed to the MDX render via
      // HeaderSlotContext so the first heading places it in a row beside the title.
      const resolvedSiteName = siteNameText(siteName, manifest.pkg?.name);
      const copyPage = renderIsland({
        name: 'copy-page',
        islands,
        Component: CopyPageButton,
        props: {
          mdUrl: withBase(basePath, '/' + mdPathFor(page.slug)),
          ...(resolvedSiteName ? { siteName: resolvedSiteName } : {}),
          ...(aiPrompt ? { prompt: aiPrompt } : {}),
          ...(copyPageActions ? { actions: copyPageActions } : {}),
        },
      });
      mainContent = h(
        HeaderSlotContext.Provider,
        { value: { node: copyPage, placed: false } },
        h(MdxComponent, {})
      );
    } else {
      mainContent = h(MdxComponent, {});
    }
  }

  // Prev/next pager below the body (content pages only — never the source
  // viewer). Rendered nothing when the page has no neighbors.
  const pager =
    neighbors && (neighbors.prev || neighbors.next) && page.frontmatter.kind !== 'source'
      ? h(PageNav, { prev: neighbors.prev, next: neighbors.next, basePath })
      : null;
  const pageBody = pager ? h(Fragment, null, mainContent, pager) : mainContent;

  // Language switcher (localized build with >1 locale): one link per locale to
  // THIS page's URL in that locale. Computed per page off the un-prefixed site
  // base so each option points at the right `/<locale>/<slug>`.
  const languageSwitcher =
    locale && locale.locales && locale.locales.length > 1
      ? {
          current: locale.code,
          locales: locale.locales.map((l) => ({
            code: l.code,
            label: l.label,
            href: localeHref(locale.siteBasePath ?? '/', l.code, locale.defaultLocale, page.slug),
          })),
        }
      : undefined;

  // In-content links (MdxA / SourceLink / MemberMeta) read the base-path from a
  // Preact context. This is SSR-only — the MDX body is rendered to a string and
  // never hydrated as a whole — so the context value is baked into the markup
  // with no hydration concern. Islands (Step 4) rely on PROPS, not this context.
  const layoutVNode = h(
    SignatureHighlightContext.Provider,
    { value: highlightSignature },
    h(
    BasePathContext.Provider,
    { value: basePath },
    h(
      InlineSvgContext.Provider,
      { value: inlineSvgs },
      h(
        SsrLayout,
        {
          nav: manifest.nav,
          currentSlug: page.slug,
          headings: page.headings ?? [],
          pkg: manifest.pkg,
          siteName,
          basePath,
          collapsibleGroups: manifest.collapsibleGroups,
          footer,
          searchIndexUrl,
          languageSwitcher,
          islands,
        },
        pageBody
      )
    )
    )
  );

  // Localized build: wrap the whole SSR tree in the locale's `LanguageProvider`
  // so every rang chrome component + island SSR markup renders in the locale.
  // Each island re-hydrates as its own root, seeded from the same `__i18n` in the
  // payload (below), so the client render matches — no hydration drift. Absent
  // for a normal build → no wrap, byte-identical.
  const i18nPayload = locale
    ? { locale: locale.code, defaultLocale: locale.defaultLocale, messages: locale.messages }
    : undefined;
  const renderTree = locale
    ? h(LanguageProvider, {
        value: createI18n({
          locale: locale.code,
          defaultLocale: locale.defaultLocale,
          messages: locale.messages,
        }),
        children: layoutVNode,
      })
    : layoutVNode;

  const bodyHtml = renderToString(renderTree as VNode);

  const html = renderHtmlDocument({
    page,
    bodyHtml,
    islands,
    cssHref,
    siteName: siteNameText(siteName, manifest.pkg?.name),
    islandChunks,
    fonts,
    customCssLinks: custom.cssLinks,
    customCss: custom.css,
    customJsLinks: custom.jsLinks,
    customJs: custom.js,
    meta: custom.meta,
    favicon: custom.favicon,
    scrollbar: custom.scrollbar,
    playground: playgroundOptions,
    lang: locale?.code,
    i18n: i18nPayload,
    // hreflang reuses the switcher's per-page cross-locale URLs.
    hreflang:
      languageSwitcher && locale
        ? {
            alternates: languageSwitcher.locales.map((l) => ({ code: l.code, href: l.href })),
            defaultLocale: locale.defaultLocale,
          }
        : undefined,
  });

  const file: OutputFile = {
    path: htmlPathFor(page.slug),
    contents: html,
  };

  // Source pages are `hidden` (render() skips search.push for them) and have
  // an empty body, so there is nothing meaningful to index.
  const isSource = page.frontmatter.kind === 'source';
  const search: SearchEntry = {
    slug: page.slug,
    title: page.frontmatter.title,
    excerpt: isSource ? '' : extractExcerpt(page.body, undefined, comments),
    // `description` + `content` are matched (not just the title), so README
    // prose, member descriptions, and identifiers across the whole page are
    // findable — not only what fits in the 200-char excerpt.
    description: page.frontmatter.description,
    content: isSource ? undefined : extractSearchText(page.body, undefined, comments),
  };

  return { file, search, islands };
}

/**
 * Deep-link search entries for a page's members. Members / fields / methods
 * render as H3+ headings (H2 is a section header like "Methods"), so each H3+
 * heading becomes its own entry pointing at `slug#anchor` — searching a member
 * name jumps straight to it. `title` is the member name; `context` is the parent
 * page title, shown beside the hit. Hidden pages and pages without pre-extracted
 * headings contribute nothing.
 */
function memberSearchEntries(page: Page): SearchEntry[] {
  if (page.frontmatter.hidden || !page.headings) return [];
  return page.headings
    .filter((heading) => heading.depth >= 3)
    .map((heading) => ({
      slug: `${page.slug}#${heading.id}`,
      title: heading.text,
      context: page.frontmatter.title,
    }));
}

/**
 * Render a SiteManifest to in-memory output files. Pure: dwar does not write
 * to disk. Callers persist `result.files` themselves.
 */
export async function render(manifest: SiteManifest, opts: RenderOptions): Promise<RenderResult> {
  const start = Date.now();
  const theme = opts.theme;
  const basePath = theme.basePath ?? '/';
  const siteName = theme.tokens.siteName;
  // Inline-SVG markup map (by doc image src), provided by the bridge; empty when
  // unset. `MdxImg` inlines any src present here instead of `<img>`-ing it.
  const inlineSvgs = opts.inlineSvgs ?? {};
  const components = mergeMdxComponents(
    theme.components?.mdxComponents as Record<string, unknown> | undefined
  );

  // Determine islands used across the build so we only bundle what's referenced.
  // Every page goes through SsrLayout, which emits the cmdk, theme-toggle, and
  // settings markers in the header plus sidebar and toc in the body. The
  // MDX-embedded islands (`code-tabs`, `copy-btn`) are still bundled so the
  // chunks are available if/when MDX content uses them.
  const islandSet = new Set<IslandName>(ALL_ISLANDS);
  // The language switcher is bundled ONLY for a localized build with >1 locale,
  // so a normal build's `_islands/` output is unchanged (byte-identical).
  if (opts.locale && (opts.locale.locales?.length ?? 0) > 1) {
    islandSet.add('language-switcher');
  }

  // Copy-page button: on by default; `enabled: false` opts out entirely.
  // `actions` (undefined → all) controls which dropdown items appear.
  const copyPageEnabled = theme.copyPage?.enabled !== false;
  const copyPageActions = theme.copyPage?.actions;

  // Prev/next pager: on by default; `pageNav.enabled: false` opts out. Neighbors
  // are computed once from the nav reading order and looked up per page.
  const neighborsBySlug = computeNeighbors(manifest, theme.pageNav?.enabled !== false);

  // Site-wide playground options (the per-provider records only). Threaded to
  // each page's shell, which emits them as a `data-playground-config` payload —
  // but only on pages that actually carry a playground marker (see html.ts), so
  // pages (and whole sites) without a playground stay byte-identical.
  const playgroundOptions: Record<string, unknown> | undefined = theme.playground
    ? Object.fromEntries(
        (['codepen', 'jsfiddle', 'codesandbox'] as const)
          .filter((p) => theme.playground?.[p])
          .map((p) => [p, theme.playground![p]])
      )
    : undefined;

  const css = buildCss(theme.tokens, manifest.buildId);
  const cssHref = withBase(basePath, '/' + css.path);

  // Bundle islands up front: the result doesn't depend on page content (we
  // always bundle `islandSet`), and every page's loader needs the resulting
  // content-hashed entry hrefs. One split build hoists shared code (Preact, the
  // rang registry) into a separate chunk the entries import via relative ESM.
  const bundle = await bundleIslands({
    outDir: '_islands',
    islands: [...islandSet],
    // Opt-in cross-build cache: only active when the bridge supplies a dir, so
    // render() stays pure for tests/smoke. See RenderOptions.islandCacheDir.
    cacheDir: opts.islandCacheDir,
  });
  // name → full href for the inline loader (base-path aware, matching cssHref).
  const chunkHrefByName: Record<string, string> = {};
  for (const [name, path] of Object.entries(bundle.entryPaths)) {
    chunkHrefByName[name] = withBase(basePath, '/' + path);
  }

  // Custom CSS/JS (v4 parity). Inline strings are injected verbatim into every
  // page's shell. Custom *files* are copied to content-hashed assets by the
  // bridge (the I/O layer) and arrive here only as hrefs to link, so render()
  // stays pure. Empty/whitespace-only inline values are treated as absent.
  const custom = {
    cssLinks: theme.customCssLinks,
    css: theme.customCss?.trim() || undefined,
    jsLinks: theme.customJsLinks,
    js: theme.customJs?.trim() || undefined,
    meta: theme.meta,
    favicon: theme.favicon,
    scrollbar: theme.scrollbar,
  };
  // The fuzzy-search index the cmdk island fetches. Build-id stamped so it
  // cache-busts alongside the stylesheet/chunks.
  const searchIndexPath = `_assets/search-index.${manifest.buildId}.json`;
  const searchIndexUrl = withBase(basePath, '/' + searchIndexPath);

  // Curate the shiki language set from the languages pages actually use, so
  // rehype-shiki loads only those grammars instead of all 235 bundled langs
  // (the dominant cost of the render stage — see mdx.ts collectUsedLangs).
  const usedLangs = collectUsedLangs(
    manifest.pages.map((p) => p.body ?? ''),
    theme.tokens.shiki
  );

  // Inline highlighter for member/function signatures (rang reads it via context
  // to colour the heading <code>). Cosmetic, so a failure falls back to plain
  // text rather than aborting the render.
  let highlightSignature: SignatureHighlighter | null = null;
  try {
    highlightSignature = await createSignatureHighlighter(theme.tokens.shiki);
  } catch {
    highlightSignature = null;
  }

  const files: OutputFile[] = [];
  const search: SearchEntry[] = [];
  // Deep-link entries for members/fields/methods, kept separate from `search`
  // (which stays one-per-page for RenderResult): both go into the JSON index.
  const memberEntries: SearchEntry[] = [];
  const errors: RenderError[] = [];
  const warnings: RenderWarning[] = [];
  // Count HTML pages explicitly: each page may also emit a companion .md, which
  // must NOT inflate the page count (it's a per-page asset, not a page).
  let renderedPageCount = 0;

  // Render pages. Each page's MDX compile (`@mdx-js/mdx evaluate()` +
  // `@shikijs/rehype`) is ~0.7s and the pages are independent, so we render them
  // in parallel rather than one-at-a-time. `renderPage` only reads shared inputs
  // (manifest/components/theme/neighbors) and allocates island ids in a per-call
  // local array, so concurrent calls don't race. We cap concurrency at one less
  // than the CPU count (max 8) to bound peak memory on large projects — each
  // in-flight page holds a full MDX module + rendered HTML. (Reading `os.cpus`
  // doesn't break render()'s purity contract, which is about no fs/cwd/logging.)
  const limit = Math.max(1, Math.min(8, (cpus()?.length ?? 4) - 1));

  /**
   * Per-page render outcome. Tasks must NOT touch the shared `files`/`search`/
   * `memberEntries`/`errors` arrays — they only return what to append. The
   * single-threaded post-map assembly below does the appends in page order, so
   * the output stays byte-identical and deterministic regardless of completion
   * order. A page that fails to compile (e.g. unparseable MDX) is captured as an
   * error and the rest of the site still renders; the caller surfaces them —
   * and fails the build when no content page rendered at all (#401).
   */
  type PageResult =
    | {
        ok: true;
        file: OutputFile;
        mdFile?: OutputFile;
        entry?: SearchEntry;
        members?: SearchEntry[];
        warnings?: RenderWarning[];
      }
    | { ok: false; error: RenderError };

  // The page's HTML-comment ranges are computed once here and shared by the MDX
  // pre-pass, the backtick warnings and the search extractors.
  const task = async (page: Page): Promise<PageResult> => {
    try {
      const comments = page.body ? pageCommentRanges(page.body) : [];
      const { file, search: entry } = await renderPage(
        page,
        manifest,
        components,
        basePath,
        cssHref,
        chunkHrefByName,
        searchIndexUrl,
        siteName,
        theme.footer,
        theme.aiPrompt,
        copyPageEnabled,
        copyPageActions,
        theme.tokens.fonts,
        theme.tokens.shiki,
        usedLangs,
        highlightSignature,
        custom,
        neighborsBySlug.get(page.slug),
        inlineSvgs,
        opts.locale,
        playgroundOptions,
        comments
      );
      const hidden = page.frontmatter.hidden;
      return {
        ok: true,
        file,
        // Companion .md alongside the .html: the page's MDX body, with the deploy
        // basePath applied to its root-relative URLs (identity at the root base, so
        // it's the body verbatim) — the Markdown twin of what rang's MdxA/MdxImg do
        // for HTML. LLMs and the copy-page button fetch it for the current page.
        // Source-viewer pages have no body.
        mdFile: page.body
          ? { path: mdPathFor(page.slug), contents: prefixRootRelativeUrls(page.body, basePath) }
          : undefined,
        entry: hidden ? undefined : entry,
        members: hidden ? undefined : memberSearchEntries(page),
        // Non-fatal: flag unbalanced inline-code backticks so the author can fix
        // the source (the page still rendered). Source-viewer pages have no body.
        warnings: page.body ? collectBacktickWarnings(page.slug, page.body, comments) : undefined,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // A positioned error (MDX's VFileMessage) carries the source location —
      // surface it plus a code-frame so a failure on a big aggregated page
      // (e.g. Globals) is locatable. Non-positioned errors keep slug + message.
      if (isPositionedError(err) && page.body) {
        const { line, column } = err;
        return {
          ok: false,
          error: {
            slug: page.slug,
            message,
            line,
            column,
            snippet: codeFrame(page.body, line, column),
          },
        };
      }
      return { ok: false, error: { slug: page.slug, message } };
    }
  };

  const results = await mapWithConcurrency(manifest.pages, limit, task);

  // Assemble in original page order. This replicates the exact push order of the
  // former sequential loop — html before its companion .md, page search entries
  // before member deep-links — so `files`, `search`, and `memberEntries` (and
  // thus the `[...search, ...memberEntries]` index JSON) are identical to before.
  // `mapWithConcurrency` keeps results[i] aligned with manifest.pages[i], so the
  // page's kind is available here. A content page is any non-`source` page:
  // source viewers skip MDX, so they can still render when every content page
  // fails systemically (#401) — counting them would hide that failure.
  let renderedContent = 0;
  const contentErrors: RenderError[] = [];
  // The pages that actually rendered, in manifest order. Everything published
  // about the site's pages (search index, sitemap, llms.txt) must agree with the
  // HTML that exists, so a page that failed to compile is left out of all of
  // them (#417).
  const renderedPages: Page[] = [];
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    const isContent = manifest.pages[i].frontmatter.kind !== 'source';
    if (result.ok) {
      files.push(result.file);
      renderedPages.push(manifest.pages[i]);
      renderedPageCount++;
      if (isContent) renderedContent++;
      if (result.mdFile) files.push(result.mdFile);
      if (result.entry) search.push(result.entry);
      if (result.members) memberEntries.push(...result.members);
      if (result.warnings) warnings.push(...result.warnings);
    } else {
      errors.push(result.error);
      if (isContent) contentErrors.push(result.error);
    }
  }

  // #401: no content page rendered and at least one page failed — the bridges
  // fail the build on this. Counts the content failures, or every failure when
  // the manifest had no content pages. An empty manifest (no errors) is fine.
  let noContentRendered: RenderResult['noContentRendered'];
  if (
    errors.length > 0 &&
    renderedContent === 0 &&
    (contentErrors.length > 0 || renderedPageCount === 0)
  ) {
    const counted = contentErrors.length > 0 ? contentErrors : errors;
    const first = counted[0];
    noContentRendered = {
      failed: counted.length,
      first,
      sameMessage: counted.filter((e) => e.message === first.message).length,
    };
  }

  // CSS file.
  files.push({ path: css.path, contents: css.contents });

  // Fuzzy-search index fetched by the cmdk island at runtime: page entries plus
  // member deep-links. This is the ONLY search index the theme ships.
  files.push({ path: searchIndexPath, contents: JSON.stringify([...search, ...memberEntries]) });

  // sitemap.xml — one `<loc>` per rendered non-hidden page (`search` is exactly
  // that set: failed pages never reach it, and source-viewer pages are hidden). Gated on `siteUrl`
  // (the protocol needs absolute URLs); an unparseable URL yields no sitemap
  // rather than a broken one.
  if (opts.siteUrl) {
    const sitemap = buildSitemapXml(
      opts.siteUrl,
      basePath,
      search.map((entry) => entry.slug)
    );
    if (sitemap) files.push({ path: 'sitemap.xml', contents: sitemap });
  }

  // llms.txt / llms-full.txt — an llmstxt.org index linking each page's companion
  // .md. Needs absolute URLs, so it's gated on `siteUrl` exactly like the sitemap;
  // the bridge owns the "enabled but no siteUrl" warning (render() stays pure).
  // Built from the rendered pages only: a failed page has no HTML and no
  // companion .md to link (#417). Nav entries pointing at it are then skipped.
  if (opts.siteUrl && opts.llmsTxt) {
    const built = buildLlmsTxt({
      manifest: { ...manifest, pages: renderedPages },
      siteUrl: opts.siteUrl,
      basePath,
      config: opts.llmsTxt,
      siteName,
    });
    if (built) {
      files.push({ path: 'llms.txt', contents: built.llms });
      if (built.full) files.push({ path: 'llms-full.txt', contents: built.full });
    }
  }

  // Island chunks (bundled up front, before the page loop).
  let jsBytes = 0;
  for (const chunk of bundle.files) {
    files.push({ path: chunk.path, contents: chunk.contents });
    jsBytes += chunk.byteSize;
  }

  const cssBytes = Buffer.byteLength(css.contents, 'utf8');
  const durationMs = Date.now() - start;

  // assetCount counts non-HTML files (CSS + JS chunks today).
  const assetCount = files.length - renderedPageCount;

  return {
    files,
    search,
    ...(errors.length > 0 ? { errors } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(noContentRendered ? { noContentRendered } : {}),
    stats: {
      pageCount: renderedPageCount,
      assetCount,
      cssBytes,
      jsBytes,
      durationMs,
    },
  };
}

export { resolveShikiLangs, type ShikiLangOptions, type ShikiLangsIo } from './shiki-langs';
export {
  claimAssetPath,
  assetCollisionMessage,
  type AssetClaim,
  type ClaimedAsset,
  type ClaimedAssets,
} from './asset-names';

// Re-export boundary types so consumers (e.g. publish.ts) can pull them from
// dwar alone without also importing from utils.
export type {
  OutputFile,
  RenderOptions,
  RenderResult,
  RenderError,
  RenderWarning,
  SiteManifest,
  Page,
  PageKind,
  Frontmatter,
  Heading,
  NavNode,
  SearchEntry,
  ThemeConfig,
  ThemeTokens,
  ThemeColors,
  CopyPageConfig,
  CopyPageAction,
  PageNavConfig,
  MetaTag,
  SiteName,
  SiteLogo,
  ComponentOverrides,
  Override,
  IslandName,
  IslandPropsMap,
} from '@clean-jsdoc-theme/utils';
