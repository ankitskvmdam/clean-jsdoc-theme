import { validateCollectionOrThrow } from './validate';
import {
  assembleNav,
  buildGlobalsView,
  computeBuildId,
  enumerateLongnamesByKind,
  makePlaygroundResolver,
  renderContainerPage,
  splitLongnameForSlug,
  type MenuItem,
  type PlaygroundSiteConfig,
} from './generate-site';
import { getContainerView, mergeContainerViews, type ContainerView } from './class-view';
import {
  resolveCollapsibleSections,
  slugifyPath,
  topLevelSectionLabels,
  type CollapsibleSidebarSections,
} from '@clean-jsdoc-theme/utils';
import { makeLinkResolver, registerContainerView, type LinkRegistry } from './link-registry';
import {
  buildDocPages,
  buildReadmePage,
  buildTutorialPages,
  composeResolvers,
  makeDocResolver,
  makeTutorialResolver,
  type DocInput,
  type TutorialInput,
} from './guide-view';
import { buildSourceModel, type SourceFileInput } from './source-view';
import { SlotCollector, makeSlotTranslator, type SlotResolver } from './slots';
import { pruneHiddenDoclets, rehomeAliasedMembers, type RehomedAliases } from './doclet';
import { normalizeDocletLineEndings } from './line-endings';
import type { NavNode, Page, PageKind, SiteManifest, TDoclet } from '@clean-jsdoc-theme/utils';

/**
 * API container kinds that each get a standalone page, in nav display order.
 * Iterating module→namespace→class→interface→mixin→typedef means a documented
 * container (e.g. a module) wins a slug collision over a later kind. Typedefs
 * are mechanically identical to other containers: they go through the same
 * `buildContainerPage`/`getContainerView` path. A typedef's body (its `@type`,
 * `@property` list, and `@param`/`@returns` for function-signature typedefs)
 * renders via `containerViewToMdast`'s class-level `docletBlocks` call, which
 * only skips params/returns for the `class` kind.
 */
const CONTAINER_KINDS: readonly PageKind[] = [
  'module',
  'namespace',
  'class',
  'interface',
  'mixin',
  'typedef',
];

/**
 * A surviving container page from the dedup pass: its kind, source longname, the
 * already-built {@link ContainerView}, and its computed slug. Carried from pass 1
 * (dedup + registry) into pass 3 (render) so the view is built exactly once and
 * the registry's slugs always match the emitted pages.
 */
interface ContainerSpec {
  kind: PageKind;
  longname: string;
  view: ContainerView;
  slug: string;
  /**
   * Longnames of later same-slug containers whose views were merged into this
   * one. Registered as aliases so the merged-away namepath still resolves to
   * this page (see the registry pass).
   */
  aliases: string[];
}

