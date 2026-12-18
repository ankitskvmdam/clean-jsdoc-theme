import { describe, it, expect, vi } from 'vitest';
import { default as salty } from '@jsdoc/salty';
import type { NavNode, TDoclet, TJSDocSaltyCollection } from '@clean-jsdoc-theme/utils';
import { generateMdx, generateSite } from '../index';
import {
  buildClassPage,
  buildContainerPage,
  buildGlobalsPage,
  enumerateClassLongnames,
  enumerateLongnamesByKind,
  extractHeadings,
  splitLongnameForSlug,
} from '../generate-site';
import { classViewToMdast } from '../mdast/class-view';
import { getClassView } from '../class-view';
import { getJSDocTaffyData } from './factory';
import { CLASS_EXPRESSION_DOCLETS } from './class-expression-fixture';
import {
  ALIAS_CJS_FILES_DOCLETS,
  ALIAS_COLLISION_DOCLETS,
  ALIAS_DOCLETS,
  ALIAS_MODULE_DOCLETS,
  ALIAS_REPLACEMENT_DOCLETS,
} from './alias-fixture';

function makeCollection(items: unknown[]): TJSDocSaltyCollection<TDoclet> {
  return salty.taffy(items) as unknown as TJSDocSaltyCollection<TDoclet>;
}

describe('splitLongnameForSlug', () => {
  it('splits on JSDoc separators', () => {
    expect(splitLongnameForSlug('module:CoreSchema~BaseEntity')).toEqual([
      'module',
      'CoreSchema',
      'BaseEntity',
    ]);
    expect(splitLongnameForSlug('Foo.Bar#baz')).toEqual(['Foo', 'Bar', 'baz']);
    expect(splitLongnameForSlug('DataProcessor')).toEqual(['DataProcessor']);
  });

  it('drops empty parts', () => {
    expect(splitLongnameForSlug('::Foo')).toEqual(['Foo']);
  });
});

describe('enumerateClassLongnames', () => {
  it('returns unique documented class longnames from the fixture', () => {
    const longnames = enumerateClassLongnames(getJSDocTaffyData());
    // ISerializable is modeled as `kind: 'interface'`; its only `kind: 'class'`
    // doclet in the fixture is undocumented, so it is correctly excluded.
    expect(longnames).toContain('DataProcessor');
    expect(longnames).toContain('User');
    expect(longnames).toContain('module:CoreSchema~BaseEntity');
    expect(new Set(longnames).size).toBe(longnames.length);
  });
});

describe('enumerateLongnamesByKind', () => {
  it('returns documented longnames for each container kind', () => {
    const c = getJSDocTaffyData();
    expect(enumerateLongnamesByKind(c, 'module')).toEqual(
      expect.arrayContaining(['module:CoreSchema', 'module:UserService'])
    );
    expect(enumerateLongnamesByKind(c, 'namespace')).toEqual(
      expect.arrayContaining(['Utils', 'MathUtils'])
    );
    expect(enumerateLongnamesByKind(c, 'interface')).toContain('module:CoreSchema~ISerializable');
    expect(enumerateLongnamesByKind(c, 'mixin')).toContain('LoggerMixin');
  });

  it('matches enumerateClassLongnames for kind: class', () => {
    const c = getJSDocTaffyData();
    expect(enumerateLongnamesByKind(c, 'class')).toEqual(enumerateClassLongnames(c));
  });
});

describe('buildContainerPage (non-class kinds)', () => {
  it('builds a module page with kind/slug/title', () => {
    const page = buildContainerPage(getJSDocTaffyData(), 'module:UserService', 'module')!;
    expect(page).not.toBeNull();
    expect(page.frontmatter.kind).toBe('module');
    expect(page.frontmatter.longname).toBe('module:UserService');
    expect(page.slug).toBe('module/userservice');
  });

  it('builds a namespace page', () => {
    const page = buildContainerPage(getJSDocTaffyData(), 'Utils', 'namespace')!;
    expect(page.frontmatter.kind).toBe('namespace');
    expect(page.slug).toBe('utils');
  });

  it('builds an interface page with module-scoped slug', () => {
    const page = buildContainerPage(
      getJSDocTaffyData(),
      'module:CoreSchema~ISerializable',
      'interface'
    )!;
    expect(page.frontmatter.kind).toBe('interface');
    expect(page.slug).toBe('module/coreschema/iserializable');
  });

  it('builds a mixin page', () => {
    const page = buildContainerPage(getJSDocTaffyData(), 'LoggerMixin', 'mixin')!;
    expect(page.frontmatter.kind).toBe('mixin');
    expect(page.slug).toBe('loggermixin');
  });

  it('returns null when no doclet of the kind matches', () => {
    expect(buildContainerPage(getJSDocTaffyData(), 'Nope', 'module')).toBeNull();
  });

  it('builds a record typedef page rendering its type and properties', () => {
    const page = buildContainerPage(getJSDocTaffyData(), 'module:CoreSchema~Point', 'typedef')!;
    expect(page).not.toBeNull();
    expect(page.frontmatter.kind).toBe('typedef');
    expect(page.frontmatter.longname).toBe('module:CoreSchema~Point');
    expect(page.slug).toBe('module/coreschema/point');
    // `@type {Object}` and the `@property` list (x, y) render in the body.
    expect(page.body).toContain('**Type**');
    expect(page.body).toContain('**Properties**');
    expect(page.body).toContain('`x`');
    expect(page.body).toContain('`y`');
  });

  it('builds a function/callback typedef page rendering its params and returns', () => {
    const page = buildContainerPage(
      getJSDocTaffyData(),
      'module:CoreSchema~DataHandler',
      'typedef'
    )!;
    expect(page).not.toBeNull();
    expect(page.frontmatter.kind).toBe('typedef');
    expect(page.slug).toBe('module/coreschema/datahandler');
    // A function-signature typedef has no Constructor section, so its
    // params/returns must render in the body (unlike a class).
    expect(page.body).toContain('**Parameters**');
    expect(page.body).toContain('`chunk`');
    expect(page.body).toContain('`index`');
    expect(page.body).toContain('**Returns**');
  });
});

