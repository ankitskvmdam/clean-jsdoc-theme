import { describe, it, expect } from 'vitest';
import type { List, ListItem, RootContent } from 'mdast';
import type { MdxJsxFlowElement } from 'mdast-util-mdx-jsx';
import { htmlToMdastBlocks, markdownToMdastBlocks } from '../mdast/from-html';

// #416: a <playground>/<steps>/<tabs> container inside a list item or a
// blockquote stays where it was written instead of being lifted out (which
// ended the list or quote early).

const isJsx =
  (name: string) =>
  (node: unknown): node is MdxJsxFlowElement =>
    !!node &&
    (node as MdxJsxFlowElement).type === 'mdxJsxFlowElement' &&
    (node as MdxJsxFlowElement).name === name;

const CONTAINERS = {
  steps: {
    md: ['<steps>', '<step label="A">', '', 'Do **A**.', '', '</step>', '</steps>'],
    jsx: 'Steps',
    item: 'Step',
  },
  tabs: {
    md: ['<tabs>', '<tab label="npm">', '', '```sh', 'npm i', '```', '', '</tab>', '</tabs>'],
    jsx: 'Tabs',
    item: 'Tab',
  },
  playground: {
    md: ['<playground codepen>', '', '```js', 'run(1);', '```', '', '</playground>'],
    jsx: 'Playground',
    item: undefined,
  },
} as const;

const indent = (lines: readonly string[], prefix: string): string =>
  lines.map((l) => (l === '' ? prefix.trimEnd() : prefix + l)).join('\n');

/** Every JSX node of `name` at any depth. */
const findAll = (nodes: readonly RootContent[], name: string): MdxJsxFlowElement[] => {
  const out: MdxJsxFlowElement[] = [];
  const visit = (list: readonly unknown[]): void => {
    for (const n of list) {
      if (isJsx(name)(n)) out.push(n);
      const kids = (n as { children?: unknown[] }).children;
      if (Array.isArray(kids)) visit(kids);
    }
  };
  visit(nodes);
  return out;
};

const expectContainer = (node: RootContent | undefined, key: keyof typeof CONTAINERS): void => {
  const spec = CONTAINERS[key];
  expect(isJsx(spec.jsx)(node)).toBe(true);
  const el = node as MdxJsxFlowElement;
  if (spec.item) {
    const items = el.children.filter(isJsx(spec.item));
    expect(items).toHaveLength(1);
    expect(JSON.stringify(items[0])).toMatch(key === 'steps' ? /"strong"/ : /"code"/);
  } else {
    expect(el.children[0]?.type).toBe('code');
    expect((el.children[0] as { value: string }).value).toBe('run(1);');
  }
};

