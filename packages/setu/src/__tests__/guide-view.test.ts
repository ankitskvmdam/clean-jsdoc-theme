import { describe, it, expect } from 'vitest';
import type { Root } from 'mdast';
import { slugifyPath, type NavNode, type Page } from '@clean-jsdoc-theme/utils';
import {
  buildDocPages,
  buildReadmePage,
  buildTutorialPages,
  composeResolvers,
  makeDocResolver,
  makeTutorialResolver,
  parseFrontmatter,
  tutorialsToDocInputs,
  type DocInput,
  type TutorialInput,
} from '../guide-view';
import { htmlToMdastBlocks, markdownToMdastBlocks } from '../mdast/from-html';
import { toMdx } from '../mdx';
import { extractHeadings } from '../generate-site';
import { deriveDocDescription } from '../doc-description';

describe('parseFrontmatter', () => {
  it('parses a valid block and strips it from the body', () => {
    const { data, body } = parseFrontmatter(
      '---\ntitle: Getting Started\norder: 3\nhidden: true\n---\n# Heading\n\nBody.'
    );
    expect(data).toEqual({ title: 'Getting Started', order: 3, hidden: true });
    expect(body).toBe('# Heading\n\nBody.');
  });

  it('returns the raw content untouched when there is no block', () => {
    const raw = '# Heading\n\nNo frontmatter here.';
    expect(parseFrontmatter(raw)).toEqual({ data: {}, body: raw });
  });

  it('does not treat a non-leading --- as frontmatter', () => {
    const raw = 'Intro paragraph.\n\n---\ntitle: nope\n---\n';
    expect(parseFrontmatter(raw)).toEqual({ data: {}, body: raw });
  });

  it('treats an unterminated block as no frontmatter (never throws)', () => {
    const raw = '---\ntitle: oops\nno closing fence\n# Heading';
    expect(parseFrontmatter(raw)).toEqual({ data: {}, body: raw });
  });

  it('parses quoted strings, numbers, and booleans', () => {
    const { data } = parseFrontmatter(
      '---\ntitle: "A: Title"\nslug: \'my/slug\'\norder: 2\nhidden: false\nlabel: bare\n---\nbody'
    );
    expect(data).toEqual({
      title: 'A: Title',
      slug: 'my/slug',
      order: 2,
      hidden: false,
      label: 'bare',
    });
  });

  it('skips comment and blank lines, and keys without a colon', () => {
    const { data } = parseFrontmatter('---\n# a comment\n\ntitle: Ok\nnotapair\n---\nx');
    expect(data).toEqual({ title: 'Ok' });
  });

  it('handles CRLF newlines', () => {
    const { data, body } = parseFrontmatter('---\r\ntitle: CRLF\r\n---\r\nBody line.');
    expect(data).toEqual({ title: 'CRLF' });
    expect(body).toBe('Body line.');
  });
});

describe('buildDocPages — slug from path', () => {
  it('slugifies a flat path with no prefix', () => {
    const docs: DocInput[] = [{ path: 'getting-started', content: '# Hi', type: 'markdown' }];
    const { pages } = buildDocPages(docs);
    expect(pages[0].slug).toBe('getting-started');
  });

  it('slugifies a nested path segment-by-segment', () => {
    const docs: DocInput[] = [
      { path: 'guides/Advanced Topics', content: '# Hi', type: 'markdown' },
    ];
    const { pages } = buildDocPages(docs);
    expect(pages[0].slug).toBe('guides/advanced-topics');
  });

  it('honors a frontmatter slug override', () => {
    const docs: DocInput[] = [
      { path: 'guides/advanced', content: '---\nslug: custom/place\n---\n# Hi', type: 'markdown' },
    ];
    const { pages } = buildDocPages(docs);
    expect(pages[0].slug).toBe('custom/place');
  });
});

describe('buildDocPages — footnote references in headings (#357)', () => {
  it('lists the heading label without the footnote number but keeps it in the id', () => {
    const docs: DocInput[] = [
      { path: 'notes', content: '## Intro[^1]\n\n### Detail[^1]\n\n[^1]: note', type: 'markdown' },
    ];
    const { pages } = buildDocPages(docs);
    expect(pages[0].headings).toEqual([
      { depth: 2, text: 'Intro', id: 'intro1' },
      { depth: 3, text: 'Detail', id: 'detail1' },
      { depth: 2, text: 'Footnotes', id: 'footnotes' },
    ]);
  });
});