/** Build-side options. */
export interface GenerateSiteOptions {
  /**
   * Document-model flavor. `'jsdoc'` (default) keeps the JSDoc container/member
   * model — enums/functions/variables stay members or land on the Globals page,
   * sidebar kind labels are the JSDoc ones (`Typedefs`, …). `'typedoc'` matches
   * default TypeDoc: enums, top-level functions, variables, and type aliases each
   * get a standalone page in their own kind-section, with TypeDoc labels. Only
   * the TypeDoc bridge passes `'typedoc'`, so JSDoc output is byte-identical.
   */
  flavor?: 'jsdoc' | 'typedoc';
  /** Optional package metadata to embed in the manifest. */
  pkg?: SiteManifest['pkg'];
  /**
   * Project README as HTML (JSDoc renders it from Markdown into `opts.readme`).
   * Rendered as the site home page (`index.html`).
   */
  readme?: string;
  /**
   * Tutorial tree, normalized from JSDoc's `--tutorials` resolver. Rendered as
   * guide pages under "Tutorials", preserving the resolved order.
   */
  tutorials?: TutorialInput[];
  /**
   * Doc inputs from the bridge's docs-directory walk (already read off disk;
   * setu does no I/O). Each becomes a prose page at its clean (unprefixed) slug
   * via {@link buildDocPages}, grouped by its frontmatter/directory group. A root
   * `index.md` (`path === 'index'`) becomes the home page, overriding the README
   * home. A doc whose slug would shadow the home or an existing API/source/
   * tutorial page is skipped (see the collision handling in `generateSite`).
   */
  docs?: DocInput[];
  /**
   * Top-level doc-group display order — the doc-group slice of the generalized
   * sidebar `sectionOrder`. Threaded into {@link assembleNav} so the doc-group
   * sidebar sections render in this order (after the API sections). The
   * companion sidebar plan generalizes this; here it simply orders the doc
   * groups consistently with how `sectionOrder` orders the rest.
   */
  docGroups?: string[];
  /**
   * Group label assigned to a doc page that carries no frontmatter/directory
   * group. Forwarded to {@link buildDocPages}.
   */
  defaultDocGroup?: string;
  /**
   * Project source files to render as read-only `kind: 'source'` viewer pages.
   * When supplied, each class member + the class itself gets a "Source:
   * file:line" link resolved against these files.
   */
  sources?: SourceFileInput[];
  /**
   * When `true`, `Source: file:line` links point at the doclet's raw comment
   * line instead of the first line of the declaration. Defaults to `false` (jump
   * to the code). See {@link SourceModelOptions.linkToComment}.
   */
  sourceLinkToComment?: boolean;
  /**
   * Top-level sidebar group order — ONE unified list governing `@category`
   * names, doc-group names, and kind labels together (e.g.
   * `["Getting Started", "Core", "Classes", "Globals"]`). For *kind* labels it
   * acts as both a filter and an ordering — a kind section omitted here is
   * dropped. Category/doc groups it omits are not dropped; they render after the
   * listed labels, alphabetically. "Home" (when a README exists) and "Source
   * Files" (when source pages are emitted) are always present and not controlled
   * by this. Defaults to `DEFAULT_SECTION_ORDER` when absent or empty. Ignored
   * when `menu` is set.
   */
  sectionOrder?: string[];
  /**
   * Full sidebar menu, in order. When set, takes precedence over `sectionOrder`
   * and controls the entire sidebar: Home / Source Files appear only if their
   * ids (`home` / `sourceFile`) are listed, sections only if named, and external
   * links render inline. Each entry can carry an icon. See {@link MenuItem}.
   */
  menu?: MenuItem[];
  /**
   * Club related sidebar entries within each section into a one-level
   * parent/child tree, grouping by the path segment before the first `/` (e.g.
   * `queue`, `queue/Queue`, `queue/types` collapse under a `queue` parent). A
   * prefix used by only one entry is left flat. Applies to every section,
   * tutorials included. Off by default. See {@link clubNavTree}.
   */
  clubSidebarItems?: boolean;
  /**
   * Which top-level sidebar sections render as collapse toggles. `undefined`
   * (default) or `true` → all present sections; `false` → none; `string[]` →
   * only those exact labels. Resolved against the produced nav into
   * {@link SiteManifest.collapsibleGroups}. See utils `resolveCollapsibleSections`.
   */
  collapsibleSidebarSections?: CollapsibleSidebarSections;
  /**
   * Site-wide code-playground enablement: `enableForAllExamples` opts every
   * `@example` in, and `providers` is the default provider set + order a bare
   * `@playground` (or `enableForAllExamples`) falls back to. The per-provider
   * runtime options are NOT here — they're a dwar/browser concern. When omitted,
   * `@playground` tags are ignored (feature off → byte-identical output). See
   * {@link makePlaygroundResolver}.
   */
  playground?: PlaygroundSiteConfig;
  /**
   * Translatable-prose slot resolver (localization Phase 2). When omitted, the
   * build is byte-identical to before but still emits the slot template in
   * `manifest.slots`. When set with a `translate`, each API description/summary/
   * example-caption is substituted for the active locale — this is the per-locale
   * "stamp". A `collect` hook is added internally regardless, to populate the
   * template; a caller's own `collect` (if any) also fires. See {@link stampSite}.
   */
  slots?: SlotResolver;
  /**
   * Keep `access: 'private'` doclets — and give private containers their pages.
   * Default `false`, matching JSDoc's default template. The JSDoc bridge sets it
   * from `--private` / `--access private|all`; the TypeDoc bridge from
   * `excludePrivate: false` (TypeDoc already dropped what it excludes). `@ignore`
   * doclets are hidden regardless. See {@link pruneHiddenDoclets}.
   */
  includePrivate?: boolean;
}