describe.each(Object.keys(CONTAINERS) as (keyof typeof CONTAINERS)[])(
  '<%s> container nested in prose markdown (#416)',
  (key) => {
    const body = CONTAINERS[key].md;

    it('stays inside its list item and the list continues', () => {
      const md = `- one\n\n${indent(body, '  ')}\n\n- two`;
      const blocks = markdownToMdastBlocks(md);
      expect(blocks).toHaveLength(1);
      const list = blocks[0] as List;
      expect(list.type).toBe('list');
      expect(list.children).toHaveLength(2);
      const first = list.children[0] as ListItem;
      expect(first.children[0]?.type).toBe('paragraph');
      expectContainer(first.children[1] as RootContent, key);
      expect(JSON.stringify(list.children[1])).toContain('two');
      expect(JSON.stringify(blocks)).not.toMatch(/<\/?(steps|step|tabs|tab|playground)\b/);
    });

    it('stays inside an ordered item of a nested list', () => {
      const md = `1. outer\n   - inner\n\n${indent(body, '     ')}\n\n   - inner two\n2. after`;
      const blocks = markdownToMdastBlocks(md);
      expect(blocks).toHaveLength(1);
      const outer = blocks[0] as List;
      expect(outer.children).toHaveLength(2);
      const innerList = (outer.children[0] as ListItem).children[1] as List;
      expect(innerList.type).toBe('list');
      expect(innerList.children).toHaveLength(2);
      expectContainer((innerList.children[0] as ListItem).children[1] as RootContent, key);
    });

    it('stays inside its blockquote and the quote continues', () => {
      const md = `> before\n>\n${indent(body, '> ')}\n>\n> after`;
      const blocks = markdownToMdastBlocks(md);
      expect(blocks).toHaveLength(1);
      const quote = blocks[0] as { type: string; children: RootContent[] };
      expect(quote.type).toBe('blockquote');
      expect(quote.children).toHaveLength(3);
      expectContainer(quote.children[1], key);
      expect(JSON.stringify(quote.children[2])).toContain('after');
    });

    it('stays inside an alert callout', () => {
      const md = `> [!TIP]\n> before\n>\n${indent(body, '> ')}\n>\n> after`;
      const blocks = markdownToMdastBlocks(md);
      expect(blocks).toHaveLength(1);
      expect(isJsx('Callout')(blocks[0])).toBe(true);
      expect(findAll(blocks, CONTAINERS[key].jsx)).toHaveLength(1);
      expect(JSON.stringify(blocks[0])).toContain('after');
    });

    it('keeps the top-level container output unchanged', () => {
      const blocks = markdownToMdastBlocks(`intro\n\n${body.join('\n')}\n\noutro`);
      expect(blocks).toHaveLength(3);
      expectContainer(blocks[1], key);
    });
  }
);

describe('nested containers — tight markdown (no blank lines) (#416)', () => {
  it('parses Markdown inside a tight <steps> in a list item, as at top level', () => {
    const md =
      '- one\n  <steps>\n  <step label="A">\n  Run `npm i` **now**.\n  </step>\n  </steps>\n- two';
    const blocks = markdownToMdastBlocks(md);
    expect(blocks).toHaveLength(1);
    const list = blocks[0] as List;
    expect(list.children).toHaveLength(2);
    const [stepsNode] = findAll(list.children[0].children as RootContent[], 'Steps');
    expect(stepsNode).toBeDefined();
    const json = JSON.stringify(stepsNode);
    expect(json).toContain('"inlineCode"');
    expect(json).toContain('"strong"');
  });

  it('lowers the fence of a tight <tabs> in a blockquote to code', () => {
    const md =
      '> <tabs>\n> <tab label="npm">\n> ```sh\n> npm i\n> ```\n> </tab>\n> </tabs>\n> after';
    const blocks = markdownToMdastBlocks(md);
    expect(blocks).toHaveLength(1);
    const [tabsNode] = findAll(blocks, 'Tabs');
    expect(tabsNode).toBeDefined();
    expect(JSON.stringify(tabsNode)).toContain('"code"');
  });
});

describe('nested containers — column-0 tags (#416)', () => {
  it('still splits a column-0 container that lazily continues a list item, as before', () => {
    const blocks = markdownToMdastBlocks(
      '- one\n<steps>\n<step label="A">\nDo A.\n</step>\n</steps>'
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0].type).toBe('list');
    expect(isJsx('Steps')(blocks[1])).toBe(true);
  });
});

describe('nested containers — HTML prose (JSDoc descriptions) (#416)', () => {
  it('keeps <steps> inside its <li>', () => {
    const blocks = htmlToMdastBlocks(
      '<ul><li><p>one</p><steps><step label="A"><p>Do A.</p></step></steps></li><li><p>two</p></li></ul>'
    );
    expect(blocks).toHaveLength(1);
    const list = blocks[0] as List;
    expect(list.children).toHaveLength(2);
    expect(isJsx('Steps')(list.children[0].children[1])).toBe(true);
  });

  it('keeps <playground> inside its <blockquote>', () => {
    const blocks = htmlToMdastBlocks(
      '<blockquote><p>q</p><playground codepen><pre><code class="language-js">run(1);</code></pre></playground><p>after</p></blockquote>'
    );
    expect(blocks).toHaveLength(1);
    const quote = blocks[0] as { type: string; children: RootContent[] };
    expect(quote.type).toBe('blockquote');
    expect(quote.children).toHaveLength(3);
    expect(isJsx('Playground')(quote.children[1])).toBe(true);
  });

  it('keeps a <tabs group> inside its <li> with the group', () => {
    const blocks = htmlToMdastBlocks(
      '<ol><li><tabs group="pm"><tab label="npm" value="n"><p>x</p></tab></tabs></li></ol>'
    );
    const [t] = findAll(blocks, 'Tabs');
    expect(t).toBeDefined();
    expect(JSON.stringify(t)).toContain('pm');
    expect(blocks).toHaveLength(1);
  });
});