describe('extractHeadings', () => {
  it('extracts h2-h6 with slugified ids and skips h1', () => {
    const view = getClassView(getJSDocTaffyData(), 'DataProcessor')!;
    const tree = classViewToMdast(view);
    const headings = extractHeadings(tree);
    expect(headings.length).toBeGreaterThan(0);
    for (const h of headings) {
      expect(h.depth).toBeGreaterThanOrEqual(2);
      expect(h.depth).toBeLessThanOrEqual(6);
      expect(h.id).toMatch(/^[a-z0-9-]+$/);
      expect(h.text.length).toBeGreaterThan(0);
    }
  });

  it('dedupes duplicate slugs within a page', () => {
    const tree = {
      type: 'root' as const,
      children: [
        {
          type: 'heading' as const,
          depth: 2 as const,
          children: [{ type: 'text' as const, value: 'foo' }],
        },
        {
          type: 'heading' as const,
          depth: 3 as const,
          children: [{ type: 'text' as const, value: 'foo' }],
        },
      ],
    };
    const headings = extractHeadings(tree);
    expect(headings.map((h) => h.id)).toEqual(['foo', 'foo-1']);
  });

  it('reads a hard line break as a space, as the rendered heading does', () => {
    const tree = {
      type: 'root' as const,
      children: [
        {
          type: 'heading' as const,
          depth: 2 as const,
          children: [
            { type: 'text' as const, value: 'a' },
            { type: 'break' as const },
            { type: 'text' as const, value: 'b' },
          ],
        },
      ],
    };
    const [heading] = extractHeadings(tree);
    expect({ text: heading.text, id: heading.id }).toEqual({ text: 'a b', id: 'a-b' });
  });

  it('gives punctuation/emoji-only headings a deduped fallback id, never `id=""`', () => {
    const heading = (value: string) => ({
      type: 'heading' as const,
      depth: 2 as const,
      children: [{ type: 'text' as const, value }],
    });
    const tree = {
      type: 'root' as const,
      children: ['$', '🚀', '🚀', 'Intro', 'Intro'].map(heading),
    };
    expect(extractHeadings(tree).map((h) => h.id)).toEqual([
      'section--24',
      'section--1f680',
      'section--1f680-1',
      'intro',
      'intro-1',
    ]);
  });

  it('keeps a member `$` and a prose `## $` on distinct ids', () => {
    const tree = {
      type: 'root' as const,
      children: [
        {
          type: 'heading' as const,
          depth: 2 as const,
          children: [{ type: 'text' as const, value: '$' }],
        },
        {
          type: 'mdxJsxFlowElement' as const,
          name: 'MemberHeading',
          attributes: [
            { type: 'mdxJsxAttribute' as const, name: 'id', value: 'member--24' },
            { type: 'mdxJsxAttribute' as const, name: 'depth', value: '3' },
            { type: 'mdxJsxAttribute' as const, name: 'name', value: '$' },
          ],
          children: [],
        },
      ],
    } as unknown as Parameters<typeof extractHeadings>[0];
    expect(extractHeadings(tree).map((h) => h.id)).toEqual(['section--24', 'member--24']);
  });

  it('skips a lone h1 (it is the page title)', () => {
    const tree = {
      type: 'root' as const,
      children: [
        {
          type: 'heading' as const,
          depth: 1 as const,
          children: [{ type: 'text' as const, value: 'Title' }],
        },
        {
          type: 'heading' as const,
          depth: 2 as const,
          children: [{ type: 'text' as const, value: 'Section' }],
        },
      ],
    };
    const headings = extractHeadings(tree);
    expect(headings.map((h) => [h.depth, h.text])).toEqual([[2, 'Section']]);
  });

  it('includes h1s when a page has two or more (h1 as section structure)', () => {
    const tree = {
      type: 'root' as const,
      children: [
        {
          type: 'heading' as const,
          depth: 1 as const,
          children: [{ type: 'text' as const, value: 'One' }],
        },
        {
          type: 'heading' as const,
          depth: 2 as const,
          children: [{ type: 'text' as const, value: 'Sub' }],
        },
        {
          type: 'heading' as const,
          depth: 1 as const,
          children: [{ type: 'text' as const, value: 'Two' }],
        },
      ],
    };
    const headings = extractHeadings(tree);
    expect(headings.map((h) => [h.depth, h.text, h.id])).toEqual([
      [1, 'One', 'one'],
      [2, 'Sub', 'sub'],
      [1, 'Two', 'two'],
    ]);
  });

  it('runs multiple h1s through the dedup registry', () => {
    const tree = {
      type: 'root' as const,
      children: [
        {
          type: 'heading' as const,
          depth: 1 as const,
          children: [{ type: 'text' as const, value: 'dup' }],
        },
        {
          type: 'heading' as const,
          depth: 1 as const,
          children: [{ type: 'text' as const, value: 'dup' }],
        },
      ],
    };
    expect(extractHeadings(tree).map((h) => h.id)).toEqual(['dup', 'dup-1']);
  });

  describe('footnote references (#357)', () => {
    // How `[^n]` reaches setu's tree: a link to `#user-content-fn-n` whose text is the number.
    const ref = (n: number) => ({
      type: 'link',
      url: `#user-content-fn-${n}`,
      children: [{ type: 'text', value: String(n) }],
    });
    const text = (value: string) => ({ type: 'text', value });
    const h2 = (...children: unknown[]) => ({ type: 'heading', depth: 2, children });
    const run = (...headings: unknown[]) =>
      extractHeadings({ type: 'root', children: headings } as unknown as Parameters<
        typeof extractHeadings
      >[0]).map((h) => ({
        text: h.text,
        id: h.id,
      }));

    it('leaves the footnote number out of the label but keeps it in the id', () => {
      expect(run(h2(text('Intro'), ref(1)))).toEqual([{ text: 'Intro', id: 'intro1' }]);
    });

    it('trims the space before a trailing footnote reference', () => {
      expect(run(h2(text('Intro '), ref(1)))).toEqual([{ text: 'Intro', id: 'intro-1' }]);
    });

    it('collapses the spaces left by a footnote reference mid-heading', () => {
      expect(run(h2(text('A'), ref(1), text(' B'), ref(2)))).toEqual([
        { text: 'A B', id: 'a1-b2' },
      ]);
      expect(run(h2(text('A '), ref(1), text(' B')))).toEqual([{ text: 'A B', id: 'a-1-b' }]);
    });

    it('skips footnote references nested in emphasis or strong', () => {
      expect(run(h2({ type: 'emphasis', children: [text('Intro'), ref(1)] }))).toEqual([
        { text: 'Intro', id: 'intro1' },
      ]);
      expect(run(h2({ type: 'strong', children: [text('Intro'), ref(1)] }))).toEqual([
        { text: 'Intro', id: 'intro1' },
      ]);
    });

    it('keeps a heading that is only a footnote reference, labelled by its number', () => {
      expect(run(h2(ref(1)))).toEqual([{ text: '1', id: '1' }]);
    });

    it('keeps the text of ordinary links', () => {
      expect(
        run(
          h2({ type: 'link', url: '#intro', children: [text('Intro')] }),
          h2({ type: 'link', url: '#user-content-other', children: [text('x')] })
        )
      ).toEqual([
        { text: 'Intro', id: 'intro' },
        { text: 'x', id: 'x' },
      ]);
    });

    it('dedupes ids from the footnote-bearing text', () => {
      expect(run(h2(text('Intro'), ref(1)), h2(text('Intro1'))).map((h) => h.id)).toEqual([
        'intro1',
        'intro1-1',
      ]);
    });
  });
});