describe('buildDocPages — inputs', () => {
  it('maps each page back to the input it was built from', () => {
    const docs: DocInput[] = [
      { path: 'a', source: 'docs/a.md', content: '# A', type: 'markdown' },
      { path: 'empty', content: '', type: 'markdown' },
      { path: 'b', content: '# B', type: 'markdown' },
    ];
    const { pages, inputs } = buildDocPages(docs);
    expect(pages).toHaveLength(2);
    expect(inputs.get(pages[0])).toBe(docs[0]);
    expect(inputs.get(pages[1])).toBe(docs[2]);
  });
});

describe('buildDocPages — navOf', () => {
  it('maps each page that has a nav entry to that node; hidden and home pages have none', () => {
    const docs: DocInput[] = [
      { path: 'index', content: '# Home', type: 'markdown' },
      { path: 'a', content: '---\nhidden: true\n---\n# A', type: 'markdown' },
      { path: 'b', content: '# B', type: 'markdown' },
    ];
    const built = buildDocPages(docs);
    const [home, hidden, b] = built.pages;
    expect(built.nav).toHaveLength(1);
    expect(built.navOf.get(home)).toBeUndefined();
    expect(built.navOf.get(hidden)).toBeUndefined();
    // The very node in `nav`, so a caller can remove it by identity.
    expect(built.navOf.get(b)).toBe(built.nav[0]);
    expect(built.navOf.get(b)?.label).toBe('B');
  });
});

describe('buildDocPages — group precedence', () => {
  it('uses frontmatter group over directory and input', () => {
    const docs: DocInput[] = [
      {
        path: 'guides/advanced',
        content: '---\ngroup: Explicit\n---\n# Hi',
        type: 'markdown',
        group: 'FromInput',
      },
    ];
    const { pages, nav } = buildDocPages(docs);
    expect(pages[0].frontmatter.group).toBe('Explicit');
    expect(nav[0].group).toBe('Explicit');
  });

  it('falls back to the humanized directory path', () => {
    const docs: DocInput[] = [
      { path: 'getting-started/install-steps', content: '# Hi', type: 'markdown' },
    ];
    const { pages } = buildDocPages(docs);
    expect(pages[0].frontmatter.group).toBe('Getting Started');
  });

  it('joins nested directory segments with humanized labels', () => {
    const docs: DocInput[] = [{ path: 'a-b/c-d/leaf', content: '# Hi', type: 'markdown' }];
    const { pages } = buildDocPages(docs);
    expect(pages[0].frontmatter.group).toBe('A B/C D');
  });

  it('falls back to defaultDocGroup for a root-level file', () => {
    const docs: DocInput[] = [{ path: 'overview', content: '# Hi', type: 'markdown' }];
    const { pages } = buildDocPages(docs, { defaultDocGroup: 'Docs' });
    expect(pages[0].frontmatter.group).toBe('Docs');
  });

  it('leaves group undefined for a root-level file with no default', () => {
    const docs: DocInput[] = [{ path: 'overview', content: '# Hi', type: 'markdown' }];
    const { pages } = buildDocPages(docs);
    expect(pages[0].frontmatter.group).toBeUndefined();
  });
});

describe('buildDocPages — title humanization', () => {
  it('humanizes the basename when no title is supplied', () => {
    const docs: DocInput[] = [
      { path: 'guides/getting-started', content: '# Hi', type: 'markdown' },
    ];
    const { pages } = buildDocPages(docs);
    expect(pages[0].frontmatter.title).toBe('Getting Started');
  });

  it('prefers frontmatter title over input title over basename', () => {
    const docs: DocInput[] = [
      {
        path: 'guides/raw-name',
        content: '---\ntitle: FM Title\n---\n# Hi',
        type: 'markdown',
        title: 'Input Title',
      },
    ];
    const { pages } = buildDocPages(docs);
    expect(pages[0].frontmatter.title).toBe('FM Title');
  });

  it('uses input title when frontmatter has none', () => {
    const docs: DocInput[] = [
      { path: 'guides/raw-name', content: '# Hi', type: 'markdown', title: 'Input Title' },
    ];
    const { pages } = buildDocPages(docs);
    expect(pages[0].frontmatter.title).toBe('Input Title');
  });
});