/**
 * Build a `SiteManifest` from a JSDoc salty collection. This is the boundary
 * setu→dwar entry point. API pages cover the container kinds in
 * {@link CONTAINER_KINDS} (module/namespace/class/interface/mixin/typedef) plus
 * one aggregated "Globals" page for global-scope symbols that don't get their
 * own page; the README (home page) and tutorials are rendered when supplied via
 * {@link GenerateSiteOptions}. Under the JSDoc flavor, members JSDoc leaves
 * under an `@alias`ed class's original name are moved onto the alias first (see
 * {@link rehomeAliasedMembers}), and links by the original name resolve there.
 */
export function generateSite(rawCollection: unknown, opts?: GenerateSiteOptions): SiteManifest {
  validateCollectionOrThrow(rawCollection);

  // Visibility choke point: drop `@ignore`d and (by default) private doclets —
  // and everything under a hidden container — ONCE, here. Every pass below
  // (page enumeration, globals, link registry → type links, nav, and the search /
  // llms.txt / `.md` outputs dwar derives from the pages) reads this pruned
  // collection, so no surface can resurrect a hidden symbol.
  //
  // Document-model flavor. `'jsdoc'` (default) keeps the container/member model;
  // `'typedoc'` gives enums/functions/variables their own pages with TypeDoc
  // labels. Gated everywhere below, so the JSDoc path is byte-identical.
  const flavor = opts?.flavor ?? 'jsdoc';
  const includePrivate = opts?.includePrivate ?? false;
  // JSDoc's unwrap() turns `\r\n * ` into a lone `\r` (#369): normalise doclet text to `\n` first.
  const normalized = normalizeDocletLineEndings(rawCollection);
  // Before pruning, move the members JSDoc leaves under an `@alias`ed class's
  // original name onto the alias (#374), so they reach the alias page and are
  // pruned with it. JSDoc flavor only: TypeDoc never sets `alias`. `renamed`
  // feeds the registry aliases below.
  const rehomed: RehomedAliases =
    flavor === 'typedoc'
      ? { collection: normalized, renamed: new Map<string, string>() }
      : rehomeAliasedMembers(normalized);
  const collection = pruneHiddenDoclets(rehomed.collection, { includePrivate });
  const viewOptions = { includePrivate };

  // Source viewer model (pages + nav + the doclet→source link resolver). Built
  // first so its `resolve` can be threaded into each class page's mdast.
  const sourceModel = opts?.sources?.length
    ? buildSourceModel(opts.sources, { linkToComment: opts.sourceLinkToComment ?? false })
    : null;
  // `resolve` keys off a doclet's `meta`; adapt it to the `(doclet) => link`
  // shape `sourceLink` expects.
  const sourceLink = sourceModel
    ? (doclet: TDoclet) => sourceModel.resolve(doclet.meta)
    : undefined;

  // --- Pass 1: collect specs (single dedup pass) ---------------------------
  //
  // Iterate CONTAINER_KINDS in order, building each container's view + slug.
  // When a later container collides on slug with one already seen (e.g. a
  // `@module` symbol JSDoc emits as both `~Name` and `.Name` class doclets), we
  // MERGE the colliding view into the existing spec instead of dropping it (see
  // `mergeContainerViews`) — so neither doclet's classdesc, constructor params,
  // relations, nor members are lost. The first-seen kind/slug/longname win; the
  // merged-away longname is recorded in `aliases` for registry aliasing. This is
  // the ONE place dedup happens: the surviving specs drive both the registry
  // build and the render pass, so the registry's slugs can never diverge from
  // the emitted pages.
  const specs: ContainerSpec[] = [];
  const specsBySlug = new Map<string, ContainerSpec>();
  for (const kind of CONTAINER_KINDS) {
    for (const longname of enumerateLongnamesByKind(collection, kind)) {
      const view = getContainerView(collection, longname, kind, viewOptions);
      if (!view) continue;
      const slug = slugifyPath(splitLongnameForSlug(longname));
      const existing = specsBySlug.get(slug);
      if (existing) {
        // Merge into the existing page (mutated in place so both `specs` and
        // `specsBySlug` see it); record the merged-away longname as an alias.
        existing.view = mergeContainerViews(existing.view, view);
        existing.aliases.push(longname);
        continue;
      }
      const spec: ContainerSpec = { kind, longname, view, slug, aliases: [] };
      specsBySlug.set(slug, spec);
      specs.push(spec);
    }
  }

  // --- Pass 1b: standalone leaf pages (typedoc flavor only) ----------------
  //
  // TypeDoc treats enums, top-level functions, and module/global variables as
  // first-class entities with their own pages. Enumerate them AFTER the
  // container pass (so a container always wins a slug collision) and build a
  // single-symbol page for each. A function/variable that is a MEMBER of a
  // class/interface/mixin/enum is skipped — it stays inside its owner's page.
  // The JSDoc flavor never enters this block, so its page set is unchanged.
  if (flavor === 'typedoc') {
    const memberOwners = new Set<string>();
    for (const k of ['class', 'interface', 'mixin', 'enum'] as PageKind[]) {
      for (const ln of enumerateLongnamesByKind(collection, k)) memberOwners.add(ln);
    }
    for (const kind of ['enum', 'function', 'variable'] as PageKind[]) {
      for (const longname of enumerateLongnamesByKind(collection, kind)) {
        const view = getContainerView(collection, longname, kind, viewOptions);
        if (!view) continue;
        const owner = view.doclet.memberof;
        if (owner && memberOwners.has(owner)) continue; // a member, not a page
        const slug = slugifyPath(splitLongnameForSlug(longname));
        if (specsBySlug.has(slug)) continue; // a container already claimed it
        const spec: ContainerSpec = { kind, longname, view, slug, aliases: [] };
        specsBySlug.set(slug, spec);
        specs.push(spec);
      }
    }
  }

  // One aggregated "Globals" page: every global-scope symbol that doesn't get
  // its own container/typedef page, each rendered as a member section. Appended
  // to the spec list. Globals is synthetic, so it must NOT merge into a real
  // container — if its slug ('global') somehow collides with one, skip it.
  const globals = buildGlobalsView(collection, flavor, viewOptions);
  if (globals && !specsBySlug.has(globals.slug)) {
    const spec: ContainerSpec = {
      kind: 'global',
      longname: 'Globals',
      view: globals.view,
      slug: globals.slug,
      aliases: [],
    };
    specsBySlug.set(globals.slug, spec);
    specs.push(spec);
  }

  // --- Pass 2: registry, then resolver -------------------------------------
  //
  // Populate the link registry from the EXACT surviving spec set (so registry
  // slugs always match real output), THEN build the resolver. The registry is
  // fully populated before any page body renders, so forward references (page A
  // → symbol B enumerated after A) resolve. Mirrors how `sourceLink` is built
  // first and threaded into pages.
  const registry: LinkRegistry = new Map();
  // Under the typedoc flavor, enums/functions/variables/classes/interfaces each
  // own a standalone page yet also appear in a module/namespace's member buckets.
  // Pre-seed every page's OWN longname → its slug before the member walks, so a
  // symbol that has its own page always resolves there (and never to a stale
  // `module#member` anchor — which no longer exists, since a typedoc module page
  // is a links index). Page keys only; member anchors are still added below. The
  // JSDoc path skips this, so its registry build is byte-identical.
  if (flavor === 'typedoc') {
    for (const s of specs) {
      const key = s.view.doclet.longname;
      if (key && !registry.has(key)) registry.set(key, { slug: s.slug });
    }
  }
  for (const s of specs) {
    registerContainerView(registry, s.view, s.slug);
    // Merged-away longnames resolve to the surviving page (first-wins guard).
    for (const alias of s.aliases) if (!registry.has(alias)) registry.set(alias, { slug: s.slug });
  }
  // Names a re-homed `@alias` member had before the move (`Ns.Foo#m`, `Ns.Foo`)
  // resolve where it now lives — only when it was registered (a hidden symbol
  // stays unlinked) and the old name is unclaimed (a real `Ns.Foo` keeps its own).
  // They stay out of the short-name index: `Ns.Foo` must not make `{@link Foo}`
  // ambiguous with an unrelated `Lib.Foo`.
  const exactOnly = new Set<string>();
  for (const [original, current] of rehomed.renamed) {
    const entry = registry.get(current);
    if (entry && !registry.has(original)) {
      registry.set(original, entry);
      exactOnly.add(original);
    }
  }
  const resolveLink = makeLinkResolver(registry, exactOnly);

  // `@tutorial <name>` resolver. Tutorials resolve by their tutorial name; docs
  // resolve by their slug (e.g. `@tutorial guides/advanced`). Both are derived
  // from the raw inputs here so the resolver threads into every API page's
  // render alongside `resolveLink`; the guide/doc pages themselves are built
  // further below. Tutorials are tried first, so a tutorial name wins a
  // collision with a doc slug (backward compatible).
  const resolveTutorial = composeResolvers(
    opts?.tutorials?.length ? makeTutorialResolver(opts.tutorials) : undefined,
    opts?.docs?.length ? makeDocResolver(opts.docs) : undefined
  );

  // Slot template: always collect translatable API prose into `manifest.slots`,
  // and (when the caller supplied one) substitute the active locale's text via
  // `translate` — the per-locale stamp. The internal collector populates the
  // template; a caller's own `collect`, if any, still fires alongside it.
  const slotCollector = new SlotCollector();
  const slots: SlotResolver = {
    collect: (entry) => {
      slotCollector.collect(entry);
      opts?.slots?.collect?.(entry);
    },
    translate: opts?.slots?.translate,
  };

  // Per-doclet `@playground` resolver (undefined when the feature is off, so the
  // output stays byte-identical). Built once and threaded into every API page.
  const playgroundFor = makePlaygroundResolver(opts?.playground);

  // --- Pass 3: render -------------------------------------------------------
  //
  // Render each surviving spec from its already-built view (views are not
  // rebuilt), threading `sourceLink`, the registry-backed `resolveLink`, the
  // `@tutorial` resolver, the slot resolver (collect + per-locale translate), and
  // the `@playground` resolver.
  const apiPages: Page[] = specs.map((s) =>
    renderContainerPage(s.view, s.kind, s.longname, s.slug, {
      sourceLink,
      resolveLink,
      resolveTutorial,
      slots,
      playgroundFor,
      flavor,
    })
  );

  const pages: Page[] = [];
  // Slugs already claimed by API + globals pages. Doc pages may not shadow these
  // (nor the home slug, nor tutorial/source slugs added below). On a clash a doc
  // is skipped — setu stays resilient and never throws (mirrors how a colliding
  // synthetic globals page is skipped above, and how the bridge logs skips).
  const claimedSlugs = new Set<string>(apiPages.map((p) => p.slug));

  // Build doc pages (the docs directory) up front — BEFORE choosing the home
  // page — because a root `index.md` produces a `kind: 'index'` page at slug ''
  // that overrides the README home. Built with the same resolver as tutorials/
  // README so prose cross-references resolve. The home page (if any) is split out
  // and handled alongside the README below; the rest are filtered for slug
  // collisions and merged into the page set + a `docNav` for the sidebar.
  let docHome: Page | undefined;
  const docPages: Page[] = [];
  let docNav: NavNode[] = [];
  if (opts?.docs && opts.docs.length > 0) {
    const built = buildDocPages(
      opts.docs,
      { defaultDocGroup: opts.defaultDocGroup },
      resolveLink,
      resolveTutorial
    );
    // Nav nodes of the pages skipped below, removed by identity: a skipped page
    // shares its slug with the page that beat it to it, so filtering by slug
    // would also take the kept page's sidebar entry away.
    const droppedNav = new Set<NavNode>();
    for (const page of built.pages) {
      if (page.slug === '' && page.frontmatter.kind === 'index') {
        // Root index.md → the home page (overrides the README home, below).
        docHome = page;
        continue;
      }
      // A doc may not shadow the home or an already-claimed API/source slug.
      if (page.slug === '' || claimedSlugs.has(page.slug)) {
        const node = built.navOf.get(page);
        if (node) droppedNav.add(node);
        // Non-fatal: skip deterministically and warn (the bridge surfaces logs).
        // Name the page by its title and the file it came from (the bridges set
        // `source`; otherwise the docs-relative path), so the author can find it:
        // an empty slug alone would print as the unhelpful `slug ""`.
        const input = built.inputs.get(page);
        const where = input?.source ?? input?.path ?? page.slug;
        const reason =
          page.slug === ''
            ? 'its slug is empty, which would collide with the home page'
            : `its slug "${page.slug}" collides with an existing page`;
        console.warn(`[setu] skipping doc page "${page.frontmatter.title}" (${where}): ${reason}`);
        continue;
      }
      claimedSlugs.add(page.slug);
      docPages.push(page);
    }
    // Drop only the skipped pages' own nav entries so the sidebar matches the
    // emitted pages; a kept page that shares a skipped page's slug keeps its link.
    docNav = built.nav.filter((n) => !droppedNav.has(n));
  }

  // README → home page (slug ''), the always-first ungrouped "Home" link. A root
  // `index.md` (docHome) takes precedence over the README home when present.
  // Rendered with the same resolver so prose cross-references resolve too.
  const readmeHome = opts?.readme
    ? buildReadmePage(opts.readme, opts.pkg, resolveLink, resolveTutorial)
    : null;
  const home = docHome ?? readmeHome;
  let homeNav: NavNode | undefined;
  if (home) {
    pages.push(home);
    homeNav = { label: 'Home', slug: home.slug };
  }

  // API pages, grouped into sidebar sections by kind.
  pages.push(...apiPages);

  // Tutorials → guide pages under "Tutorials". Same resolver for cross-refs.
  let tutorialNav: NavNode[] = [];
  if (opts?.tutorials && opts.tutorials.length > 0) {
    const built = buildTutorialPages(opts.tutorials, resolveLink, resolveTutorial);
    // Tutorials slug under `tutorials/<name>`. One can collide with an API/doc
    // page claimed above, or with an earlier tutorial whose name slugifies alike
    // (`foo-bar` and `foo_bar`): skip it and warn, as a doc page is. Its nav node
    // is removed by identity — the page that won the slug keeps its sidebar link
    // (a slug filter would take both down; see the docs block above).
    const droppedNav = new Set<NavNode>();
    for (const page of built.pages) {
      if (claimedSlugs.has(page.slug)) {
        const node = built.navOf.get(page);
        if (node) droppedNav.add(node);
        // Name it by title and `tutorials/<name>` (the raw name, before slugifying).
        const where = built.inputs.get(page)?.path ?? page.slug;
        console.warn(
          `[setu] skipping tutorial "${page.frontmatter.title}" (${where}): its slug "${page.slug}" collides with an existing page`
        );
        continue;
      }
      claimedSlugs.add(page.slug);
      pages.push(page);
    }
    tutorialNav = built.nav.filter((n) => !droppedNav.has(n));
  }

  // Doc pages → prose pages grouped by their doc-group (added after tutorials,
  // matching the prose-page ordering).
  pages.push(...docPages);

  // Source files → hidden viewer pages + a "Source Files" index in the nav.
  let sourceNav: NavNode | undefined;
  if (sourceModel) {
    pages.push(...sourceModel.pages, sourceModel.indexPage);
    sourceNav = sourceModel.navNode;
  }

  // Assemble the sidebar: Home first, then the API/Tutorials/doc-group sections
  // in the configured (or default) order, then Source Files last. `sectionOrder`
  // both filters and orders the API/Tutorials sections; `docGroups` orders the
  // doc-group sections (appended after the API sections).
  const nav = assembleNav({
    apiPages,
    tutorials: tutorialNav,
    docs: docNav,
    docGroups: opts?.docGroups,
    home: homeNav,
    source: sourceNav,
    sectionOrder: opts?.sectionOrder,
    menu: opts?.menu,
    clubSidebarItems: opts?.clubSidebarItems ?? false,
    flavor,
  });

  const manifest: SiteManifest = {
    pages,
    nav,
    buildId: computeBuildId(pages),
    // The locale-independent template: every translatable API slot, deduped in
    // first-seen order. Present on every build (possibly empty); dwar ignores it.
    slots: slotCollector.list(),
  };
  manifest.collapsibleGroups = resolveCollapsibleSections(
    opts?.collapsibleSidebarSections,
    topLevelSectionLabels(nav)
  );
  if (opts?.pkg) manifest.pkg = opts.pkg;
  return manifest;
}