describe('buildClassPage', () => {
  it('returns null for an unknown longname', () => {
    expect(buildClassPage(getJSDocTaffyData(), 'DoesNotExist')).toBeNull();
  });

  it('produces a page with body, frontmatter, slug, and headings', () => {
    const page = buildClassPage(getJSDocTaffyData(), 'DataProcessor')!;
    expect(page.slug).toBe('dataprocessor');
    expect(page.frontmatter.title).toBe('DataProcessor');
    expect(page.frontmatter.kind).toBe('class');
    expect(page.frontmatter.longname).toBe('DataProcessor');
    expect(page.body.length).toBeGreaterThan(0);
    expect(page.body).toMatch(/^---\n/);
    expect(page.headings && page.headings.length).toBeGreaterThan(0);
    expect(page.mdast?.type).toBe('root');
  });

  it('produces the module-scoped slug for nested classes', () => {
    const page = buildClassPage(getJSDocTaffyData(), 'module:CoreSchema~BaseEntity')!;
    expect(page.slug).toBe('module/coreschema/baseentity');
    expect(page.frontmatter.longname).toBe('module:CoreSchema~BaseEntity');
  });
});

describe('buildGlobalsPage', () => {
  it('aggregates global-scope non-container symbols into one page', () => {
    const page = buildGlobalsPage(getJSDocTaffyData())!;
    expect(page).not.toBeNull();
    expect(page.slug).toBe('global');
    expect(page.frontmatter.kind).toBe('global');
    expect(page.frontmatter.title).toBe('Globals');
    expect(page.body).toMatch(/^---\n/);
    // Page H1 is "Globals".
    expect(page.body).toContain('# Globals');
    // Global functions and constants render as member sections — each a
    // <MemberHeading> whose `name` attribute carries the symbol name.
    expect(page.body).toContain('name="init"');
    expect(page.body).toContain('name="sum"');
    expect(page.body).toContain('name="MAX_USERS"');
    // The global enum constant renders too.
    expect(page.body).toContain('name="Roles"');
    // Global functions are headed "Functions", not the class page's
    // "Instance Methods" (#375).
    expect(page.body).toContain('## Functions');
    expect(page.body).not.toContain('Instance Methods');
    // A global `const` is listed with the variables under Members, not Other.
    const members = page.body.split('\n## ').find((s) => s.startsWith('Members\n')) ?? '';
    expect(members).toContain('name="MAX_USERS"');
    expect(page.body).not.toContain('## Other');
  });

  it('lists global functions under Functions, never Instance Methods (#375)', () => {
    const manifest = generateSite(makeCollection(CLASS_EXPRESSION_DOCLETS));
    const page = manifest.pages.find((p) => p.slug === 'global')!;
    expect(page).toBeDefined();
    const body = page.body;
    expect(body).toContain('## Functions');
    expect(body).toContain('## Members');
    expect(body).not.toContain('Instance Methods');
    expect(body).not.toContain('Static Methods');
    expect(body).not.toContain('Instance Fields');
    const section = (title: string) =>
      body.split('\n## ').find((s) => s.startsWith(`${title}\n`)) ?? '';
    const functions = section('Functions');
    // Plain global functions and the class-expression methods JSDoc reports as
    // globals (`r`/`sr` of an argument-position class, `q`/`sq` of an
    // object-property class) all land under Functions.
    for (const name of ['register', 'plain', 'r', 'sr', 'q', 'sq']) {
      expect(functions).toContain(`name="${name}"`);
    }
    expect(section('Members')).toContain('name="counter"');
    expect(page.headings).toContainEqual(expect.objectContaining({ depth: 2, text: 'Functions' }));
    // The class-expression methods stay on Globals: no class page is invented.
    expect(manifest.pages.some((p) => /(^|\/)(o|obj)$/i.test(p.slug))).toBe(false);
    expect(
      manifest.pages.filter((p) => p.slug !== 'global').some((p) => p.body.includes('name="q"'))
    ).toBe(false);
  });

  it('does not pull global-scope container/typedef symbols into the globals page', () => {
    // The fixture has global-scope classes, a mixin, namespaces, and typedefs;
    // those get their own pages and must be excluded here. Build a collection
    // of one global class + one global typedef + one global function; only the
    // function should surface.
    const collection = makeCollection([
      {
        kind: 'class',
        name: 'GlobalWidget',
        longname: 'GlobalWidget',
        scope: 'global',
        comment: '/** cls */',
        classdesc: 'A class.',
      },
      {
        kind: 'typedef',
        name: 'GlobalAlias',
        longname: 'GlobalAlias',
        scope: 'global',
        comment: '/** td */',
        type: { names: ['string'] },
      },
      {
        kind: 'function',
        name: 'globalHelper',
        longname: 'globalHelper',
        scope: 'global',
        comment: '/** fn */',
        description: 'A helper.',
      },
    ]);
    const page = buildGlobalsPage(collection)!;
    expect(page).not.toBeNull();
    expect(page.body).toContain('name="globalHelper"');
    expect(page.body).not.toContain('GlobalWidget');
    expect(page.body).not.toContain('GlobalAlias');
  });

  it('returns null when there are no qualifying globals', () => {
    const collection = makeCollection([
      {
        kind: 'class',
        name: 'OnlyClass',
        longname: 'OnlyClass',
        scope: 'global',
        comment: '/** cls */',
        classdesc: 'A class.',
      },
    ]);
    expect(buildGlobalsPage(collection)).toBeNull();
  });
});

