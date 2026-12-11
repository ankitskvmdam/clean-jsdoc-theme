import { describe, it, expect } from 'vitest';
import { render, codeFrame } from '../index';
import { makeManifest, minimalTheme } from './fixtures';
import type { OutputFile, SiteManifest } from '@clean-jsdoc-theme/utils';

function asString(file: OutputFile): string {
  return typeof file.contents === 'string'
    ? file.contents
    : new TextDecoder().decode(file.contents);
}

describe('render() — smoke', () => {
  it('emits an HTML file per page', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });

    const paths = result.files.map((f) => f.path);
    expect(paths).toContain('index.html');
    expect(paths).toContain('guide/intro/index.html');
  });

  it('emits a verbatim .md companion alongside each page HTML', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });

    const paths = result.files.map((f) => f.path);
    expect(paths).toContain('index.md');
    expect(paths).toContain('guide/intro/index.md');

    // The .md is the page's MDX body written verbatim — at the root base, no transform.
    for (const page of manifest.pages) {
      const mdPath = (page.slug ? `${page.slug}/` : '') + 'index.md';
      const md = result.files.find((f) => f.path === mdPath)!;
      expect(asString(md)).toBe(page.body);
    }

    // The companion .md does not count as a page.
    expect(result.stats.pageCount).toBe(2);
  });

  it('applies basePath to the root-relative URLs of the .md companion (not the HTML body source)', async () => {
    const manifest = makeManifest();
    const guide = manifest.pages.find((p) => p.slug === 'guide/intro')!;
    guide.body +=
      '\n[Home](/)\n\n![d](/_assets/d.png)\n\n<SourceLink href="/source/a.ts" label="a.ts:1" />\n\n```md\n[no](/x)\n```\n';
    const result = await render(manifest, { theme: { ...minimalTheme, basePath: '/docs' } });

    const md = asString(result.files.find((f) => f.path === 'guide/intro/index.md')!);
    expect(md).toContain('[Home](/docs/)');
    expect(md).toContain('![d](/docs/_assets/d.png)');
    expect(md).toContain('href="/docs/source/a.ts"');
    expect(md).toContain('```md\n[no](/x)\n```'); // fenced example stays verbatim
    expect(md).not.toContain('/docs/docs/');

    // The HTML goes through rang (MdxImg / SourceLink), which adds the base once.
    const html = asString(result.files.find((f) => f.path === 'guide/intro/index.html')!);
    expect(html).toContain('src="/docs/_assets/d.png"');
    expect(html).toContain('href="/docs/source/a.ts"');
    expect(html).not.toContain('/docs/docs/');
  });

  it('renders the page title into HTML', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    const home = result.files.find((f) => f.path === 'index.html')!;
    const html = asString(home);
    // siteName from tokens takes precedence over pkg.name.
    expect(html).toContain('<title>Home | Test Site</title>');
    // MDX body rendered:
    expect(html).toContain('Welcome');
    expect(html).toContain('home');
  });

  it('emits a sidebar island marker on each page', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    for (const path of ['index.html', 'guide/intro/index.html']) {
      const html = asString(result.files.find((f) => f.path === path)!);
      expect(html).toContain('data-island="sidebar"');
      expect(html).toMatch(/data-island-id="i\d+"/);
    }
  });

  it('mounts the copy-page island with the page md url on content pages', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toContain('data-island="copy-page"');
    // Its props payload carries the companion .md url for this page.
    expect(home).toContain('/index.md');
    const guide = asString(result.files.find((f) => f.path === 'guide/intro/index.html')!);
    expect(guide).toContain('guide/intro/index.md');
  });

  // The default Footer's footer-specific class signature (the pager reuses
  // `border-t border-(--clean-border)`, so we key off the footer-only classes).
  const DEFAULT_FOOTER_SIG = 'py-6 text-sm text-muted-foreground';

  it('renders the default footer when no theme.footer is set', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toContain(DEFAULT_FOOTER_SIG);
  });

  it('renders the custom footer in place of the default when theme.footer is set', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, {
      theme: { ...minimalTheme, footer: '<div class="my-footer">Custom Footer XYZ</div>' },
    });
    for (const path of ['index.html', 'guide/intro/index.html']) {
      const html = asString(result.files.find((f) => f.path === path)!);
      // Author markup is present verbatim on every page...
      expect(html).toContain('<div class="my-footer">Custom Footer XYZ</div>');
      // ...and the default footer chrome is gone.
      expect(html).not.toContain(DEFAULT_FOOTER_SIG);
    }
  });

  it('emits custom theme.meta tags into every page head (render stays in-memory)', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, {
      theme: {
        ...minimalTheme,
        meta: [
          { name: 'keywords', content: 'a, b' },
          { property: 'og:image', content: 'https://example.com/c.png' },
        ],
      },
    });
    for (const path of ['index.html', 'guide/intro/index.html']) {
      const html = asString(result.files.find((f) => f.path === path)!);
      expect(html).toContain('<meta name="keywords" content="a, b" />');
      expect(html).toContain('<meta property="og:image" content="https://example.com/c.png" />');
    }
  });

  it('omits the copy-page button when disabled in the theme', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, {
      theme: { ...minimalTheme, copyPage: { enabled: false } },
    });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).not.toContain('data-island="copy-page"');
  });

  it('omits the copy-page button on the source section', async () => {
    const manifest = makeManifest();
    manifest.pages = [
      ...manifest.pages,
      {
        slug: 'source',
        frontmatter: { title: 'Source Files', kind: 'guide' },
        body: '# Source Files\n\n- a\n- b\n',
        headings: [],
      },
    ];
    const result = await render(manifest, { theme: minimalTheme });
    const sourceIndex = asString(result.files.find((f) => f.path === 'source/index.html')!);
    expect(sourceIndex).not.toContain('data-island="copy-page"');
    // A normal content page still has it.
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toContain('data-island="copy-page"');
  });

  it('renders the prev/next pager linking adjacent pages in reading order', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    // Reading order from the nav: '' (Home) → 'guide/intro' (Introduction).
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toContain('aria-label="Pagination"');
    // Home is first: only a "Next" card pointing at the guide.
    expect(home).toContain('href="/guide/intro"');
    expect(home).toContain('Introduction');
    expect(home).toContain('Next');
    expect(home).not.toContain('Previous');

    const guide = asString(result.files.find((f) => f.path === 'guide/intro/index.html')!);
    expect(guide).toContain('aria-label="Pagination"');
    // The guide is last: only a "Previous" card pointing back at Home.
    expect(guide).toContain('href="/"');
    expect(guide).toContain('Previous');
    expect(guide).not.toContain('Next');
  });

  it('includes Home but not the Source Files index or external links in menu-mode reading order', async () => {
    const manifest = makeManifest();
    // Menu mode: Home and external links are `menu` entries; add a Source Files
    // index page + nav node. Expected reading order: '' (Home) → 'guide/intro'.
    manifest.pages = [
      ...manifest.pages,
      {
        slug: 'source',
        frontmatter: { title: 'Source Files', kind: 'guide' },
        body: '# Source Files\n\n- a\n- b\n',
        headings: [],
      },
    ];
    manifest.nav = [
      { label: 'Home', slug: '', menu: true },
      { label: 'GitHub', href: 'https://github.com/x/y', menu: true },
      { label: 'Source Files', slug: 'source', menu: true },
      { label: 'Guide', children: [{ label: 'Intro', slug: 'guide/intro' }] },
    ];
    const result = await render(manifest, { theme: minimalTheme });

    // Home (a menu entry) is the start of the reading flow → only a Next card.
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toContain('aria-label="Pagination"');
    expect(home).toContain('href="/guide/intro"');
    expect(home).toContain('Next');
    expect(home).not.toContain('Previous');

    // The guide is the last content page (Source Files is excluded) → only a
    // Previous card, pointing back at Home, and no Next.
    const guide = asString(result.files.find((f) => f.path === 'guide/intro/index.html')!);
    expect(guide).toContain('aria-label="Pagination"');
    expect(guide).toContain('href="/"');
    expect(guide).toContain('Previous');
    expect(guide).not.toContain('Next');

    // The Source Files index is out of the reading order → no pager at all.
    const source = asString(result.files.find((f) => f.path === 'source/index.html')!);
    expect(source).not.toContain('aria-label="Pagination"');
  });

  it('omits the prev/next pager when disabled in the theme', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, {
      theme: { ...minimalTheme, pageNav: { enabled: false } },
    });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).not.toContain('aria-label="Pagination"');
  });

  it('omits the prev/next pager on source-viewer pages', async () => {
    const manifest = makeManifest();
    manifest.pages = [
      ...manifest.pages,
      {
        slug: 'source/lib/queue-js',
        frontmatter: { title: 'queue.js', kind: 'source', hidden: true },
        body: '',
        source: { code: 'export const x = 1;\n', language: 'js', filename: 'queue.js' },
      },
    ];
    const result = await render(manifest, { theme: minimalTheme });
    const sourcePage = asString(
      result.files.find((f) => f.path === 'source/lib/queue-js/index.html')!
    );
    expect(sourcePage).not.toContain('aria-label="Pagination"');
  });

  it('links the buildId-suffixed stylesheet', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toContain(`href="/_assets/styles.${manifest.buildId}.css"`);
  });

  it('inlines the pre-hydration theme script', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toContain(`localStorage.getItem('theme')`);
    // No system mode: a stored 'dark' applies dark, everything else defaults to light.
    expect(home).toContain(`d.dataset.theme='dark'`);
    expect(home).toContain(`d.dataset.theme='light'`);
  });

  it('emits a non-empty chunk for each island', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    // Chunk filenames are now content-hashed (`<name>-<hash>.js`).
    const names = [
      'sidebar',
      'mobile-nav',
      'toc',
      'toc-mobile',
      'cmdk',
      'code-tabs',
      'copy-btn',
      'copy-page',
      'theme-toggle',
      'settings',
      'code-viewer',
      'embed',
      'tabs',
    ];
    for (const name of names) {
      const re = new RegExp(`^_islands/${name}-[A-Za-z0-9]+\\.js$`);
      const chunk = result.files.find((f) => re.test(f.path));
      expect(chunk, `missing chunk for ${name}`).toBeDefined();
      expect(asString(chunk!).length).toBeGreaterThan(0);
    }
  });

  it('compiles an <Embed> in MDX into a surviving data-island="embed" marker', async () => {
    const manifest = makeManifest();
    // setu emits iframe embeds as a self-closing <Embed …/> in the MDX body.
    manifest.pages = [
      ...manifest.pages,
      {
        slug: 'embed-page',
        frontmatter: { title: 'Embed Page', kind: 'guide' },
        body: '# Embed Page\n\n<Embed src="https://example.com/widget" title="Live demo" height="500" />\n',
        headings: [],
      },
    ];
    const result = await render(manifest, { theme: minimalTheme });

    // The marker survives the MDX compile, with its data-* config channel.
    const html = asString(result.files.find((f) => f.path === 'embed-page/index.html')!);
    expect(html).toContain('data-island="embed"');
    expect(html).toContain('data-src="https://example.com/widget"');
    expect(html).toContain('data-title="Live demo"');
    expect(html).toContain('<iframe');

    // The page's loader references the (hashed) embed chunk, and it is emitted.
    expect(html).toMatch(/\/_islands\/embed-[A-Za-z0-9]+\.js/);
    const chunk = result.files.find((f) => /^_islands\/embed-[A-Za-z0-9]+\.js$/.test(f.path));
    expect(chunk, 'missing hashed embed chunk').toBeDefined();
    expect(asString(chunk!).length).toBeGreaterThan(0);
  });

  it('renders <Steps> as a numbered stepper and <Tabs> as an enhanced tabs island', async () => {
    const manifest = makeManifest();
    manifest.pages = [
      ...manifest.pages,
      {
        slug: 'components-page',
        frontmatter: { title: 'Components Page', kind: 'guide' },
        body: [
          '# Demo',
          '',
          '<Steps>',
          '<Step label="Install">',
          'Run the installer.',
          '</Step>',
          '<Step label="Configure">',
          'Edit the config.',
          '</Step>',
          '</Steps>',
          '',
          '<Tabs>',
          '<Tab label="npm">',
          'npm content here.',
          '</Tab>',
          '<Tab label="pnpm">',
          'pnpm content here.',
          '</Tab>',
          '</Tabs>',
          '',
        ].join('\n'),
        headings: [],
      },
    ];
    const result = await render(manifest, { theme: minimalTheme });
    const html = asString(result.files.find((f) => f.path === 'components-page/index.html')!);

    // Steps: labels, the 1/2 numbers, and the body text.
    expect(html).toContain('Install');
    expect(html).toContain('Configure');
    expect(html).toContain('>1<');
    expect(html).toContain('>2<');
    expect(html).toContain('Run the installer.');
    expect(html).toContain('Edit the config.');

    // Tabs: the island marker + ARIA roles, both labels, and content.
    expect(html).toContain('data-island="tabs"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tab"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('npm content here.');
    expect(html).toContain('pnpm content here.');
    // First panel visible, the rest hidden (exactly one `hidden` panel here).
    expect(html).toMatch(/role="tabpanel"[^>]*\shidden/);

    // Tab button ids are unique on the page (no id appears twice).
    const tabIds = [...html.matchAll(/id="(tabs-\d+-tab-\d+)"/g)].map((m) => m[1]);
    expect(tabIds.length).toBeGreaterThanOrEqual(2);
    expect(new Set(tabIds).size).toBe(tabIds.length);

    // The page references the (hashed) tabs chunk, and it is emitted non-empty.
    expect(html).toMatch(/\/_islands\/tabs-[A-Za-z0-9]+\.js/);
    const chunk = result.files.find((f) => /^_islands\/tabs-[A-Za-z0-9]+\.js$/.test(f.path));
    expect(chunk, 'missing hashed tabs chunk').toBeDefined();
    expect(asString(chunk!).length).toBeGreaterThan(0);
  });

  it('renders a <Callout type="tip"> in a neutral container with a green lucide icon', async () => {
    const manifest = makeManifest();
    manifest.pages = [
      ...manifest.pages,
      {
        slug: 'tip-page',
        frontmatter: { title: 'Tip Page', kind: 'guide' },
        body: '# Tip Page\n\n<Callout type="tip">\nPro tip here.\n</Callout>\n',
        headings: [],
      },
    ];
    const result = await render(manifest, { theme: minimalTheme });
    const html = asString(result.files.find((f) => f.path === 'tip-page/index.html')!);
    // Rendered as a callout (role="note") in the neutral rounded container …
    expect(html).toContain('role="note"');
    expect(html).toContain('rounded-2xl');
    expect(html).toContain('bg-neutral-50');
    // … the green-tinted lucide lightbulb icon (its class is unique to the tip
    // variant; the green is now on the icon, not the container) …
    expect(html).toContain('lucide-lightbulb');
    expect(html).toContain('text-green-600');
    // … and the body text intact.
    expect(html).toContain('Pro tip here.');
  });

  it('emits a CSS file with theme variables on :root', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    const css = result.files.find(
      (f) => f.path.startsWith('_assets/styles.') && f.path.endsWith('.css')
    );
    expect(css).toBeDefined();
    const text = asString(css!);
    expect(text).toContain(':root');
    expect(text).toContain('--clean-bg:#ffffff;');
    expect(text).toContain('--clean-fg:#111827;');
  });

  it('produces a search entry per non-hidden page', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    expect(result.search).toBeDefined();
    expect(result.search!.length).toBe(2);
    const titles = result.search!.map((s) => s.title).sort();
    expect(titles).toEqual(['Home', 'Introduction']);
    for (const entry of result.search!) {
      expect(entry.excerpt).toBeTruthy();
      expect(entry.excerpt!.length).toBeLessThanOrEqual(201);
      // Description + full content are indexed for matching (not just the title).
      expect(entry.description).toBeTruthy();
      expect(entry.content).toBeTruthy();
    }
  });

  it('indexes full page content with identifiers preserved', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    const home = result.search!.find((s) => s.slug === '')!;
    // `inline code` is unwrapped (kept), not stripped as it is from the excerpt.
    expect(home.content).toContain('inline code');
    expect(home.content).toContain('home page');
  });

  it('emits member deep-link entries (H3+ headings) into the search-index JSON', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    const indexFile = result.files.find((f) => f.path.startsWith('_assets/search-index.'))!;
    const entries = JSON.parse(asString(indexFile)) as Array<{
      slug: string;
      title: string;
      context?: string;
    }>;
    const member = entries.find((e) => e.slug === 'guide/intro#dostuff');
    expect(member).toBeDefined();
    expect(member!.title).toBe('doStuff');
    expect(member!.context).toBe('Introduction');
    // The H2 section header is NOT indexed as a member (only H3+).
    expect(entries.some((e) => e.slug === 'guide/intro#section')).toBe(false);
    // The JSON index = page entries + member entries (2 pages + 1 member).
    expect(entries.length).toBe(3);
  });

  it('populates the stats block', async () => {
    const manifest = makeManifest();
    const result = await render(manifest, { theme: minimalTheme });
    expect(result.stats.pageCount).toBe(2);
    expect(result.stats.assetCount).toBeGreaterThanOrEqual(9); // 1 css + 8 islands
    expect(result.stats.cssBytes).toBeGreaterThan(0);
    expect(result.stats.jsBytes).toBeGreaterThan(0);
    expect(result.stats.durationMs).toBeGreaterThanOrEqual(0);
  });
});