describe.each(Object.keys(CONTAINERS) as (keyof typeof CONTAINERS)[])(
  'a <%s> example shown in a code block inside a list item or blockquote (#416 review)',
  (key) => {
    const body = CONTAINERS[key].md;
    const source = body.join('\n');
    const codeValues = (nodes: readonly RootContent[]): string[] => {
      const out: string[] = [];
      const visit = (list: readonly unknown[]): void => {
        for (const n of list) {
          if ((n as { type?: string }).type === 'code') out.push((n as { value: string }).value);
          const kids = (n as { children?: unknown[] }).children;
          if (Array.isArray(kids)) visit(kids);
        }
      };
      visit(nodes);
      return out;
    };

    it('keeps a fenced example in a list item verbatim', () => {
      const md = `- one\n\n${indent(['````md', ...body, '````'], '  ')}\n\n- two`;
      const blocks = markdownToMdastBlocks(md);
      expect(blocks).toHaveLength(1);
      expect((blocks[0] as List).children).toHaveLength(2);
      expect(codeValues(blocks)).toContain(source);
      expect(findAll(blocks, CONTAINERS[key].jsx)).toHaveLength(0);
      expect(JSON.stringify(blocks)).not.toContain('setu-c');
    });

    it('keeps a fenced example in a blockquote verbatim', () => {
      const md = `> before\n>\n${indent(['````md', ...body, '````'], '> ')}\n>\n> after`;
      const blocks = markdownToMdastBlocks(md);
      expect(blocks).toHaveLength(1);
      expect(codeValues(blocks)).toContain(source);
      expect(JSON.stringify(blocks)).not.toContain('setu-c');
    });

    it('keeps an indented example in a list item verbatim', () => {
      const md = `- one\n\n${indent(body, '      ')}\n\n- two`;
      const blocks = markdownToMdastBlocks(md);
      expect(codeValues(blocks)).toContain(source);
      expect(JSON.stringify(blocks)).not.toContain('setu-c');
    });
  }
);

describe('a nested container whose example fence shows container tags (#416 review)', () => {
  it('lowers the outer container and keeps the inner example verbatim', () => {
    const md =
      '- one\n\n  <steps>\n  <step label="A">\n\n  ````md\n  <tabs>\n  </tabs>\n  ````\n\n  </step>\n  </steps>\n\n- two';
    const blocks = markdownToMdastBlocks(md);
    expect(blocks).toHaveLength(1);
    const [s] = findAll(blocks, 'Steps');
    expect(s).toBeDefined();
    expect(JSON.stringify(s)).toContain(JSON.stringify('<tabs>\n</tabs>').slice(1, -1));
    expect(JSON.stringify(blocks)).not.toContain('setu-c');
  });
});

describe('a container opened in a list item but closed after the list (#416 review)', () => {
  it('falls back to the top-level split and drops nothing', () => {
    const md = '- one\n  <steps>\n  <step label="A">\n\n  Do A.\n\n  </step>\n\npara\n\n</steps>';
    const blocks = markdownToMdastBlocks(md);
    // As on master: the container splits out as a top-level <Steps>.
    expect(findAll(blocks, 'Steps')).toHaveLength(1);
    const before = JSON.stringify(blocks);
    expect(before).not.toContain('setu-c');
    expect(before).toContain('Do A.');
    expect(before).toContain('para');
  });
});