describe('generateSite', () => {
  it('returns a SiteManifest with at least one page', () => {
    const manifest = generateSite(getJSDocTaffyData());
    expect(manifest.pages.length).toBeGreaterThanOrEqual(1);
  });

  it('every page has a slug, body, and title', () => {
    const manifest = generateSite(getJSDocTaffyData());
    for (const page of manifest.pages) {
      expect(page.slug).toBeTruthy();
      expect(page.body).toBeTruthy();
      expect(page.frontmatter.title).toBeTruthy();
    }
  });

  it('all page slugs are unique', () => {
    const manifest = generateSite(getJSDocTaffyData());
    const slugs = manifest.pages.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('produces nav with one entry per page, grouped by kind then alphabetical', () => {
    const manifest = generateSite(getJSDocTaffyData());
    expect(manifest.nav.length).toBe(manifest.pages.length);
    // Nav is ordered by group display order (Modules, Namespaces, …) and then
    // alphabetically by label within each group. Assert that ordering: for each
    // adjacent pair the (order, label) tuple is non-decreasing.
    const nav = manifest.nav;
    for (let i = 1; i < nav.length; i++) {
      const prev = nav[i - 1];
      const cur = nav[i];
      const po = prev.order ?? 0;
      const co = cur.order ?? 0;
      expect(po).toBeLessThanOrEqual(co);
      if (po === co) {
        expect(prev.label.localeCompare(cur.label)).toBeLessThanOrEqual(0);
      }
    }
    // Every nav slug matches a page slug.
    const slugSet = new Set(manifest.pages.map((p) => p.slug));
    for (const node of nav) {
      expect(node.slug).toBeDefined();
      expect(slugSet.has(node.slug!)).toBe(true);
    }
  });

  it('buildId is non-empty and its hash suffix is stable across calls', () => {
    const a = generateSite(getJSDocTaffyData());
    const b = generateSite(getJSDocTaffyData());
    expect(a.buildId).toBeTruthy();
    const hashA = a.buildId.split('-').pop();
    const hashB = b.buildId.split('-').pop();
    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^[a-f0-9]{8}$/);
  });

  it('surfaces pkg metadata when provided', () => {
    const manifest = generateSite(getJSDocTaffyData(), {
      pkg: { name: 'foo', version: '1.0.0' },
    });
    expect(manifest.pkg).toEqual({ name: 'foo', version: '1.0.0' });
  });

  it('omits pkg when not provided', () => {
    const manifest = generateSite(getJSDocTaffyData());
    expect(manifest.pkg).toBeUndefined();
  });

  it('emits container pages for module/namespace/interface/mixin with correct kind + slug', () => {
    const manifest = generateSite(getJSDocTaffyData());
    const byKind = (k: string) => manifest.pages.filter((p) => p.frontmatter.kind === k);

    const modules = byKind('module');
    expect(modules.map((p) => p.frontmatter.longname)).toEqual(
      expect.arrayContaining(['module:CoreSchema', 'module:UserService'])
    );
    for (const p of modules) expect(p.slug.startsWith('module/')).toBe(true);

    const namespaces = byKind('namespace');
    expect(namespaces.map((p) => p.frontmatter.longname)).toEqual(
      expect.arrayContaining(['Utils', 'MathUtils'])
    );

    const interfaces = byKind('interface');
    expect(interfaces.map((p) => p.frontmatter.longname)).toContain(
      'module:CoreSchema~ISerializable'
    );

    const mixins = byKind('mixin');
    expect(mixins.map((p) => p.frontmatter.longname)).toContain('LoggerMixin');

    // Classes still render.
    expect(byKind('class').map((p) => p.frontmatter.longname)).toContain('DataProcessor');

    // Typedef pages render with kind:'typedef'; module-scoped typedefs slug
    // under module/.
    const typedefs = byKind('typedef');
    expect(typedefs.map((p) => p.frontmatter.longname)).toEqual(
      expect.arrayContaining(['module:CoreSchema~Point', 'module:CoreSchema~DataHandler'])
    );
    const point = typedefs.find((p) => p.frontmatter.longname === 'module:CoreSchema~Point')!;
    expect(point.slug).toBe('module/coreschema/point');
  });

  it('includes the aggregated globals page + a nav entry under the Globals group', () => {
    const manifest = generateSite(getJSDocTaffyData());
    const globalPage = manifest.pages.find((p) => p.slug === 'global');
    expect(globalPage).toBeDefined();
    expect(globalPage!.frontmatter.kind).toBe('global');
    expect(globalPage!.frontmatter.title).toBe('Globals');

    const globalNav = manifest.nav.find((n) => n.slug === 'global');
    expect(globalNav).toBeDefined();
    expect(globalNav!.group).toBe('Globals');
  });

  it('merges pages that collide on slug, keeping the first kind and recovering both bodies (no warning)', () => {
    // Synthesize a collision: a `namespace` and a `class` whose longnames slug
    // identically ("Widget"). namespace is iterated before class, so it is the
    // merge base — its kind wins, but the class's body merges in (no drop).
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const collection = makeCollection([
      {
        kind: 'namespace',
        name: 'Widget',
        longname: 'Widget',
        scope: 'global',
        comment: '/** ns */',
        description: 'A widget namespace.',
      },
      {
        kind: 'class',
        name: 'Widget',
        longname: 'Widget',
        scope: 'global',
        comment: '/** cls */',
        classdesc: 'A widget class.',
      },
    ]);

    const manifest = generateSite(collection);
    const widgets = manifest.pages.filter((p) => p.slug === 'widget');
    expect(widgets.length).toBe(1);
    expect(widgets[0].frontmatter.kind).toBe('namespace');
    // Merge, not skip: no "skipping duplicate page slug" warning is emitted.
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('skipping duplicate page slug'));
    // No duplicate slugs across the whole manifest.
    const slugs = manifest.pages.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    warn.mockRestore();
  });

  it('keeps HTML comment text out of the frontmatter description', () => {
    const collection = makeCollection([
      {
        kind: 'namespace',
        name: 'Widget',
        longname: 'Widget',
        scope: 'global',
        comment: '/** ns */',
        description: '<p>Before <!-- <tabs><tab>HIDDEN</tab></tabs> a > b --> after.</p>',
      },
    ]);
    const page = generateSite(collection).pages.find((p) => p.slug === 'widget');
    expect(page?.frontmatter.description).toBe('Before after.');
  });

  it('keeps a <!-- inside an attribute value out of the description comment scan', () => {
    const collection = makeCollection([
      {
        kind: 'namespace',
        name: 'Widget',
        longname: 'Widget',
        scope: 'global',
        comment: '/** ns */',
        description: '<p><a title="<!--" href="u">L</a> Promise<User> <!-- c --> end</p>',
      },
    ]);
    const page = generateSite(collection).pages.find((p) => p.slug === 'widget');
    // The comment is gone and the text after it kept; the literal `<User>` stays
    // too (escaped by escapeLiteralTags before the tag strip).
    expect(page?.frontmatter.description).toBe('L Promise<User> end');
  });

  it('headings on at least one page are non-empty with slug-cased ids', () => {
    const manifest = generateSite(getJSDocTaffyData());
    const pageWithHeadings = manifest.pages.find((p) => (p.headings?.length ?? 0) > 0);
    expect(pageWithHeadings).toBeDefined();
    for (const h of pageWithHeadings!.headings!) {
      expect(h.text.length).toBeGreaterThan(0);
      expect(h.id).toMatch(/^[a-z0-9-]+$/);
      expect(h.id).not.toMatch(/\s/);
    }
  });
});