describe('render() — pre-hydration ordering', () => {
  it('places the inline theme script before the stylesheet link', async () => {
    const result = await render(makeManifest(), { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    const scriptIdx = home.indexOf(`localStorage.getItem('theme')`);
    const linkIdx = home.indexOf('<link rel="stylesheet"');
    expect(scriptIdx).toBeGreaterThanOrEqual(0);
    expect(linkIdx).toBeGreaterThanOrEqual(0);
    expect(scriptIdx).toBeLessThan(linkIdx);
  });
});

describe('render() — island loader + payload', () => {
  it('references every island chunk path from the loader', async () => {
    const result = await render(makeManifest(), { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    for (const name of [
      'sidebar',
      'toc',
      'cmdk',
      'code-tabs',
      'copy-btn',
      'theme-toggle',
      'settings',
    ]) {
      expect(home).toMatch(new RegExp(`/_islands/${name}-[A-Za-z0-9]+\\.js`));
    }
  });

  it('emits a data-island-props JSON payload on each page', async () => {
    const result = await render(makeManifest(), { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toMatch(/<script type="application\/json" data-island-props>\{.*\}<\/script>/u);
  });
});

describe('render() — frontmatter handling', () => {
  it('strips setu-emitted YAML frontmatter from the rendered body', async () => {
    const manifest = makeManifest();
    manifest.pages[0].body = `---\ntitle: Home\nkind: class\nlongname: Home\n---\n\n# Welcome\n\nReal body content.\n`;
    const result = await render(manifest, { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);

    // The real body still renders.
    expect(home).toContain('Welcome');
    expect(home).toContain('Real body content.');

    // The YAML key lines do not leak into the rendered HTML body.
    const bodyMatch = home.match(/<body[^>]*>([\s\S]*)<\/body>/u);
    expect(bodyMatch).not.toBeNull();
    const body = bodyMatch![1];
    expect(body).not.toMatch(/\bkind:\s*class\b/);
    expect(body).not.toMatch(/\blongname:\s*Home\b/);
  });
});

describe('render() — CSS variable mapping', () => {
  it('maps token colors to --clean-* custom properties', async () => {
    const customTheme = {
      ...minimalTheme,
      tokens: {
        ...minimalTheme.tokens,
        colors: {
          ...minimalTheme.tokens.colors,
          bg: '#ff00ff',
          accent: '#abcdef',
        },
      },
    };
    const result = await render(makeManifest(), { theme: customTheme });
    const css = asString(
      result.files.find((f) => f.path.startsWith('_assets/styles.') && f.path.endsWith('.css'))!
    );
    expect(css).toContain('--clean-bg:#ff00ff;');
    expect(css).toContain('--clean-accent:#abcdef;');
  });
});

describe('render() — localization (language switcher + chrome locale)', () => {
  const twoLocales = {
    code: 'fr',
    defaultLocale: 'en',
    messages: {},
    siteBasePath: '/',
    locales: [
      { code: 'en', label: 'English' },
      { code: 'fr', label: 'Français' },
    ],
  };

  it('localized build: <html lang>, __i18n payload, and a language-switcher island', async () => {
    const result = await render(makeManifest(), { theme: minimalTheme, locale: twoLocales });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toContain('<html lang="fr" data-scrollbar="styled">');
    expect(home).toContain('__i18n');
    expect(home).toContain('data-island="language-switcher"');
    // The switcher offers the OTHER locale (en) linking to the default home '/'.
    expect(home).toContain('"current":"fr"');
    expect(home).toContain('"code":"en"');
    // The switcher chunk is bundled only for the localized build.
    expect(result.files.some((f) => /_islands\/language-switcher-.*\.js$/.test(f.path))).toBe(true);
  });

  it('emits hreflang alternates (+ x-default → the default locale)', async () => {
    const result = await render(makeManifest(), { theme: minimalTheme, locale: twoLocales });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toContain('<link rel="alternate" hreflang="en" href="/"');
    expect(home).toContain('<link rel="alternate" hreflang="fr" href="/fr"');
    expect(home).toContain('hreflang="x-default" href="/"');
  });

  it('a single locale mounts no switcher (renders nothing extra)', async () => {
    const result = await render(makeManifest(), {
      theme: minimalTheme,
      locale: { ...twoLocales, locales: [{ code: 'fr', label: 'Français' }] },
    });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).not.toContain('data-island="language-switcher"');
    expect(result.files.some((f) => /language-switcher/.test(f.path))).toBe(false);
  });

  it('no locale → byte-identical chrome path (lang=en, no __i18n, no switcher)', async () => {
    const result = await render(makeManifest(), { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    expect(home).toContain('<html lang="en" data-scrollbar="styled">');
    expect(home).not.toContain('__i18n');
    expect(home).not.toContain('language-switcher');
  });
});

describe('render() — header controls visibility (mobile + desktop)', () => {
  const twoLocales = {
    code: 'fr',
    defaultLocale: 'en',
    messages: {},
    siteBasePath: '/',
    locales: [
      { code: 'en', label: 'English' },
      { code: 'fr', label: 'Français' },
    ],
  };

  /**
   * The class string of the `<div>` that directly wraps a given island marker,
   * or `null` when the marker is emitted with no wrapping div. The desktop-only
   * controls live behind a `hidden … md:flex` wrapper; the always-visible ones
   * do not.
   */
  function wrapperClassFor(html: string, island: string): string | null {
    const m = html.match(new RegExp(`<div class="([^"]*)">\\s*<div data-island="${island}"`, 'u'));
    return m ? m[1] : null;
  }

  it('keeps the search (cmdk) trigger visible on all breakpoints, not desktop-only', async () => {
    const result = await render(makeManifest(), { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);

    const searchWrapper = wrapperClassFor(home, 'cmdk');
    expect(searchWrapper).not.toBeNull();
    // Visible at every breakpoint: a plain flex container, never gated by `hidden`.
    expect(searchWrapper).toContain('flex');
    expect(searchWrapper).not.toContain('hidden');
    expect(searchWrapper).not.toContain('md:flex');

    // Regression guard: theme + settings stay desktop-only (they live in the
    // mobile nav drawer), so the search fix didn't accidentally expose them.
    expect(wrapperClassFor(home, 'theme-toggle')).toBe('hidden items-center gap-1 md:flex');
  });

  it('keeps the language switcher visible on all breakpoints, not desktop-only', async () => {
    const result = await render(makeManifest(), { theme: minimalTheme, locale: twoLocales });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);

    expect(home).toContain('data-island="language-switcher"');
    // The switcher is emitted with no wrapping div, so it is never gated by a
    // `hidden`/`md:flex` desktop-only wrapper.
    expect(wrapperClassFor(home, 'language-switcher')).toBeNull();
    // And search remains visible alongside it on every breakpoint.
    expect(wrapperClassFor(home, 'cmdk')).not.toContain('hidden');
  });
});

describe('codeFrame', () => {
  const body = ['line one', 'line two', 'line three', 'line four', 'line five'].join('\n');

  it('emits a numbered gutter around the target line', () => {
    const frame = codeFrame(body, 3);
    expect(frame).toContain('1 | line one');
    expect(frame).toContain('3 | line three');
    expect(frame).toContain('5 | line five');
  });

  it('clamps the context window at the start of the file', () => {
    const frame = codeFrame(body, 1).split('\n');
    // No line 0; the window starts at line 1 and extends `context` lines down.
    expect(frame[0]).toBe('1 | line one');
    expect(frame.some((l) => l.startsWith('3 |'))).toBe(true);
    expect(frame.some((l) => l.startsWith('4 |'))).toBe(false);
  });

  it('clamps the context window at the end of the file', () => {
    const frame = codeFrame(body, 5).split('\n');
    expect(frame.some((l) => l.startsWith('2 |'))).toBe(false);
    expect(frame[frame.length - 1]).toBe('5 | line five');
  });

  it('aligns a caret under the column when given', () => {
    const frame = codeFrame(body, 3, 6).split('\n');
    const targetIdx = frame.findIndex((l) => l.startsWith('3 |'));
    const caretRow = frame[targetIdx + 1];
    // Gutter width is 1 here ("5"), so the caret row is `" | " + (col-1) spaces + ^`.
    expect(caretRow).toBe('  | ' + ' '.repeat(5) + '^');
  });

  it('omits the caret row when no column is given', () => {
    const frame = codeFrame(body, 3).split('\n');
    expect(frame.every((l) => !l.includes('^'))).toBe(true);
  });

  it('widens the gutter for multi-digit line numbers', () => {
    const long = Array.from({ length: 12 }, (_, i) => `row ${i + 1}`).join('\n');
    const frame = codeFrame(long, 10).split('\n');
    // End line is 12 (two digits), so single-digit numbers are right-padded.
    expect(frame).toContain(' 8 | row 8');
    expect(frame).toContain('12 | row 12');
  });
});

describe('render() — issue #333: index name clash', () => {
  function manifestWithIndexSymbol(): SiteManifest {
    const m = makeManifest();
    m.pages.push({
      slug: 'index',
      frontmatter: { title: 'index', kind: 'class', description: 'A class named index.' },
      body: `# index\n\nA documented symbol literally named index.\n`,
      headings: [],
    });
    m.nav.push({ label: 'index', slug: 'index' });
    return m;
  }

  it('emits distinct paths for the home page and an "index"-named symbol', async () => {
    const result = await render(manifestWithIndexSymbol(), { theme: minimalTheme });
    const paths = result.files.map((f) => f.path);
    expect(paths).toContain('index.html'); // home
    expect(paths).toContain('index/index.html'); // the symbol
    // The companion .md files follow the same split.
    expect(paths).toContain('index.md');
    expect(paths).toContain('index/index.md');
  });

  it('does not let the "index" symbol overwrite the home page', async () => {
    const result = await render(manifestWithIndexSymbol(), { theme: minimalTheme });
    const home = asString(result.files.find((f) => f.path === 'index.html')!);
    const symbol = asString(result.files.find((f) => f.path === 'index/index.html')!);
    expect(home).toContain('home');
    expect(home).not.toContain('A documented symbol literally named index');
    expect(symbol).toContain('A documented symbol literally named index');
  });
});

// issue #347: a doc-comment description whose first word is lowercase `import`
// (or `export`) lands at column 0 of a flow line in the MDX body. MDX's ESM
// construct claims any such line as an ES module statement, acorn rejects the
// prose ("Could not parse import/exports with acorn"), and the whole page — with
// every member on it — is skipped. The reporter's workaround was capitalizing
// the word; the theme must render the sentence as prose whatever word it starts
// with, exactly as v4 and JSDoc's default template do.
describe('render() — issue #347: prose line starting with import/export', () => {
  const IMPORT_SENTENCE = 'import these functions to your own project.';
  const EXPORT_SENTENCE = 'export the result when you are done.';

  /** The shape setu emits for a `@module` page whose description is `sentence`. */
  function modulePageBody(name: string, sentence: string): string {
    return [
      '---',
      `title: ${name}`,
      'kind: module',
      `longname: module:${name}`,
      `description: ${sentence}`,
      '---',
      '',
      `# ${name}`,
      '',
      `<SourceLink href="/source/main-js/#L5" label="main.js:5" />`,
      '',
      sentence,
      '',
    ].join('\n');
  }

  function manifestWith(slug: string, body: string): SiteManifest {
    const m = makeManifest();
    m.pages.push({
      slug,
      frontmatter: { title: slug, kind: 'module', description: 'A page.' },
      body,
      headings: [],
    });
    m.nav.push({ label: slug, slug });
    return m;
  }

  async function renderOne(slug: string, body: string) {
    const result = await render(manifestWith(slug, body), { theme: minimalTheme });
    const err = result.errors?.find((e) => e.slug === slug);
    const file = result.files.find((f) => f.path === `${slug}/index.html`);
    return { result, err, html: file ? asString(file) : undefined };
  }

  it('renders a module description that starts with lowercase "import" (the issue repro)', async () => {
    const { err, html } = await renderOne('module/foo', modulePageBody('foo', IMPORT_SENTENCE));
    expect(err, err?.message).toBeUndefined();
    expect(html).toBeDefined();
    // Rendered as prose — the sentence is visible, verbatim.
    expect(html).toContain(IMPORT_SENTENCE);
  });

  it('renders a module description that starts with lowercase "export"', async () => {
    const { err, html } = await renderOne('module/baz', modulePageBody('baz', EXPORT_SENTENCE));
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain(EXPORT_SENTENCE);
  });

  it('renders "export default …" prose (the construct keys on the keyword alone)', async () => {
    const sentence = 'export default behaviour is to copy the file.';
    const { err, html } = await renderOne('module/qux', modulePageBody('qux', sentence));
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain(sentence);
  });

  it('renders when the import line is the very first flow line after the frontmatter', async () => {
    const body = `---\ntitle: summary\nkind: guide\n---\n\n${IMPORT_SENTENCE}\n`;
    const { err, html } = await renderOne('summary', body);
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain(IMPORT_SENTENCE);
  });

  it('renders when a later paragraph starts with "import"', async () => {
    const body = `# Page\n\nUse this module.\n\n${IMPORT_SENTENCE}\n`;
    const { err, html } = await renderOne('later', body);
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain(IMPORT_SENTENCE);
  });

  it('still renders the other pages when one has the import line (no cross-page damage)', async () => {
    const { result } = await renderOne('module/foo', modulePageBody('foo', IMPORT_SENTENCE));
    expect(result.files.map((f) => f.path)).toContain('index.html');
    expect(result.files.map((f) => f.path)).toContain('guide/intro/index.html');
  });

  // Controls: these pass today and must keep passing once the keyword is guarded.
  it('still renders a capitalized "Import …" line as prose (the reporter\'s workaround)', async () => {
    const sentence = 'Import these functions to your own project.';
    const { err, html } = await renderOne('module/bar', modulePageBody('bar', sentence));
    expect(err).toBeUndefined();
    expect(html).toContain(sentence);
  });

  it('still renders words that merely begin with import/export, and mid-line uses', async () => {
    const body = [
      '# Page',
      '',
      'important: read this first.',
      '',
      'imports are resolved lazily.',
      '',
      'You can import these functions and export the result.',
      '',
    ].join('\n');
    const { err, html } = await renderOne('words', body);
    expect(err).toBeUndefined();
    expect(html).toContain('important: read this first.');
    expect(html).toContain('imports are resolved lazily.');
    expect(html).toContain('You can import these functions and export the result.');
  });

  it('still highlights a real import statement inside a fenced code block', async () => {
    const body = '# Page\n\n```js\nimport x from "y";\nexport default x;\n```\n';
    const { err, html } = await renderOne('fence', body);
    expect(err).toBeUndefined();
    expect(html).toMatch(/<pre class="[^"]*\bshiki\b/);
    // Shiki tokenizes the keyword into its own span — it must still be there, as code.
    expect(html).toMatch(/<span[^>]*>import<\/span>/);
    // And no escaped artefact leaked into the code block.
    expect(html).not.toContain('&#x69;mport');
    expect(html).not.toContain('\\import');
  });
});

// MDX has no HTML-comment syntax, so a single `<!-- … -->` in prose aborted the
// page ("Unexpected character `!` … to create a comment in MDX, use `{/* text
// */}`"). On the README that meant no root index.html at all. v4 emitted plain
// HTML, where a comment is harmless; the theme must render these pages again.
describe('render() — HTML comments in prose', () => {
  /** The shape setu emits for a README home page with a badge-block comment. */
  const README_BODY = [
    '---',
    'title: Home',
    'kind: index',
    '---',
    '',
    '<!-- badges -->',
    '',
    '[![npm](https://img.shields.io/npm/v/x.svg)](https://npm.im/x)',
    '',
    '# my-lib',
    '',
    'A small library. <!-- TODO: reword -->It does things.',
    '',
    '<!-- ALL-CONTRIBUTORS-LIST:START - Do not remove or modify this section -->',
    '',
    '| Contributor |',
    '| - |',
    '| Ada |',
    '',
    '<!-- ALL-CONTRIBUTORS-LIST:END -->',
    '',
    '```html',
    '<!-- kept as code -->',
    '```',
    '',
  ].join('\n');

  function withPage(slug: string, body: string): SiteManifest {
    const m = makeManifest();
    const existing = m.pages.find((p) => p.slug === slug);
    if (existing) {
      existing.body = body;
    } else {
      m.pages.push({
        slug,
        frontmatter: { title: slug, kind: 'module', description: 'A page.' },
        body,
        headings: [],
      });
      m.nav.push({ label: slug, slug });
    }
    return m;
  }

  async function renderOne(slug: string, body: string) {
    const result = await render(withPage(slug, body), { theme: minimalTheme });
    const err = result.errors?.find((e) => e.slug === slug);
    const file = result.files.find((f) => f.path === (slug ? `${slug}/index.html` : 'index.html'));
    return { result, err, html: file ? asString(file) : undefined };
  }

  it('renders a README home page with badge, inline and marker comments (root index.html exists)', async () => {
    const { err, html } = await renderOne('', README_BODY);
    expect(err, err?.message).toBeUndefined();
    expect(html).toBeDefined();
    expect(html).toContain('A small library. It does things.');
    expect(html).toContain('Ada');
    // Prose comments are gone from the rendered page…
    expect(html).not.toContain('TODO: reword');
    expect(html).not.toContain('ALL-CONTRIBUTORS');
    expect(html).not.toContain('badges');
    // …while the one inside the fenced code block is still shown, as code.
    expect(html).toContain('kept as code');
  });

  it('renders a module page whose description holds an inline comment (the doc-comment repro)', async () => {
    const body = [
      '# c01',
      '',
      '<SourceLink href="/source/c01-js/#L5" label="c01.js:5" />',
      '',
      'HTML comment in a description <!-- internal note -->should not break.',
      '',
    ].join('\n');
    const { err, html } = await renderOne('module/c01', body);
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain('HTML comment in a description should not break.');
    expect(html).not.toContain('internal note');
  });

  it('renders a tutorial with a comment on its own line', async () => {
    const body = '# Tutorial\n\n<!-- a comment -->\n\nimport the package first, then:\n';
    const { err, html } = await renderOne('tutorials/t1', body);
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain('import the package first, then:');
    expect(html).not.toContain('a comment');
  });

  it('renders an unterminated <!-- as literal text and keeps the rest of the page', async () => {
    const body = '# Page\n\nBroken <!-- opener here.\n\n## Later\n\nStill visible.\n';
    const { err, html } = await renderOne('broken', body);
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain('Broken &lt;!-- opener here.');
    expect(html).toContain('Still visible.');
  });

  it('keeps a comment shown inside a ```` fence wrapping ``` lines as code', async () => {
    const body = 'Intro\n\n````md\n```html\n<!-- kept -->\n```\n````\n';
    const { err, html } = await renderOne('nested-fence', body);
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain('kept');
  });

  it('renders a comment after a fence holding an odd number of ``` lines', async () => {
    const body = '````md\n```js\n````\n\nText <!-- c --> after.\n\n```js\nx\n```\n';
    const { err, html } = await renderOne('odd-fence', body);
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain('Text  after.');
  });

  it('keeps a link destination and image title that contain a comment', async () => {
    const body = '[a](http://x/<!--y-->z) ![b](x.png "t <!-- c --> d")\n';
    const { err, html } = await renderOne('link-comment', body);
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain('href="http://x/%3C!--y--%3Ez"');
    expect(html).toContain('title="t &lt;!-- c --> d"');
  });

  it('keeps the comments verbatim in the .md companion (it is the page source)', async () => {
    const { result } = await renderOne('', README_BODY);
    const md = result.files.find((f) => f.path === 'index.md');
    expect(md && asString(md)).toBe(README_BODY);
  });

  it('keeps comment text out of the search index', async () => {
    const { result } = await renderOne('module/c01', 'Visible <!-- secret > note --> text.\n');
    const entry = result.search!.find((s) => s.slug === 'module/c01')!;
    expect(entry.content).toBe('Visible text.');
    expect(entry.excerpt).toBe('Visible text.');
  });

  it('reports an MDX error on its real line after a multi-line comment (codeFrame contract)', async () => {
    const body = [
      'l1',
      'l2',
      '<!--',
      'c4',
      'c5',
      'c6',
      '-->',
      'l8',
      'l9',
      'l10',
      'bad <Unclosed line 11',
      'l12',
      '',
    ].join('\n');
    const { err } = await renderOne('drift', body);
    expect(err?.line).toBe(11);
    expect(err?.snippet).toContain('11 | bad <Unclosed line 11');
  });

  /** The page's `<main>` content, where the body renders. */
  const mainOf = (html: string | undefined): string =>
    html ? html.slice(html.indexOf('<main'), html.indexOf('</main>')) : '';

  it('keeps a paragraph whole around an inline comment spanning three lines', async () => {
    const body = 'Some text <!--\nTODO: fix wording\n--> and the sentence continues.\n';
    const { err, html } = await renderOne('para-comment', body);
    expect(err, err?.message).toBeUndefined();
    const main = mainOf(html);
    expect(main).not.toContain('TODO');
    expect(main.match(/<p[ >]/g)).toHaveLength(1);
    expect(main).toMatch(/<p[^>]*>Some text\s+and the sentence continues\.<\/p>/);
  });

  it('keeps a list whole around an inline comment spanning three lines', async () => {
    const body = '- item one <!--\n  secret note\n  --> still item one\n- item two\n';
    const { err, html } = await renderOne('list-comment', body);
    expect(err, err?.message).toBeUndefined();
    const main = mainOf(html);
    expect(main).not.toContain('secret note');
    expect(main.match(/<ul[ >]/g)).toHaveLength(1);
    expect(main.match(/<li[ >]/g)).toHaveLength(2);
    expect(main).not.toMatch(/<p[ >]/);
    expect(main).toMatch(/<li[^>]*>item one\s+still item one<\/li>/);
  });

  it('keeps the list after a paragraph line whose first item is commented out', async () => {
    const { err, html } = await renderOne('item-comment', 'Features:\n- <!-- TODO -->\n- Fast\n');
    expect(err, err?.message).toBeUndefined();
    const main = mainOf(html);
    expect(main).not.toContain('TODO');
    expect(main).not.toMatch(/<h2[ >]/);
    expect(main).toMatch(/<p[^>]*>Features:<\/p>/);
    expect(main.match(/<ul[ >]/g)).toHaveLength(1);
    expect(main.match(/<li[ >]/g)).toHaveLength(2);
  });

  it('keeps two code spans apart across a dropped comment, and two lists apart', async () => {
    const { err, html } = await renderOne(
      'apart',
      '`a`<!-- x -->`b`\n\n- one\n\n<!-- -->\n\n- two\n'
    );
    expect(err, err?.message).toBeUndefined();
    const main = mainOf(html);
    expect(main.match(/<code[ >]/g)).toHaveLength(2);
    expect(main.match(/<ul[ >]/g)).toHaveLength(2);
  });

  it('renders a table whose row opens a comment that a later row closes', async () => {
    // GFM: rows are separate blocks, so the opener is literal text (as GitHub
    // shows it) — the page must not abort on an expression spanning rows.
    const body = '| h |\n|---|\n| a <!--\nb\n--> c |\n';
    const { err, html } = await renderOne('table-comment', body);
    expect(err, err?.message).toBeUndefined();
    const main = mainOf(html);
    expect(main.match(/<table[ >]/g)).toHaveLength(1);
    expect(main.match(/<td[ >]/g)).toHaveLength(3);
    expect(main).toContain('a &lt;!--');
    expect(main).toContain('>--> c<');
  });

  it('renders a table whose header row follows a comment on its line', async () => {
    // MDX reads `{/**/} Name | Version` as the header row, so a comment opened
    // in a body row can't run on into the next row.
    const body = '<!-- note --> Name | Version\n--- | ---\n| x <!--\n--> |\n';
    const { err, html } = await renderOne('header-comment', body);
    expect(err, err?.message).toBeUndefined();
    const main = mainOf(html);
    expect(main).not.toContain('note');
    expect(main.match(/<th[ >]/g)).toHaveLength(2);
    expect(main).toContain('x &lt;!--');
  });

  it.each([
    ['before the cells', '<!-- a | b --> h | i\n-|-\n| x <!--\n--> |\n'],
    ['between the cells', 'h <!-- a | b --> | i\n-|-\n| x <!--\n--> |\n'],
  ])(
    'renders a table whose header row holds a comment with a pipe in it, %s (#380)',
    async (_where, body) => {
      // MDX drops the comment, pipe and all, and reads a two-cell header row.
      const { err, html } = await renderOne('header-pipe-comment', body);
      expect(err, err?.message).toBeUndefined();
      const main = mainOf(html);
      expect(main.match(/<table[ >]/g)).toHaveLength(1);
      expect(main.match(/<th[ >]/g)).toHaveLength(2);
      expect(main).not.toContain('a | b');
      expect(main).toContain('x &lt;!--');
    }
  );

  it.each([
    '<!-- a | b --> h | i <!-- old\n-|-\n<br> -->\n',
    'h <!-- a | b --> | i <!-- TODO: <details>\n-|-\n| x | y |\n-->\n',
  ])(
    'reads no table when the header line opens a comment that closes below (#380): %j',
    async (body: string) => {
      // The comment swallows the delimiter row, so MDX sees a paragraph and
      // none of the comment's text.
      const { err, html } = await renderOne('header-open-comment', body);
      expect(err, err?.message).toBeUndefined();
      const main = mainOf(html);
      expect(main).not.toMatch(/<table[ >]/);
      expect(main).not.toContain('&lt;!--');
    }
  );

  it('keeps the comment placeholder out of image alt text (#380)', async () => {
    const body = [
      '![a <!-- x --> b](p.png)',
      '',
      '![https://x<!-- c -->](q.png)',
      '',
      '![glob src/**/*.js <!-- x -->](r.png)',
      '',
      '![CSS /* comment */ example](s.png)',
      '',
      '![m <!--',
      'x',
      '--> n](t.png)',
      '',
      '![a <!-- y --> b][ref]',
      '',
      '[ref]: u.png',
      '',
      '[l <!-- z --> m](v)',
      '',
    ].join('\n');
    const { err, html } = await renderOne('image-alt-comment', body);
    expect(err, err?.message).toBeUndefined();
    const main = mainOf(html);
    expect(main.match(/alt="a {2}b"/g)).toHaveLength(2);
    expect(main).toContain('alt="https://x"');
    expect(main).toContain('alt="glob src/**/*.js "');
    expect(main).toContain('alt="CSS /* comment */ example"');
    expect(main).toMatch(/alt="m\s+n"/);
    expect(main).toMatch(/<a[^>]*>l\s+m<\/a>/);
    // Only the user's own `/*`s survive (two in the glob, one in the CSS).
    expect(main.match(/\/\*/g)).toHaveLength(3);
  });

  it('ends a bare URL where a comment glued to it stood', async () => {
    const body = 'See https://example.com/docs<!-- TODO -->. And `a`<!-- b -->`c`.\n';
    const { err, html } = await renderOne('url-comment', body);
    expect(err, err?.message).toBeUndefined();
    const main = mainOf(html);
    expect(main).toContain('href="https://example.com/docs"');
    expect(main).not.toContain('%7B');
    expect(main).not.toContain('TODO');
    expect(main.match(/<code[ >]/g)).toHaveLength(2);
  });

  it('reports an MDX error on its real line after an inline multi-line comment', async () => {
    const body = ['l1 <!--', 'c2', 'c3 -->', 'l4', 'bad <Unclosed line 5', 'l6', ''].join('\n');
    const { err } = await renderOne('drift-inline', body);
    expect(err?.line).toBe(5);
    expect(err?.snippet).toContain('5 | bad <Unclosed line 5');
  });

  it('renders a comment on a quote line that follows an unclosed backtick', async () => {
    const { err, html } = await renderOne('span-break', 'a `x\n> b <!-- c --> d` e\n');
    expect(err, err?.message).toBeUndefined();
    expect(html).not.toContain('c --&gt;');
    expect(html).not.toContain('c -->');
  });

  it('warns about a backtick left unbalanced by a dropped comment, and only that one', async () => {
    const { result } = await renderOne(
      'bt',
      'ok <!-- ` --> see `code` here\n\ntext <!-- use `foo --> and `bar here\n'
    );
    const w = (result.warnings ?? []).filter((x) => x.slug === 'bt');
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ line: 3, column: 28 });
    expect(w[0].snippet).toContain('text <!-- use `foo --> and `bar here');
  });
});

describe('render() — issue #333: render-error diagnostics', () => {
  function manifestWithBadPage(): SiteManifest {
    const m = makeManifest();
    // An angle-bracket autolink is MDX-hostile: `<https:` reads as a JSX tag and
    // acorn rejects it. It survives the brace-escaping pre-pass (no braces), so
    // the page fails to compile with a positioned VFileMessage.
    m.pages.push({
      slug: 'bad',
      frontmatter: { title: 'Bad', kind: 'guide', description: 'A page that will not compile.' },
      body: `# Bad page\n\nIntro line.\n\nSee <https://example.com> for more.\n`,
      headings: [],
    });
    m.nav.push({ label: 'Bad', slug: 'bad' });
    return m;
  }

  it('skips the bad page (not thrown) and still renders the good pages', async () => {
    const result = await render(manifestWithBadPage(), { theme: minimalTheme });
    const paths = result.files.map((f) => f.path);
    expect(paths).toContain('index.html'); // home still rendered
    expect(paths).not.toContain('bad/index.html'); // bad page skipped
    expect(result.errors).toBeDefined();
    expect(result.errors!.some((e) => e.slug === 'bad')).toBe(true);
  });

  it('enriches the RenderError with line, column, and a code-frame snippet', async () => {
    const result = await render(manifestWithBadPage(), { theme: minimalTheme });
    const err = result.errors!.find((e) => e.slug === 'bad')!;
    expect(typeof err.line).toBe('number');
    expect(err.snippet).toBeTruthy();
    // The snippet locates the offending source line.
    expect(err.snippet).toContain('See <https://example.com> for more.');
    // The reported line points at that line in the body (1-based).
    expect(err.snippet).toContain(`${err.line} |`);
  });

  // issue #333 (dwv): an aggregated Globals page where one symbol's doc comment
  // has an unbalanced inline-code backtick straddling a blank line, with a `{...}`
  // between the ticks. This used to abort the page ("Could not parse expression
  // with acorn") because escapeStrayBraces let the stray backtick swallow the
  // brace as "code". escapeStrayBraces now mirrors CommonMark (a code span can't
  // cross a blank line), so the brace is escaped and the page renders — this is
  // the regression guard for that fix.
  it('renders an aggregated page with an unbalanced backtick + brace (issue #333)', async () => {
    const m = makeManifest();
    m.pages.push({
      slug: 'global',
      frontmatter: { title: 'Globals', kind: 'guide', description: 'Aggregated globals.' },
      body: [
        '# Globals',
        '',
        '## getConfig',
        '',
        'Pass `{ port: 8080 } to override just the port',
        '',
        'and keep the `rest`.',
      ].join('\n'),
      headings: [],
    });
    const result = await render(m, { theme: minimalTheme });
    // No render failure, and the page is emitted (it used to be skipped).
    expect(result.errors?.some((e) => e.slug === 'global')).toBeFalsy();
    expect(result.files.map((f) => f.path)).toContain('global/index.html');
  });

  it('surfaces an unbalanced backtick as a non-fatal warning (still renders)', async () => {
    const m = makeManifest();
    m.pages.push({
      slug: 'globals',
      frontmatter: { title: 'Globals', kind: 'guide', description: 'Aggregated globals.' },
      body: [
        '# Globals',
        '',
        'Pass `{ port: 8080 } to override the port',
        '',
        'and keep the rest.',
      ].join('\n'),
      headings: [],
    });
    const result = await render(m, { theme: minimalTheme });
    // The page renders…
    expect(result.files.map((f) => f.path)).toContain('globals/index.html');
    // …and the unbalanced backtick is reported as a located warning.
    const warn = result.warnings?.find((w) => w.slug === 'globals' && typeof w.line === 'number');
    expect(warn).toBeDefined();
    expect(warn!.message).toMatch(/unbalanced inline-code backtick/);
    expect(warn!.snippet).toContain('Pass `{ port: 8080 } to override the port');
  });

  it('emits no warnings for a clean page', async () => {
    const result = await render(makeManifest(), { theme: minimalTheme });
    expect(result.warnings).toBeUndefined();
  });

  // issue #372: a ```` fence around ``` lines (a README showing Markdown)
  // desynced the pre-passes, which paired fence runs regardless of length.
  async function renderPage(slug: string, body: string) {
    const m = makeManifest();
    m.pages.push({
      slug,
      frontmatter: { title: 'Fences', kind: 'guide', description: 'Nested fences.' },
      body,
      headings: [],
    });
    const result = await render(m, { theme: minimalTheme });
    const file = result.files.find((f) => f.path === `${slug}/index.html`);
    // The visible text, with Shiki's token spans gone.
    const text = file ? asString(file).replace(/<[^>]*>/g, '') : undefined;
    return { result, text };
  }

  it('renders a ```` fence around ``` lines without a warning or a visible \\{ (#372)', async () => {
    const { result, text } = await renderPage(
      'nested',
      "# T\n\n````md\n```js\nconst a = {x: 1};\n```\nimport x from 'y'\n```\n````\n\nAfter {y: 2} and `code`.\n"
    );
    expect(result.errors?.find((e) => e.slug === 'nested')?.message).toBeUndefined();
    expect((result.warnings ?? []).filter((w) => w.slug === 'nested')).toEqual([]);
    expect(text).toContain('const a = {x: 1};');
    expect(text).toContain('After {y: 2} and');
    expect(text).not.toContain('\\{');
  });

  it('renders the prose after a ```` fence holding one ``` line (#372)', async () => {
    const { result, text } = await renderPage(
      'lost',
      '````md\n```js\ncode\n````\n\nprose {b: 1} here\n\nimport this module first.\n\n```js\nx\n```\n'
    );
    expect(result.errors?.find((e) => e.slug === 'lost')?.message).toBeUndefined();
    expect((result.warnings ?? []).filter((w) => w.slug === 'lost')).toEqual([]);
    expect(text).toContain('prose {b: 1} here');
    expect(text).toContain('import this module first.');
  });
});

describe('render() — heading ids for punctuation/emoji-only headings', () => {
  it('renders a deduped fallback id instead of `id=""`; normal ids unchanged', async () => {
    const manifest = makeManifest();
    manifest.pages[0].body = ['# Home', '## $', '## 🚀', '## 🚀', '## Intro'].join('\n\n');
    const result = await render(manifest, { theme: minimalTheme });
    const html = asString(result.files.find((f) => f.path === 'index.html')!);
    const ids = [...html.matchAll(/<h2[^>]*\sid="([^"]*)"/g)].map((m) => m[1]);
    expect(ids).toEqual(['section--24', 'section--1f680', 'section--1f680-1', 'intro']);
    expect(html).not.toMatch(/<h[1-6][^>]*\sid=""/);
  });
});

// setu renders `@param`/`@property` defaults verbatim in an inline-code span
// (`default: \`""\``). Defaults are arbitrary source text, so the span must
// carry braces, `<`, quotes and backticks through MDX untouched: no expression
// or JSX parse, no unbalanced-backtick warning, and the text reaches the HTML.
describe('render() — verbatim parameter defaults', () => {
  it('renders brace / JSX / backtick defaults in code spans without errors or warnings', async () => {
    const m = makeManifest();
    m.pages.push({
      slug: 'global',
      frontmatter: { title: 'Globals', kind: 'global', description: 'Globals.' },
      body: [
        '# Globals',
        '',
        '- `a` (string, optional, default: `""`) — a',
        "- `b` (string, optional, default: `''`) — b",
        '- `o` (object, optional, default: `{a: 1}`) — o',
        '- `br` (string, optional, default: `"{x}"`) — br',
        '- `lt` (string, optional, default: `"<b>"`) — lt',
        '- `fn` (function, optional, default: `() => {}`) — fn',
        '- `tick` (string, optional, default: ``"`x`"``) — tick',
        '',
        '**Default:** `{}`',
      ].join('\n'),
      headings: [],
    });
    const result = await render(m, { theme: minimalTheme });
    expect(result.errors?.some((e) => e.slug === 'global')).toBeFalsy();
    expect(result.warnings?.some((w) => w.slug === 'global')).toBeFalsy();
    const html = asString(result.files.find((f) => f.path === 'global/index.html')!);
    const codes = [...html.matchAll(/default: <code[^>]*>([^<]*)<\/code>/g)].map((x) => x[1]);
    expect(codes).toEqual([
      '&quot;&quot;',
      "''",
      '{a: 1}',
      '&quot;{x}&quot;',
      // `<` is escaped; `>` needs no escaping in text.
      '&quot;&lt;b>&quot;',
      '() => {}',
      '&quot;`x`&quot;',
    ]);
  });
});

describe('render() — literal angle-bracket words with braces', () => {
  // setu writes a non-markup tag in prose as escaped text (`\<Foo bar="{x}">`);
  // its braces are prose, so they must be escaped like any other, or MDX reads
  // `{x}` as an expression ("x is not defined") and skips the page.
  it('renders `\\<Foo bar="{x}">c\\</Foo>` as text', async () => {
    const m = makeManifest();
    m.pages.push({
      slug: 'module/lit',
      frontmatter: { title: 'lit', kind: 'module', description: 'A page.' },
      body: '# lit\n\na \\<Foo bar="{x}">c\\</Foo> d\n',
      headings: [],
    });
    m.nav.push({ label: 'lit', slug: 'module/lit' });
    const result = await render(m, { theme: minimalTheme });
    const err = result.errors?.find((e) => e.slug === 'module/lit');
    expect(err, err?.message).toBeUndefined();
    const file = result.files.find((f) => f.path === 'module/lit/index.html');
    expect(file && asString(file)).toContain('a &lt;Foo bar=&quot;{x}&quot;>c&lt;/Foo> d');
  });
});

describe('render() — braces in page text always render as written (#363)', () => {
  async function renderBody(body: string): Promise<string> {
    const m = makeManifest();
    m.pages.push({
      slug: 'module/braces',
      frontmatter: { title: 'braces', kind: 'module', description: 'A page.' },
      body: `# braces\n\n${body}`,
      headings: [],
    });
    m.nav.push({ label: 'braces', slug: 'module/braces' });
    const result = await render(m, { theme: minimalTheme });
    const err = result.errors?.find((e) => e.slug === 'module/braces');
    expect(err, err?.message).toBeUndefined();
    const file = result.files.find((f) => f.path === 'module/braces/index.html');
    expect(file).toBeDefined();
    return asString(file!);
  }
  /** The page's main text, markup removed. */
  const textOf = (html: string): string =>
    (/<main[\s\S]*<\/main>/.exec(html)?.[0] ?? html).replace(/<[^>]+>/g, '');

  // Each shape holds a backtick the pre-passes and MDX read differently, so the
  // braces after it reach MDX unescaped; they must still render as text.
  it.each<[string, string]>([
    ['a backtick in a link title', "[t](u '`') {1+2} `"],
    ['a backtick in an image title', '![t](u "`") {1+2} `'],
    ['a backtick in a reference label', '[t][b`c] {1+2} `\n\n[b`c]: u'],
    ['a backtick in a spaced attribute', '<a href = "`">x</a> {1+2} `'],
    ['a backtick in a hyphenated tag', '<x-y a="`"></x-y> {1+2} `'],
    ['a backtick in a namespaced tag', '<a:b c="`"></a:b> {1+2} `'],
    ['a backtick after a namespaced attribute', '<p a:b="`"></p> {1+2} `'],
    ['a backtick after a `$` attribute', '<p $a="`"></p> {1+2} `'],
    ['a backtick after a `_` attribute', '<p _a="`"></p> {1+2} `'],
    ['a backtick after unspaced attributes', '<p a="1"b="`"></p> {1+2} `'],
    ['a backtick at the end of a bare URL', 'see http://a.b/e` {1+2} ` end'],
    ['a braces line inside a backtick pair', 'a `b\n{1+2}\nc` d'],
    ['a footnote definition inside a backtick pair', 'a `b [^1] {1+2}\n[^1]: c` d'],
    ['lone carriage returns inside a backtick pair', 'a `b\r{1+2}\rc` d'],
  ])('with %s', async (_name, body) => {
    expect(textOf(await renderBody(body))).toContain('{1+2}');
  });

  it('renders an attribute written with braces as a string attribute', async () => {
    const html = await renderBody("[t](u '`') <x1 a={1+2}>z</x1> `");
    expect(html).toContain('<x1 a="{1+2}">z</x1>');
  });

  it('drops a spread attribute', async () => {
    const html = await renderBody("[t](u '`') <x1 {...{ a: 1 }}>z</x1> `");
    expect(html).toContain('<x1>z</x1>');
  });

  it('still renders nothing for an HTML comment', async () => {
    const html = await renderBody('a <!-- note --> b\n\n- <!-- x -->\n- y\n');
    expect(textOf(html)).toContain('a  b');
    expect(html).not.toContain('note');
    expect(html).not.toContain('/**/');
  });
});

describe('render() — inline tags inside code (#363)', () => {
  async function renderBody(body: string): Promise<string> {
    const m = makeManifest();
    m.pages.push({
      slug: 'module/tags',
      frontmatter: { title: 'tags', kind: 'module', description: 'A page.' },
      body: `# tags\n\n${body}`,
      headings: [],
    });
    m.nav.push({ label: 'tags', slug: 'module/tags' });
    const result = await render(m, { theme: minimalTheme });
    const err = result.errors?.find((e) => e.slug === 'module/tags');
    expect(err, err?.message).toBeUndefined();
    const file = result.files.find((f) => f.path === 'module/tags/index.html');
    expect(file).toBeDefined();
    return asString(file!);
  }
  /** The text of each `<code>` element (inline code only: no nested markup). */
  const codeTexts = (html: string): string[] =>
    [...html.matchAll(/<code(?: [^>]*)?>([^<]*)<\/code>/g)].map((m) => m[1]);

  it('a tag inside a code span stays inside the code span', async () => {
    const html = await renderBody('a `b {@link Foo <x1/>} c` d\n');
    expect(codeTexts(html)).toContain('b {@link Foo &lt;x1/>} c');
    expect(html).not.toContain('<x1');
  });

  it('a component written inside a code span stays code text', async () => {
    const html = await renderBody('a `b {@link Foo <Callout>x</Callout>} c` d\n');
    expect(codeTexts(html)).toContain('b {@link Foo &lt;Callout>x&lt;/Callout>} c');
    expect(html).not.toContain('role="note"');
  });

  it('a prose tag whose text holds backtick runs is one code span', async () => {
    const html = await renderBody('see {@link a `` <x1/> ` b} here\n');
    expect(codeTexts(html)).toContain('@link a `` &lt;x1/> ` b');
    expect(html).not.toContain('<x1');
  });

  it('a prose tag right after a code span stays apart from it', async () => {
    const html = await renderBody('see `<x1/>`{@link a``b} here\n');
    expect(codeTexts(html)).toEqual(expect.arrayContaining(['&lt;x1/>', '@link a``b']));
    expect(html).not.toContain('<x1');
  });

  it('shows a tag in an @example, a fenced block and a code span as written', async () => {
    const html = await renderBody(
      '```js\n// shows a tag: {@link Foo}\nconst doc = "{@link Foo}";\n```\n\nInline `{@link Foo}` here.\n'
    );
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toContain('// shows a tag: {@link Foo}');
    expect(text).toMatch(/const doc = (?:"|&quot;|&#34;)\{@link Foo\}(?:"|&quot;|&#34;);/);
    expect(codeTexts(html)).toContain('{@link Foo}');
    expect(html).not.toContain('`@link Foo`');
  });

  it('a code span in a table cell ends at the cell boundary', async () => {
    const html = await renderBody('| a | b |\n|---|---|\n| `x | {1+2}` | c |\n');
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toContain('`x');
    expect(text).toContain('{1+2}`');
  });

  /** The page's main content. */
  const mainOf = (html: string): string => /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? html;

  it('shows prose tags as inline code, as before', async () => {
    const html = mainOf(
      await renderBody(
        'see {@link Foo} and {@link Bar|label}.\n\n' +
          '- a {@tutorial x} in a list\n\n' +
          '> a {@link https://a.b/c|site} in a quote\n\n' +
          'a {@link Foo|*b*} and {@link a\\*b &amp; c} and {@link `Foo` label}\n\n' +
          'see {@link Foo\nBar} end\n'
      )
    );
    expect(codeTexts(html)).toEqual([
      '@link Foo',
      '@link Bar|label',
      '@tutorial x',
      '@link https://a.b/c|site',
      '@link Foo|*b*',
      '@link a\\*b &amp;amp; c',
      '@link `Foo` label',
      '@link Foo Bar',
    ]);
    expect(html.replace(/<code [^>]*>/g, '<code>')).toContain(
      'see <code>@link Foo</code> and <code>@link Bar|label</code>.'
    );
  });

  it('keeps the braces of a tag in a fence, a code span, an attribute and an image', async () => {
    const html = mainOf(
      await renderBody(
        '```\n{@link A}\n```\n\n' +
          'a `{@link B}` b\n\n' +
          '<span title="{@link C}">s</span>\n\n' +
          '![see {@link D}](d.png)\n\n' +
          '[e](u "{@link F}")\n'
      )
    );
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toContain('{@link A}');
    expect(codeTexts(html)).toContain('{@link B}');
    expect(html).toContain('title="{@link C}"');
    expect(html).toContain('alt="see @link D"');
    expect(html).toContain('title="{@link F}"');
    expect(html).not.toMatch(/[\uE000-\uE002]/);
  });

  it('shows a tag split across blocks or table cells as written', async () => {
    const text = mainOf(
      await renderBody('a {@link Foo\n\nBar} b\n\n| a | b |\n|---|---|\n| {@link x|y} | c |\n')
    ).replace(/<[^>]+>/g, '');
    expect(text).toContain('a {@link Foo');
    expect(text).toContain('Bar} b');
    expect(text).toContain('{@link x');
    expect(text).toContain('y}');
  });

  it('keeps private-use characters already in the text', async () => {
    const text = mainOf(
      await renderBody('a \uE000 b \uE001 c \uE002\uE010 {@link Foo} d\n')
    ).replace(/<[^>]+>/g, '');
    expect(text).toContain('a \uE000 b \uE001 c \uE002\uE010 @link Foo d');
  });

  it('a character reference for a private-use character stays as written', async () => {
    const open = String.fromCharCode(0xe000);
    const close = String.fromCharCode(0xe001);
    const html = mainOf(
      await renderBody(
        'ref &#xE000;@a x&#xE001; y, &#57344;@b&#57345; and {@link Foo}\n\n' +
          'see {@link a &#xE001; b} end\n'
      )
    );
    expect(codeTexts(html)).toEqual(['@link Foo', '@link a &amp;#xE001; b']);
    expect(html.replace(/<[^>]+>/g, '')).toContain(
      `ref ${open}@a x${close} y, ${open}@b${close} and @link Foo`
    );
  });

  // A backtick MDX reads as part of a link, an attribute or a URL must not turn
  // the code span after it into markup.
  it.each<[string, string]>([
    ['a link title', "[t](u '`') `a {@link <x1/>} c` y `"],
    ['an image title', '![t](u "`") `a {@link Foo} <x1/>` y `'],
    ['a hyphenated tag', '<x-y a="`"/> `a {@link <x1/>} c` y `'],
    ['a footnote definition', 'p ` q[^1]\n[^1]: `a {@link <x1/>} c` y `'],
    ['lone carriage returns', 'p ` q\r\r`a {@link <x1/>} c` y `'],
    ['a reference label', '[t][b`c] `a {@link <x1/>} c` y `\n\n[b`c]: u'],
    ['a bare URL', 'http://a.b/c` `a {@link <x1/>} c` y `'],
    ['a braces line', 'p ` q\n{1}\n`a {@link <x1/>} c` y `'],
  ])('a tag inside a code span stays code after %s', async (_name, body) => {
    const html = mainOf(await renderBody(body));
    expect(html).not.toContain('<x1');
    expect(html.replace(/<[^>]+>/g, '')).toContain('&lt;x1/>');
  });

  it.each<[string, string]>([
    ['a bare URL', 'see http://a.b/c{@link Foo} and `<x1/>` end'],
    ['a bare URL in parentheses', '(see https://a.b/c){@link Foo} and `<x1/>` end'],
    ['a www. link', 'www.a.b{@link Foo} and `<x1/>` end'],
    ['an email address', 'a@b.co{@link Foo} and `<x1/>` end'],
    ['a URL and two tags', 'see http://a.b/c{@link Foo}{@link Bar} and `<x1/>` end'],
  ])('a tag glued to %s leaves the code span after it code', async (_name, body) => {
    const html = mainOf(await renderBody(body));
    expect(html).not.toContain('<x1');
    expect(codeTexts(html)).toContain('&lt;x1/>');
  });

  it('turns a tag holding markup into one code span', async () => {
    const html = mainOf(await renderBody('see {@link a <x1/> *b* c} here\n'));
    expect(html).not.toContain('<x1');
    expect(codeTexts(html)).toContain('@link a &lt;x1/> *b* c');
  });
});

/** The props a page hands to the island called `name` (via its data-island-id). */
function islandProps(html: string, name: string): Record<string, unknown> {
  const id = new RegExp(`data-island="${name}" data-island-id="([^"]+)"`).exec(html)?.[1];
  expect(id, `no ${name} island on the page`).toBeDefined();
  const payload = /<script type="application\/json" data-island-props>(.*?)<\/script>/su.exec(
    html
  )?.[1];
  expect(payload, 'no island props payload on the page').toBeDefined();
  return (JSON.parse(payload!) as Record<string, Record<string, unknown>>)[id!];
}

describe('render() — the mobile drawer knows the current page (#303)', () => {
  it('hands the mobile-nav island the same currentSlug and nav as the desktop sidebar', async () => {
    const result = await render(makeManifest(), { theme: minimalTheme });
    const page = asString(result.files.find((f) => f.path === 'guide/intro/index.html')!);
    const mobile = islandProps(page, 'mobile-nav');
    const desktop = islandProps(page, 'sidebar');
    expect(mobile.currentSlug).toBe('guide/intro');
    expect(mobile.currentSlug).toBe(desktop.currentSlug);
    expect(mobile.nav).toEqual(desktop.nav);
  });
});

describe('render() — locale links to a page whose slug is index (#333)', () => {
  it('links the Index class page with a trailing slash in the switcher and hreflang', async () => {
    const manifest = makeManifest();
    manifest.pages.push({
      slug: 'index',
      frontmatter: { title: 'Index', kind: 'class' },
      body: '# Index\n\nA class named Index.\n',
      headings: [],
    });
    const result = await render(manifest, {
      theme: minimalTheme,
      locale: {
        code: 'en',
        defaultLocale: 'en',
        messages: {},
        siteBasePath: '/',
        locales: [
          { code: 'en', label: 'English' },
          { code: 'fr', label: 'Français' },
        ],
      },
    });
    const page = asString(result.files.find((f) => f.path === 'index/index.html')!);
    expect(page).toContain('<link rel="alternate" hreflang="fr" href="/fr/index/"');
    expect(page).toContain('<link rel="alternate" hreflang="en" href="/index/"');
    const switcher = islandProps(page, 'language-switcher') as {
      locales: Array<{ code: string; href: string }>;
    };
    expect(switcher.locales.map((l) => l.href)).toEqual(['/index/', '/fr/index/']);
  });
});

// The grammar set is chosen by scanning page bodies for fence languages; a fence
// the scan missed rendered as plain text unless another fence on the site used
// that language. Shiki's highlighter is a process-wide singleton whose grammars
// accumulate, so each case uses a language no other test in this file loads.
describe('render() — issue #420: fence languages in every fence form', () => {
  function manifestWith(slug: string, body: string): SiteManifest {
    const m = makeManifest();
    m.pages.push({
      slug,
      frontmatter: { title: slug, kind: 'guide', description: 'A page.' },
      body,
      headings: [],
    });
    m.nav.push({ label: slug, slug });
    return m;
  }

  async function renderOne(slug: string, body: string) {
    const result = await render(manifestWith(slug, body), { theme: minimalTheme });
    const err = result.errors?.find((e) => e.slug === slug);
    const file = result.files.find((f) => f.path === `${slug}/index.html`);
    return { err, html: file ? asString(file) : undefined };
  }

  /** The first `<pre>…</pre>` of the page. */
  function preOf(html: string | undefined): string {
    const start = html?.indexOf('<pre') ?? -1;
    expect(start, 'expected a <pre> block').toBeGreaterThanOrEqual(0);
    return html!.slice(start, html!.indexOf('</pre>', start) + 6);
  }

  it.each<[string, string, string]>([
    ['a blockquote', 'quote', '# Page\n\n> ```swift\n> let a = 1\n> ```\n'],
    ['a four-backtick fence', 'long', '# Page\n\n````kotlin\nval a = 1\n````\n'],
    ['a space before the language', 'space', '# Page\n\n``` go\nvar a = 1\n```\n'],
    ['a list item first line', 'item', '# Page\n\n- ```rust\n  let a = 1;\n  ```\n'],
    // Regression guards: these forms were already found before #420.
    [
      'a list item indented under a paragraph',
      'under',
      '# Page\n\n- Item:\n\n  ```scala\n  val a = 1\n  ```\n',
    ],
    ['a tilde fence', 'tilde', '# Page\n\n~~~zig\nconst a = 1;\n~~~\n'],
    ['a fence indented four spaces', 'indent', '# Page\n\n    ```haskell\n    a = 1\n    ```\n'],
  ])('highlights a fence in %s', async (_name, slug, body) => {
    const { err, html } = await renderOne(slug, body);
    expect(err, err?.message).toBeUndefined();
    const pre = preOf(html);
    expect(pre).toMatch(/\bshiki\b/);
    // A highlighted token carries an inline color; the plain fallback is a bare <span>.
    expect(pre).toMatch(/<span style="color:/);
  });

  it('leaves a triple-backtick span mid-line as inline code', async () => {
    const { err, html } = await renderOne('inline', '# Page\n\ntext ```toml x = 1``` more\n');
    expect(err, err?.message).toBeUndefined();
    expect(html).not.toContain('<pre');
    expect(html).toMatch(/<code[^>]*>toml x = 1<\/code>/);
  });
});

// rehype-shiki matches a fence's `language-*` class against the loaded languages
// case-sensitively, so ```JS / ~~~TS / ```C# rendered as plain text even though
// the lower-cased grammar was loaded.
describe('render() — fence language case (#415)', () => {
  function manifestWith(slug: string, body: string): SiteManifest {
    const m = makeManifest();
    m.pages.push({
      slug,
      frontmatter: { title: slug, kind: 'guide', description: 'A page.' },
      body,
      headings: [],
    });
    m.nav.push({ label: slug, slug });
    return m;
  }

  async function renderOne(slug: string, body: string) {
    const manifest = manifestWith(slug, body);
    const result = await render(manifest, { theme: minimalTheme });
    const err = result.errors?.find((e) => e.slug === slug);
    const file = result.files.find((f) => f.path === `${slug}/index.html`);
    const html = file ? asString(file) : undefined;
    const pre = html?.match(/<pre[^>]*\bshiki\b[\s\S]*?<\/pre>/)?.[0];
    return { manifest, err, html, pre };
  }

  /** A Shiki token span carries both palettes (light inline + `--shiki-dark`). */
  const TOKEN = /<span style="[^"]*--shiki-dark/;

  it.each([
    ['JS', '```', 'const x = 1;'],
    ['TS', '~~~', 'const x: number = 1;'],
    ['C#', '```', 'public class Foo { }'],
    ['C++', '```', 'int main() { return 0; }'],
    ['Python', '```', 'def foo():\n    return 1'],
  ])('highlights a %s fence', async (lang, fence, code) => {
    const slug = `fence-${lang.toLowerCase().replace(/[^a-z]/g, 'x')}`;
    const body = `# Page\n\n${fence}${lang}\n${code}\n${fence}\n`;
    const { err, pre } = await renderOne(slug, body);
    expect(err, err?.message).toBeUndefined();
    expect(pre).toBeDefined();
    expect(pre).toMatch(TOKEN);
    if (lang === 'JS') expect(pre).toMatch(/<span[^>]*>const<\/span>/);
  });

  it('leaves an unknown language as plain text', async () => {
    const { err, html, pre } = await renderOne('nope', '# Page\n\n```NotALang\nfoo bar\n```\n');
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain('foo bar');
    expect(pre ?? '').not.toMatch(TOKEN);
  });

  it('renders ```JS exactly like ```js', async () => {
    const code = 'const x = 1;\nexport default x;';
    const lower = await renderOne('same', `# Page\n\n\`\`\`js\n${code}\n\`\`\`\n`);
    const upper = await renderOne('same', `# Page\n\n\`\`\`JS\n${code}\n\`\`\`\n`);
    expect(lower.pre).toBeDefined();
    expect(upper.pre).toBe(lower.pre);
  });

  it('highlights an upper-case fence inside a Playground', async () => {
    const body = [
      '# Demo',
      '',
      '<Playground providers="codepen" filename="resize.js">',
      '',
      '```JS',
      'const a = 1;',
      '```',
      '',
      '</Playground>',
      '',
    ].join('\n');
    const { err, html, pre } = await renderOne('pg', body);
    expect(err, err?.message).toBeUndefined();
    expect(html).toContain('data-island="playground"');
    expect(html).toContain('resize.js');
    expect(pre).toMatch(TOKEN);
  });

  it('keeps the info string as written in the page body', async () => {
    const { manifest } = await renderOne('body', '# Page\n\n```JS\nconst x = 1;\n```\n');
    expect(manifest.pages.find((p) => p.slug === 'body')?.body).toContain('```JS');
  });
});

describe('render() — every page fails (#401)', () => {
  // An angle-bracket autolink is MDX-hostile (see the #333 describe above), so a
  // page with this body always fails to compile.
  const BAD_BODY = `# Bad\n\nSee <https://example.com> for more.\n`;

  function allBad(): SiteManifest {
    const m = makeManifest();
    for (const page of m.pages) page.body = BAD_BODY;
    return m;
  }

  it('resolves (never throws) and flags that no content page rendered', async () => {
    const result = await render(allBad(), { theme: minimalTheme });
    expect(result.stats.pageCount).toBe(0);
    expect(result.errors).toHaveLength(2);
    expect(result.noContentRendered).toBeDefined();
    expect(result.noContentRendered!.failed).toBe(2);
    expect(result.noContentRendered!.sameMessage).toBe(2);
    // The first failure in page order: the home page.
    expect(result.noContentRendered!.first).toMatchObject({ slug: '' });
    expect(result.noContentRendered!.first.snippet).toContain('See <https://example.com>');
  });

  it('leaves the flag unset when at least one content page rendered', async () => {
    const m = makeManifest();
    m.pages[1].body = BAD_BODY;
    const result = await render(m, { theme: minimalTheme });
    expect(result.stats.pageCount).toBe(1);
    expect(result.errors).toHaveLength(1);
    expect(result.noContentRendered).toBeUndefined();
  });

  it('still flags it when only source-viewer pages rendered', async () => {
    const m = allBad();
    m.pages.push({
      slug: 'source/lib/queue-js',
      frontmatter: { title: 'queue.js', kind: 'source', hidden: true },
      body: '',
      source: { code: 'export const x = 1;\n', language: 'js', filename: 'queue.js' },
    });
    const result = await render(m, { theme: minimalTheme });
    expect(result.stats.pageCount).toBe(1); // the source viewer
    // The rendered source viewer doesn't count; the two content failures do.
    expect(result.noContentRendered).toMatchObject({
      failed: 2,
      sameMessage: 2,
      first: { slug: '' },
    });
  });

  it('does not flag an empty manifest', async () => {
    const m = makeManifest();
    m.pages = [];
    m.nav = [];
    const result = await render(m, { theme: minimalTheme });
    expect(result.stats.pageCount).toBe(0);
    expect(result.errors).toBeUndefined();
    expect(result.noContentRendered).toBeUndefined();
  });
});

describe('render() — user grammars and aliases (shiki.langs / langAlias)', () => {
  const grammar = {
    name: 'mylang',
    scopeName: 'source.mylang',
    aliases: ['ml'],
    patterns: [{ match: '\\bkw\\b', name: 'keyword.control.mylang' }],
  };
  const theme = {
    ...minimalTheme,
    tokens: {
      ...minimalTheme.tokens,
      shiki: {
        ...minimalTheme.tokens.shiki,
        langs: [grammar],
        langAlias: { other: 'mylang', basic: 'vb' },
      },
    },
  };
  const TOKEN = /<span style="[^"]*--shiki-dark/;

  async function renderFence(slug: string, lang: string, code: string) {
    const m = makeManifest();
    m.pages.push({
      slug,
      frontmatter: { title: slug, kind: 'guide', description: 'A page.' },
      body: `# Page\n\n\`\`\`${lang}\n${code}\n\`\`\`\n`,
      headings: [],
    });
    m.nav.push({ label: slug, slug });
    const result = await render(m, { theme });
    const err = result.errors?.find((e) => e.slug === slug);
    const file = result.files.find((f) => f.path === `${slug}/index.html`);
    return {
      err,
      pre: file ? asString(file).match(/<pre[^>]*\bshiki\b[\s\S]*?<\/pre>/)?.[0] : undefined,
    };
  }

  it.each([
    ['its name', 'mylang'],
    ['an alias, any case', 'ML'],
    ['a langAlias key', 'other'],
  ])('highlights a user grammar fence by %s', async (_label, lang) => {
    const { err, pre } = await renderFence(`user-${lang.toLowerCase()}`, lang, 'kw thing');
    expect(err, err?.message).toBeUndefined();
    expect(pre).toMatch(TOKEN);
  });

  it('highlights a langAlias key that points at a bundled language', async () => {
    const { err, pre } = await renderFence('alias-vb', 'basic', 'Function Foo()\nEnd Function');
    expect(err, err?.message).toBeUndefined();
    expect(pre).toMatch(TOKEN);
  });

  it.each([
    ['a dotted grammar name', 'vb.net'],
    ['a dotted langAlias key', 'asp.net'],
    ['an alias chain', 'chain-a'],
  ])('highlights a fence named by %s', async (_label, lang) => {
    const dotted = {
      ...theme,
      tokens: {
        ...theme.tokens,
        shiki: {
          ...theme.tokens.shiki,
          langs: [grammar, { ...grammar, name: 'vb.net', scopeName: 'source.vbnet', aliases: [] }],
          langAlias: { 'chain-a': 'chain-b', 'chain-b': 'mylang', 'asp.net': 'mylang' },
        },
      },
    };
    const m = makeManifest();
    const slug = `fence-${lang.replace('.', '-')}`;
    m.pages.push({
      slug,
      frontmatter: { title: slug, kind: 'guide', description: 'A page.' },
      body: `# Page\n\n\`\`\`${lang}\nkw thing\n\`\`\`\n`,
      headings: [],
    });
    m.nav.push({ label: slug, slug });
    const result = await render(m, { theme: dotted });
    expect(result.errors?.[0]?.message).toBeUndefined();
    const html = asString(result.files.find((f) => f.path === `${slug}/index.html`)!);
    expect(html.match(/<pre[^>]*\bshiki\b[\s\S]*?<\/pre>/)?.[0]).toMatch(TOKEN);
  });

  it('highlights a langAlias key that points at ansi', async () => {
    const ansi = {
      ...theme,
      tokens: { ...theme.tokens, shiki: { ...theme.tokens.shiki, langAlias: { term: 'ansi' } } },
    };
    const m = makeManifest();
    m.pages.push({
      slug: 'term',
      frontmatter: { title: 'term', kind: 'guide', description: 'A page.' },
      body: '# Page\n\n```term\n\u001b[31mred\u001b[0m\n```\n',
      headings: [],
    });
    m.nav.push({ label: 'term', slug: 'term' });
    const result = await render(m, { theme: ansi });
    expect(result.errors?.[0]?.message).toBeUndefined();
    const html = asString(result.files.find((f) => f.path === 'term/index.html')!);
    expect(html).toMatch(/<span style="[^"]*color[^"]*">red<\/span>/i);
  });
});