describe('buildDocPages — root index → home', () => {
  it('maps a root index.md to the home page (slug "", kind index, no nav)', () => {
    const docs: DocInput[] = [
      { path: 'index', content: '---\ntitle: Welcome\n---\n# Welcome', type: 'markdown' },
    ];
    const { pages, nav } = buildDocPages(docs);
    expect(pages).toHaveLength(1);
    expect(pages[0].slug).toBe('');
    expect(pages[0].frontmatter.kind).toBe('index');
    expect(pages[0].frontmatter.title).toBe('Welcome');
    expect(nav).toHaveLength(0);
  });
});

describe('buildDocPages — hidden + empty handling', () => {
  it('renders a hidden page but emits no nav entry', () => {
    const docs: DocInput[] = [
      { path: 'secret', content: '---\nhidden: true\n---\n# Secret', type: 'markdown' },
    ];
    const { pages, nav } = buildDocPages(docs);
    expect(pages).toHaveLength(1);
    expect(pages[0].frontmatter.hidden).toBe(true);
    expect(nav).toHaveLength(0);
  });

  it('skips a page whose body is empty after frontmatter strip', () => {
    const docs: DocInput[] = [
      { path: 'empty', content: '---\ntitle: Empty\n---\n', type: 'markdown' },
    ];
    const { pages, nav } = buildDocPages(docs);
    expect(pages).toHaveLength(0);
    expect(nav).toHaveLength(0);
  });
});

describe('buildDocPages — frontmatter gating', () => {
  it('does NOT strip frontmatter when parseFrontmatter is false', () => {
    const docs: DocInput[] = [
      { path: 'doc', content: '---\ntitle: X\n---\n# Body', type: 'markdown' },
    ];
    const stripped = buildDocPages(docs, { parseFrontmatter: true });
    const verbatim = buildDocPages(docs, { parseFrontmatter: false });
    // With parsing off, the leading `---` survives into the rendered body
    // (as a thematic break / heading), so the bodies differ.
    expect(verbatim.pages[0].body).not.toBe(stripped.pages[0].body);
    expect(verbatim.pages[0].frontmatter.title).toBe('Doc'); // humanized basename, FM ignored
  });
});

/**
 * The pre-refactor `buildTutorialPages` behavior, reproduced verbatim except for
 * the derived `description` (#370), to assert the adapter + builder remain
 * identical to it.
 */
function legacyBuildTutorialPages(tutorials: readonly TutorialInput[]): {
  pages: Page[];
  nav: NavNode[];
} {
  const TUTORIAL_SLUG_PREFIX = 'tutorials';
  const pages: Page[] = [];
  const nav: NavNode[] = [];
  let order = 0;
  const contentToMdast = (content: string, type: 'markdown' | 'html'): Root => ({
    type: 'root',
    children: type === 'html' ? htmlToMdastBlocks(content) : markdownToMdastBlocks(content),
  });
  const buildTutorialPage = (t: TutorialInput): Page | null => {
    const content = typeof t.content === 'string' ? t.content : '';
    const tree = contentToMdast(content, t.type);
    if (tree.children.length === 0) return null;
    const title = t.title?.trim() || t.name;
    const slug = `${TUTORIAL_SLUG_PREFIX}/${slugifyPath([t.name])}`;
    const description = deriveDocDescription(tree);
    const frontmatter = {
      title,
      kind: 'guide' as const,
      ...(description ? { description } : {}),
    };
    const body = toMdx(tree, { frontmatter });
    const headings = extractHeadings(tree);
    return { slug, frontmatter, body, mdast: tree, headings };
  };
  const walk = (t: TutorialInput): void => {
    const page = buildTutorialPage(t);
    if (page) {
      pages.push(page);
      nav.push({
        label: page.frontmatter.title,
        slug: page.slug,
        group: 'Tutorials',
        order: order++,
      });
    }
    for (const child of t.children ?? []) walk(child);
  };
  for (const t of tutorials) walk(t);
  return { pages, nav };
}