describe("generateSite — members of an @alias'd nested class (real JSDoc output, #374)", () => {
  const pageOf = (items: unknown[], slug: string) =>
    generateSite(makeCollection(items)).pages.find((p) => p.slug === slug);
  const section = (body: string, title: string) =>
    body.split('\n## ').find((s) => s.startsWith(`${title}\n`)) ?? '';

  it('lists every member on the alias page, under its usual section', () => {
    const body = pageOf(ALIAS_DOCLETS, 'other')!.body;
    expect(body).toContain('## Constructor');
    expect(section(body, 'Instance Methods')).toContain('id="m"');
    expect(section(body, 'Static Methods')).toContain('id="s"');
    expect(section(body, 'Static Methods')).toContain('id="late"');
    expect(section(body, 'Instance Fields')).toContain('id="f"');
    expect(section(body, 'Instance Fields')).toContain('id="g"');
    expect(section(body, 'Events')).toContain('id="ev"');
    expect(section(body, 'Other')).toContain('name="Opts"');
    expect(pageOf(ALIAS_DOCLETS, 'other/opts')).toBeDefined();
  });

  it('no longer lists a global alias as a member of its original namespace', () => {
    const body = pageOf(ALIAS_DOCLETS, 'ns')!.body;
    expect(body).not.toContain('id="other"');
  });

  it('a subclass extending the alias inherits the moved members', () => {
    const body = pageOf(ALIAS_DOCLETS, 'sub')!.body;
    expect(body).toContain('name="m"');
    expect(body).toContain('[`Other`](/other)');
  });

  it('links by the original or the alias name resolve to the alias page', () => {
    const body = pageOf(ALIAS_DOCLETS, 'other')!.body;
    expect(body).toContain('(/other#m)');
    expect(body).toContain('(/other#s)');
  });

  it('a dotted alias moves members and nested classes, depth included', () => {
    const pub = pageOf(ALIAS_DOCLETS, 'ns/pub')!.body;
    expect(pub).toContain('name="m"');
    expect(pub).toContain('name="Inner"');
    expect(pageOf(ALIAS_DOCLETS, 'ns/pub/inner')!.body).toContain('name="im"');
    expect(pageOf(ALIAS_DOCLETS, 'ns/in/foo/inner')).toBeUndefined();
  });

  it('an ES5 @class with @alias gets its prototype and static methods', () => {
    const body = pageOf(ALIAS_DOCLETS, 'es')!.body;
    expect(section(body, 'Instance Methods')).toContain('id="pm"');
    expect(section(body, 'Static Methods')).toContain('id="sm"');
    expect(body).toContain('name="tp"');
  });

  it('control: an aliased class declaration is unchanged', () => {
    const body = pageOf(ALIAS_DOCLETS, 'bar')!.body;
    expect(section(body, 'Instance Methods')).toContain('id="bm"');
  });

  it('attributes members by position when two classes claim one name', () => {
    const other = pageOf(ALIAS_COLLISION_DOCLETS, 'other')!.body;
    expect(other).toContain('name="m"');
    const foo = pageOf(ALIAS_COLLISION_DOCLETS, 'ns/foo')!.body;
    expect(foo).toContain('name="m2"');
    expect(foo).not.toContain('name="m"');
    expect(pageOf(ALIAS_COLLISION_DOCLETS, 'a')!.body).toContain('name="am"');
    expect(pageOf(ALIAS_COLLISION_DOCLETS, 'b')!.body).toContain('name="bm"');
  });

  it('an original name does not make a short-name link ambiguous', () => {
    const at = (filename: string, lineno: number, code: string) => ({
      filename,
      path: '/src',
      lineno,
      columnno: 0,
      code: { name: code },
    });
    const m = generateSite(
      makeCollection([
        {
          kind: 'namespace',
          name: 'Ns',
          longname: 'Ns',
          scope: 'global',
          meta: at('a.js', 1, 'Ns'),
        },
        {
          kind: 'class',
          name: 'Other',
          longname: 'Other',
          scope: 'global',
          alias: 'Other',
          meta: at('a.js', 3, 'Ns.Foo'),
        },
        {
          kind: 'function',
          name: 'm',
          longname: 'Ns.Foo#m',
          memberof: 'Ns.Foo',
          scope: 'instance',
          description: 'See {@link Foo} and {@link Ns.Foo}.',
          meta: at('a.js', 5, 'Ns.Foo#m'),
        },
        {
          kind: 'namespace',
          name: 'Lib',
          longname: 'Lib',
          scope: 'global',
          meta: at('b.js', 1, 'Lib'),
        },
        {
          kind: 'function',
          name: 'Foo',
          longname: 'Lib.Foo',
          memberof: 'Lib',
          scope: 'static',
          meta: at('b.js', 3, 'Lib.Foo'),
        },
      ])
    );
    const body = m.pages.find((p) => p.slug === 'other')!.body;
    expect(body).toContain('[Foo](/lib#foo)');
    expect(body).toContain('[Ns.Foo](/other)');
  });

  it('a per-file original never pulls in another file’s members', () => {
    const a = pageOf(ALIAS_CJS_FILES_DOCLETS, 'a')!.body;
    expect(a).toContain('name="m"');
    expect(a).not.toContain('dfn');
  });

  it('an uncommented reassignment keeps the members after it off the alias page', () => {
    const body = pageOf(ALIAS_REPLACEMENT_DOCLETS, 'other')!.body;
    expect(body).toContain('name="m"');
    expect(body).toContain('name="om"');
    expect(body).not.toContain('name="m2"');
    expect(body).not.toContain('name="nm"');
  });

  it('an aliased class exported from a @module gets its methods', () => {
    expect(pageOf(ALIAS_MODULE_DOCLETS, 'module/m/bar')!.body).toContain('name="m"');
    expect(pageOf(ALIAS_MODULE_DOCLETS, 'module/c/baz')!.body).toContain('name="cm"');
  });
});