/**
 * Stamp a site for one locale: re-run {@link generateSite} with a slot resolver
 * that substitutes the locale's translations (`messages`, keyed by `apiSlotKey`),
 * falling back to the source text for any gap. This is the per-locale half of the
 * two-phase build — the same doclet walk, re-serialized with translated prose.
 * `messages` carries the `api.*` slot translations for the locale; chrome strings
 * are handled separately by rang/bhasha at render time.
 */
export function stampSite(
  collection: unknown,
  messages: Readonly<Record<string, string>>,
  opts?: GenerateSiteOptions
): SiteManifest {
  return generateSite(collection, {
    ...opts,
    slots: { ...opts?.slots, translate: makeSlotTranslator(messages) },
  });
}

/**
 * Backwards-compatible thin wrapper around `generateSite` that returns each
 * page body as a string. Kept so the legacy `generateMdx` test/import surface
 * keeps working until callers are migrated.
 */
export function generateMdx(collection: unknown): string[] {
  return generateSite(collection).pages.map((p) => p.body);
}

export {
  assembleNav,
  buildClassPage,
  buildContainerPage,
  buildGlobalsPage,
  buildGlobalsView,
  buildNav,
  clubNavTree,
  computeBuildId,
  DEFAULT_SECTION_ORDER,
  DOCS_SECTION,
  enumerateClassLongnames,
  enumerateLongnamesByKind,
  extractHeadings,
  HOME_MENU_ID,
  makePlaygroundResolver,
  renderContainerPage,
  SOURCE_MENU_IDS,
  splitLongnameForSlug,
  TUTORIALS_SECTION,
  type AssembleNavOptions,
  type MenuItem,
  type PlaygroundSiteConfig,
} from './generate-site';

export {
  KNOWN_PROVIDERS,
  parsePlaygroundSpec,
  resolvePlaygroundOpts,
  type PlaygroundOpts,
  type PlaygroundSpec,
} from './playground';

export {
  buildDocPages,
  buildReadmePage,
  buildTutorialPages,
  composeResolvers,
  makeDocResolver,
  makeTutorialResolver,
  parseFrontmatter,
  tutorialsToDocInputs,
  TUTORIALS_GROUP,
  type BuildDocPagesOptions,
  type BuiltDocPages,
  type CrossRefResolver,
  type DocInput,
  type ResolvedTutorial,
  type TutorialInput,
} from './guide-view';

export {
  buildSourceModel,
  detectLanguage,
  firstCodeLine,
  type SourceFileInput,
  type SourceModel,
  type SourceModelOptions,
} from './source-view';

export { SlotCollector, makeSlotTranslator, resolveSlotText, type SlotResolver } from './slots';