describe('tutorialsToDocInputs + buildTutorialPages — identical to legacy except the derived description', () => {
  const TUTORIALS: TutorialInput[] = [
    {
      name: 'getting-started',
      title: 'Getting Started',
      type: 'markdown',
      content: '# Getting Started\n\nWelcome.\n\n## Install\n\nRun the thing.',
      children: [
        {
          name: 'install',
          title: 'Install',
          type: 'markdown',
          content: '# Install\n\n- step one\n- step two',
        },
      ],
    },
    {
      name: 'advanced',
      title: 'Advanced',
      type: 'html',
      content: '<h1>Advanced</h1><p>Deep dive with a <a href="https://x.y">link</a>.</p>',
    },
  ];

  it('assigns tutorials/<name> paths, incrementing order, and hierarchy-based groups', () => {
    const inputs = tutorialsToDocInputs(TUTORIALS);
    expect(inputs.map((d) => d.path)).toEqual([
      'tutorials/getting-started',
      'tutorials/install',
      'tutorials/advanced',
    ]);
    expect(inputs.map((d) => d.order)).toEqual([0, 1, 2]);
    // A parent with sub-tutorials opens a nested group named after itself; its
    // page + children sit inside it. A leaf stays in the top "Tutorials" group.
    expect(inputs.map((d) => d.group)).toEqual([
      'Tutorials/Getting Started',
      'Tutorials/Getting Started',
      'Tutorials',
    ]);
  });

  it('produces byte-identical pages to the legacy builder (slugs/frontmatter/body unchanged)', () => {
    const legacy = legacyBuildTutorialPages(TUTORIALS);
    const next = buildTutorialPages(TUTORIALS);

    expect(next.pages.map((p) => p.slug)).toEqual(legacy.pages.map((p) => p.slug));
    expect(next.pages.map((p) => p.frontmatter)).toEqual(legacy.pages.map((p) => p.frontmatter));
    expect(next.pages.map((p) => p.body)).toEqual(legacy.pages.map((p) => p.body));
    expect(next.pages.map((p) => p.headings)).toEqual(legacy.pages.map((p) => p.headings));
  });

  it('nests nav entries by the tutorial hierarchy (issue #253)', () => {
    const { nav } = buildTutorialPages(TUTORIALS);
    const groupOf = (label: string) => nav.find((n) => n.label === label)?.group;
    // The parent + its child share the nested group; the leaf stays at the top.
    expect(groupOf('Getting Started')).toBe('Tutorials/Getting Started');
    expect(groupOf('Install')).toBe('Tutorials/Getting Started');
    expect(groupOf('Advanced')).toBe('Tutorials');
  });

  it('keeps a flat tutorial set in a single "Tutorials" group', () => {
    const flat: TutorialInput[] = [
      { name: 'a', title: 'A', type: 'markdown', content: '# A' },
      { name: 'b', title: 'B', type: 'markdown', content: '# B' },
    ];
    expect(tutorialsToDocInputs(flat).every((d) => d.group === 'Tutorials')).toBe(true);
  });

  it('keeps tutorial page frontmatter to { title, kind, description? } only (no group/order)', () => {
    const { pages } = buildTutorialPages(TUTORIALS);
    expect(pages.map((p) => p.frontmatter.description)).toEqual([
      'Welcome.',
      undefined,
      'Deep dive with a link.',
    ]);
    for (const p of pages) {
      expect(
        Object.keys(p.frontmatter)
          .filter((k) => k !== 'description')
          .sort()
      ).toEqual(['kind', 'title']);
      expect(p.frontmatter.kind).toBe('guide');
    }
  });

  it('does not strip frontmatter from tutorial content (byte-identical guarantee)', () => {
    const tutorials: TutorialInput[] = [
      { name: 'fm', title: 'FM', type: 'markdown', content: '---\nfoo: bar\n---\n# Body' },
    ];
    const legacy = legacyBuildTutorialPages(tutorials);
    const next = buildTutorialPages(tutorials);
    expect(next.pages[0].body).toBe(legacy.pages[0].body);
  });

  it('returns inputs and navOf so a caller can skip a tutorial by name and drop only its nav node', () => {
    const built = buildTutorialPages(TUTORIALS);
    expect(built.pages).toHaveLength(3);
    expect(built.nav).toHaveLength(3);
    // The very node in `nav`, so it can be removed by identity.
    built.pages.forEach((page, i) => expect(built.navOf.get(page)).toBe(built.nav[i]));
    expect(built.inputs.get(built.pages[0])?.path).toBe('tutorials/getting-started');
    expect(built.inputs.get(built.pages[1])?.path).toBe('tutorials/install');
  });
});