describe('generateSite — docs', () => {
  it('emits doc pages at clean (unprefixed) slugs with their group + order', () => {
    const manifest = generateSite(getJSDocTaffyData(), {
      docs: [
        { path: 'getting-started', content: '# Getting Started\n\nWelcome.', type: 'markdown' },
        {
          path: 'guides/advanced',
          content: '---\ngroup: Guides\norder: 2\n---\n# Advanced\n\nDeep.',
          type: 'markdown',
        },
      ],
      defaultDocGroup: 'Docs',
    });

    const gs = manifest.pages.find((p) => p.slug === 'getting-started')!;
    expect(gs).toBeDefined();
    expect(gs.frontmatter.kind).toBe('guide');
    // Root-level file with no frontmatter group → defaultDocGroup.
    expect(gs.frontmatter.group).toBe('Docs');

    const adv = manifest.pages.find((p) => p.slug === 'guides/advanced')!;
    expect(adv).toBeDefined();
    expect(adv.frontmatter.group).toBe('Guides');
    expect(adv.frontmatter.order).toBe(2);

    // Nav entries land in their own doc-group sections.
    const gsNav = manifest.nav.find((n) => n.slug === 'getting-started')!;
    expect(gsNav.group).toBe('Docs');
    const advNav = manifest.nav.find((n) => n.slug === 'guides/advanced')!;
    expect(advNav.group).toBe('Guides');
  });

  it('orders doc-group sidebar sections by docGroups (after the API sections)', () => {
    const manifest = generateSite(getJSDocTaffyData(), {
      docs: [
        { path: 'a', content: '# A', type: 'markdown', group: 'Beta' },
        { path: 'b', content: '# B', type: 'markdown', group: 'Alpha' },
      ],
      docGroups: ['Alpha', 'Beta'],
    });
    const groups = manifest.nav.map((n) => n.group);
    expect(groups.indexOf('Alpha')).toBeLessThan(groups.indexOf('Beta'));
    // Doc groups render after the API sections (e.g. Classes).
    expect(groups.indexOf('Classes')).toBeLessThan(groups.indexOf('Alpha'));
  });

  it('makes a root index.md the home page, overriding the README home', () => {
    const manifest = generateSite(getJSDocTaffyData(), {
      readme: '<h1>Readme Home</h1><p>From README.</p>',
      docs: [{ path: 'index', content: '# Doc Home\n\nFrom index.md.', type: 'markdown' }],
    });
    const homes = manifest.pages.filter((p) => p.slug === '');
    // Exactly one home page survives.
    expect(homes).toHaveLength(1);
    expect(homes[0].frontmatter.kind).toBe('index');
    // It is the doc home, not the README home.
    expect(homes[0].body).toContain('Doc Home');
    expect(homes[0].body).not.toContain('From README.');
    // Home nav entry still present, exactly once.
    expect(manifest.nav.filter((n) => n.slug === '')).toHaveLength(1);
  });

  it('falls back to the README home when there is no root index.md', () => {
    const manifest = generateSite(getJSDocTaffyData(), {
      readme: '<h1>Readme Home</h1><p>From README.</p>',
      docs: [{ path: 'guide', content: '# Guide', type: 'markdown' }],
    });
    const homes = manifest.pages.filter((p) => p.slug === '');
    expect(homes).toHaveLength(1);
    expect(homes[0].body).toContain('From README.');
  });

  it('skips a doc whose slug collides with an existing API page (no throw, no dup)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // `global` is the globals page slug; a doc named `global` must be skipped.
    const manifest = generateSite(getJSDocTaffyData(), {
      docs: [
        { path: 'global', content: '# Shadow', type: 'markdown' },
        { path: 'safe-doc', content: '# Safe', type: 'markdown' },
      ],
    });
    // The colliding doc did not replace the globals page.
    const globalPages = manifest.pages.filter((p) => p.slug === 'global');
    expect(globalPages).toHaveLength(1);
    expect(globalPages[0].frontmatter.kind).toBe('global');
    // The non-colliding doc survived.
    expect(manifest.pages.some((p) => p.slug === 'safe-doc')).toBe(true);
    // No nav entry for the skipped doc.
    expect(manifest.nav.some((n) => n.slug === 'global' && n.group !== 'Globals')).toBe(false);
    // Warned, did not throw; all slugs remain unique.
    // Named by title and, with no `source`, its docs-relative path.
    expect(warn).toHaveBeenCalledWith(
      '[setu] skipping doc page "Global" (global): its slug "global" collides with an existing page'
    );
    const slugs = manifest.pages.map((p) => p.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    warn.mockRestore();
  });

  it('keeps the first doc and its sidebar entry when a later doc shares its slug', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // `foo-bar` and `foo_bar` both slugify to `foo-bar`: the first is built and
    // the second skipped, and the skip must not take the kept page's link too.
    const manifest = generateSite(getJSDocTaffyData(), {
      docs: [
        {
          path: 'foo-bar',
          source: 'docs/foo-bar.md',
          content: '---\ntitle: Hyphen\n---\n# Hyphen',
          type: 'markdown',
        },
        {
          path: 'foo_bar',
          source: 'docs/foo_bar.md',
          content: '---\ntitle: Underscore\n---\n# Underscore',
          type: 'markdown',
        },
      ],
      defaultDocGroup: 'Docs',
    });
    const fooPages = manifest.pages.filter((p) => p.slug === 'foo-bar');
    expect(fooPages).toHaveLength(1);
    expect(fooPages[0].frontmatter.title).toBe('Hyphen');
    expect(warn).toHaveBeenCalledWith(
      '[setu] skipping doc page "Underscore" (docs/foo_bar.md): its slug "foo-bar" collides with an existing page'
    );
    const fooNav = manifest.nav.filter((n) => n.slug === 'foo-bar');
    expect(fooNav).toHaveLength(1);
    expect(fooNav[0].label).toBe('Hyphen');
    expect(fooNav[0].group).toBe('Docs');
    warn.mockRestore();
  });

  it('gives a doc skipped behind a hidden doc of the same slug no sidebar entry', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const manifest = generateSite(getJSDocTaffyData(), {
      docs: [
        { path: 'a', content: '---\nhidden: true\n---\n# Hidden', type: 'markdown' },
        { path: 'A', content: '# Visible', type: 'markdown' },
      ],
    });
    const aPages = manifest.pages.filter((p) => p.slug === 'a');
    expect(aPages).toHaveLength(1);
    expect(aPages[0].frontmatter.hidden).toBe(true);
    expect(manifest.nav.some((n) => n.slug === 'a')).toBe(false);
    warn.mockRestore();
  });

  it('names a doc whose slug is empty by its title and source file, not `slug ""`', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // `!!!` slugifies to '' (the home slug) but is not the root index.md.
    generateSite(getJSDocTaffyData(), {
      docs: [
        {
          path: '!!!',
          source: 'docs/bangs.md',
          title: 'Bangs',
          content: '# Bangs',
          type: 'markdown',
        },
      ],
    });
    const messages = warn.mock.calls.map((c) => String(c[0]));
    const skip = messages.find((m) => m.includes('skipping doc page'));
    expect(skip).toBe(
      '[setu] skipping doc page "Bangs" (docs/bangs.md): its slug is empty, which would collide with the home page'
    );
    expect(messages.some((m) => m.includes('slug ""'))).toBe(false);
    warn.mockRestore();
  });

  it('falls back to the docs-relative path when a skipped doc has no source', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    generateSite(getJSDocTaffyData(), {
      docs: [{ path: '!!!', title: 'Bangs', content: '# Bangs', type: 'markdown' }],
    });
    const skip = warn.mock.calls.map((c) => String(c[0])).find((m) => m.includes('skipping'));
    expect(skip).toBe(
      '[setu] skipping doc page "Bangs" (!!!): its slug is empty, which would collide with the home page'
    );
    warn.mockRestore();
  });

  it('leaves the no-docs manifest byte-identical to a build with no docs option', () => {
    const a = generateSite(getJSDocTaffyData());
    const b = generateSite(getJSDocTaffyData(), { docs: [] });
    expect(b.pages.map((p) => p.slug)).toEqual(a.pages.map((p) => p.slug));
    expect(b.pages.map((p) => p.body)).toEqual(a.pages.map((p) => p.body));
    expect(b.nav).toEqual(a.nav);
  });
});

describe('generateSite — tutorials', () => {
  // Nav nodes with a slug, at any depth (nested tutorials sit under a branch).
  const navLeaves = (nodes: NavNode[]): NavNode[] =>
    nodes.flatMap((n) => [...(n.slug !== undefined ? [n] : []), ...navLeaves(n.children ?? [])]);

  it('keeps the first tutorial and its sidebar entry when a later tutorial shares its slug', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // `foo-bar` and `foo_bar` are distinct JSDoc tutorial names that both slugify
    // to `tutorials/foo-bar`: the first is built, the second skipped with a
    // warning, and the skip must not take the kept page's link too.
    const manifest = generateSite(getJSDocTaffyData(), {
      tutorials: [
        { name: 'foo-bar', title: 'Hyphen', type: 'markdown', content: '# Hyphen' },
        { name: 'foo_bar', title: 'Underscore', type: 'markdown', content: '# Underscore' },
      ],
    });
    const fooPages = manifest.pages.filter((p) => p.slug === 'tutorials/foo-bar');
    expect(fooPages).toHaveLength(1);
    expect(fooPages[0].frontmatter.title).toBe('Hyphen');
    expect(warn).toHaveBeenCalledWith(
      '[setu] skipping tutorial "Underscore" (tutorials/foo_bar): its slug "tutorials/foo-bar" collides with an existing page'
    );
    const fooNav = navLeaves(manifest.nav).filter((n) => n.slug === 'tutorials/foo-bar');
    expect(fooNav).toHaveLength(1);
    expect(fooNav[0].label).toBe('Hyphen');
    warn.mockRestore();
  });

  it('skips a tutorial whose slug a doc page already owns, with no sidebar entry for it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Docs are claimed before tutorials, so `docs/tutorials/intro.md` wins.
    const manifest = generateSite(getJSDocTaffyData(), {
      docs: [
        { path: 'tutorials/intro', content: '---\ntitle: Doc Intro\n---\n# Doc', type: 'markdown' },
      ],
      tutorials: [{ name: 'intro', title: 'Tutorial Intro', type: 'markdown', content: '# Tut' }],
    });
    const introPages = manifest.pages.filter((p) => p.slug === 'tutorials/intro');
    expect(introPages).toHaveLength(1);
    expect(introPages[0].frontmatter.title).toBe('Doc Intro');
    expect(warn).toHaveBeenCalledWith(
      '[setu] skipping tutorial "Tutorial Intro" (tutorials/intro): its slug "tutorials/intro" collides with an existing page'
    );
    const introNav = navLeaves(manifest.nav).filter((n) => n.slug === 'tutorials/intro');
    expect(introNav.map((n) => n.label)).toEqual(['Doc Intro']);
    warn.mockRestore();
  });

  it('drops only the colliding child of a nested tutorial, keeping the parent branch', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const manifest = generateSite(getJSDocTaffyData(), {
      tutorials: [
        {
          name: 'guide',
          title: 'Guide',
          type: 'markdown',
          content: '# Guide',
          children: [
            { name: 'foo-bar', title: 'Hyphen', type: 'markdown', content: '# Hyphen' },
            { name: 'foo_bar', title: 'Underscore', type: 'markdown', content: '# Underscore' },
          ],
        },
      ],
    });
    const branch = manifest.nav.find((n) => n.label === 'Guide' && n.slug === undefined)!;
    expect(branch).toBeDefined();
    // The parent's own page is the first entry inside its branch (assemble-nav.test.ts:73-89).
    expect(branch.children!.map((c) => c.label)).toEqual(['Guide', 'Hyphen']);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('is unchanged when no tutorial collides: every tutorial gets a page and a link, no warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const manifest = generateSite(getJSDocTaffyData(), {
      tutorials: [
        { name: 'one', title: 'One', type: 'markdown', content: '# One' },
        { name: 'two', title: 'Two', type: 'markdown', content: '# Two' },
      ],
    });
    const slugs = manifest.pages.filter((p) => p.slug.startsWith('tutorials/')).map((p) => p.slug);
    expect(slugs).toEqual(['tutorials/one', 'tutorials/two']);
    const labels = navLeaves(manifest.nav)
      .filter((n) => n.slug?.startsWith('tutorials/'))
      .map((n) => n.label);
    expect(labels).toEqual(['One', 'Two']);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('skipping tutorial'))).toBe(false);
    warn.mockRestore();
  });
});