describe('makeTutorialResolver', () => {
  const TUTORIALS: TutorialInput[] = [
    {
      name: 'getting-started',
      title: 'Getting Started',
      type: 'markdown',
      content: '# Getting Started',
      children: [{ name: 'install', title: 'Install', type: 'markdown', content: '# Install' }],
    },
  ];

  it('resolves a tutorial name to its guide page href + title (parent and child)', () => {
    const resolve = makeTutorialResolver(TUTORIALS);
    expect(resolve('getting-started')).toEqual({
      href: '/tutorials/getting-started',
      title: 'Getting Started',
    });
    expect(resolve('install')).toEqual({ href: '/tutorials/install', title: 'Install' });
  });

  it('trims the lookup key and returns null for an unknown name', () => {
    const resolve = makeTutorialResolver(TUTORIALS);
    expect(resolve('  install  ')).toEqual({ href: '/tutorials/install', title: 'Install' });
    expect(resolve('nope')).toBeNull();
  });

  it('first registration wins on a duplicate name', () => {
    const dup: TutorialInput[] = [
      { name: 'dup', title: 'First', type: 'markdown', content: '# A' },
      { name: 'dup', title: 'Second', type: 'markdown', content: '# B' },
    ];
    expect(makeTutorialResolver(dup)('dup')?.title).toBe('First');
  });
});

describe('makeDocResolver', () => {
  const DOCS: DocInput[] = [
    { path: 'getting-started', type: 'markdown', content: '# Getting Started' },
    { path: 'guides/advanced', type: 'markdown', content: '# Advanced usage' },
    { path: 'index', type: 'markdown', content: '# Home' },
  ];

  it('resolves a doc by its slug (the path), nested paths included', () => {
    const resolve = makeDocResolver(DOCS);
    expect(resolve('getting-started')).toEqual({
      href: '/getting-started',
      title: 'Getting Started',
    });
    expect(resolve('guides/advanced')).toEqual({
      href: '/guides/advanced',
      title: 'Advanced',
    });
  });

  it('honors a frontmatter slug/title override and matches the emitted page slug', () => {
    const docs: DocInput[] = [
      { path: 'guides/x', type: 'markdown', content: '---\nslug: custom\ntitle: Custom\n---\n# X' },
    ];
    const resolve = makeDocResolver(docs);
    // Resolver keys on the same derived slug the page builder emits.
    expect(buildDocPages(docs).pages[0].slug).toBe('custom');
    expect(resolve('custom')).toEqual({ href: '/custom', title: 'Custom' });
    expect(resolve('guides/x')).toBeNull();
  });

  it('does not make the home page (slug "") linkable, and returns null for unknown', () => {
    const resolve = makeDocResolver(DOCS);
    expect(resolve('')).toBeNull();
    expect(resolve('index')).toBeNull();
    expect(resolve('missing')).toBeNull();
  });
});

describe('composeResolvers', () => {
  const tutorials = makeTutorialResolver([
    { name: 'shared', title: 'Tutorial Shared', type: 'markdown', content: '# T' },
  ]);
  const docs = makeDocResolver([
    { path: 'shared', type: 'markdown', content: '# D' },
    { path: 'guides/only-doc', type: 'markdown', content: '# Only Doc' },
  ]);

  it('returns undefined when no resolver is active', () => {
    expect(composeResolvers(undefined, undefined)).toBeUndefined();
  });

  it('returns the single resolver unchanged when only one is active', () => {
    expect(composeResolvers(tutorials, undefined)).toBe(tutorials);
  });

  it('tries resolvers in order — the first (tutorial) wins a name collision', () => {
    const resolve = composeResolvers(tutorials, docs)!;
    expect(resolve('shared')).toEqual({ href: '/tutorials/shared', title: 'Tutorial Shared' });
  });

  it('falls through to a later resolver when the earlier one misses', () => {
    const resolve = composeResolvers(tutorials, docs)!;
    expect(resolve('guides/only-doc')).toEqual({ href: '/guides/only-doc', title: 'Only Doc' });
    expect(resolve('neither')).toBeNull();
  });
});