describe('generateSite — inline {@tutorial} in bodies (#407)', () => {
  it('links a known tutorial in a class description and a doc body; an unknown stays code', () => {
    const collection = makeCollection([
      {
        kind: 'class',
        name: 'Widget',
        longname: 'Widget',
        scope: 'global',
        comment: '/** cls */',
        classdesc: 'Read {@tutorial intro}, {@tutorial intro|the guide} and {@tutorial missing}.',
      },
    ]);
    const manifest = generateSite(collection, {
      tutorials: [{ name: 'intro', title: 'Tutorial Intro', type: 'markdown', content: '# Intro' }],
      docs: [{ path: 'notes', content: 'See {@tutorial intro}.', type: 'markdown' }],
    });
    const widget = manifest.pages.find((p) => p.frontmatter.title === 'Widget')!;
    expect(widget.body).toContain('[Tutorial Intro](/tutorials/intro)');
    expect(widget.body).toContain('[the guide](/tutorials/intro)');
    expect(widget.body).toContain('`missing`');
    // The prose body (frontmatter `description` is a separate, raw-source path).
    expect(widget.body.slice(widget.body.indexOf('# Widget'))).not.toContain('@tutorial');
    const notes = manifest.pages.find((p) => p.slug === 'notes')!;
    expect(notes.body).toContain('[Tutorial Intro](/tutorials/intro)');
    expect(notes.body.slice(notes.body.indexOf('---', 3))).not.toContain('@tutorial');
  });
});

describe('generateSite — @playground threading (end-to-end)', () => {
  // A documented global function with an @example and an @playground tag. This
  // exercises the full path: generateSite opts → makePlaygroundResolver →
  // renderContainerPage/docletBlocks (the `...options` spread that carries
  // `playgroundFor`) → examplesBlocks → the <Playground> wrapper in the body.
  const docletsWithExample = [
    {
      kind: 'function',
      name: 'resize',
      longname: 'resize',
      scope: 'global',
      comment: '/** fn */',
      description: 'Resize an image.',
      examples: ['resize(img, 200);'],
      tags: [{ title: 'playground', text: 'codepen', value: 'codepen' }],
    },
  ];

  function globalsBody(manifest: ReturnType<typeof generateSite>): string {
    const page = manifest.pages.find((p) => p.body.includes('name="resize"'));
    expect(page).toBeTruthy();
    return page!.body;
  }

  it('wraps the example in a <Playground> when a playground config is passed', () => {
    const manifest = generateSite(makeCollection(docletsWithExample), {
      playground: { providers: ['codepen'] },
    });
    const body = globalsBody(manifest);
    expect(body).toContain('<Playground');
    expect(body).toContain('providers="codepen"');
    expect(body).toContain('resize(img, 200);');
  });

  it('is byte-identical (no <Playground>) when no playground config is passed', () => {
    const manifest = generateSite(makeCollection(docletsWithExample));
    const body = globalsBody(manifest);
    expect(body).not.toContain('<Playground');
    // The example still renders as a plain fenced code block.
    expect(body).toContain('resize(img, 200);');
  });
});

describe('generateMdx (legacy wrapper)', () => {
  it('returns one body string per page, matching generateSite', () => {
    const collection = getJSDocTaffyData();
    const manifest = generateSite(collection);
    const bodies = generateMdx(collection);
    expect(bodies.length).toBe(manifest.pages.length);
    for (let i = 0; i < bodies.length; i++) {
      expect(bodies[i]).toBe(manifest.pages[i].body);
    }
  });
});