describe('buildDocPages — description (#370)', () => {
  const one = (
    content: string,
    path = 'guides/faq',
    opts = {},
    resolve?: Parameters<typeof buildDocPages>[2]
  ) => buildDocPages([{ path, content, type: 'markdown' }], opts, resolve).pages;

  it('carries an explicit frontmatter description over the body', () => {
    const [page] = one('---\ntitle: FAQ\ndescription:   Explicit   one\n---\nBody paragraph.');
    expect(page.frontmatter.description).toBe('Explicit one');
    expect(page.body).toContain('description:');
  });

  it('puts description right after title/kind (before group/order/hidden)', () => {
    const [page] = one('---\ndescription: D\norder: 2\n---\nBody.');
    expect(Object.keys(page.frontmatter)).toEqual([
      'title',
      'kind',
      'description',
      'group',
      'order',
    ]);
  });

  it('derives one from the first paragraph when absent', () => {
    const [page] = one('# FAQ\n\nAnswers to *common* questions.\n\nMore.');
    expect(page.frontmatter.description).toBe('Answers to common questions.');
  });

  it('reduces {@link} to plain text with and without a resolver', () => {
    const content = 'See {@link Known} and {@link Unknown|the label}.';
    const resolve = (t: string) => (t === 'Known' ? { href: '/known/', external: false } : null);
    expect(one(content, 'a', {}, resolve)[0].frontmatter.description).toBe(
      'See Known and the label.'
    );
    expect(one(content)[0].frontmatter.description).toBe('See Known and the label.');
  });

  it('still yields no page for an empty body', () => {
    expect(one('---\ndescription: X\n---\n')).toHaveLength(0);
  });

  it('leaves out the key when the body has no prose paragraph', () => {
    const [page] = one('# Only a heading');
    expect('description' in page.frontmatter).toBe(false);
  });

  it('ignores a description line when frontmatter parsing is off', () => {
    const [page] = one('---\ndescription: Nope\n---\n\nReal prose.', 'x', {
      parseFrontmatter: false,
    });
    expect(page.frontmatter.description).toBe('Real prose.');
  });

  it('treats a YAML block-scalar indicator as no description', () => {
    for (const ind of ['>-', '>', '|', '|+', '>2']) {
      const [page] = one(`---\ndescription: ${ind}\n  A folded\n  description.\n---\nBody intro.`);
      expect(page.frontmatter.description).toBe('Body intro.');
    }
  });

  it('derives one for hidden pages too', () => {
    const [page] = one('---\nhidden: true\n---\nSecret intro.');
    expect(page.frontmatter.description).toBe('Secret intro.');
  });

  it('derives one for tutorials', () => {
    const { pages } = buildTutorialPages([
      { name: 't', title: 'T', type: 'markdown', content: '# T\n\nTutorial intro.' },
    ]);
    expect(pages[0].frontmatter.description).toBe('Tutorial intro.');
  });

  it('derives one for the README home page, skipping a badge row', () => {
    const page = buildReadmePage(
      '<h1>pkg</h1><p><a href="https://npm.im/x"><img src="b.svg" alt="npm"></a></p><p>A clean theme.</p>',
      { name: 'pkg' }
    )!;
    expect(page.frontmatter.description).toBe('A clean theme.');
  });

  it('gives each localized copy its own description', () => {
    const en = one('---\ndescription: English text\n---\nBody.', 'guides/faq')[0];
    const hi = one('पहला अनुच्छेद।', 'guides/faq')[0];
    expect(en.frontmatter.description).toBe('English text');
    expect(hi.frontmatter.description).toBe('पहला अनुच्छेद।');
  });
});

describe('inline {@tutorial} without a {@link} resolver', () => {
  it('resolves in tutorial, doc and README bodies when only the tutorial resolver is given', () => {
    const tutorials: TutorialInput[] = [
      { name: 'intro', title: 'Intro', type: 'markdown', content: 'See {@tutorial intro}.' },
    ];
    const resolveTutorial = makeTutorialResolver(tutorials);
    const tut = buildTutorialPages(tutorials, undefined, resolveTutorial).pages[0]!;
    expect(tut.body).toContain('[Intro](/tutorials/intro)');
    const doc = buildDocPages(
      [{ path: 'notes', content: 'Read {@tutorial intro}.', type: 'markdown' }],
      {},
      undefined,
      resolveTutorial
    ).pages[0]!;
    expect(doc.body).toContain('[Intro](/tutorials/intro)');
    const readme = buildReadmePage(
      '<p>Go {@tutorial intro}.</p>',
      undefined,
      undefined,
      resolveTutorial
    )!;
    expect(readme.body).toContain('[Intro](/tutorials/intro)');
  });
});
