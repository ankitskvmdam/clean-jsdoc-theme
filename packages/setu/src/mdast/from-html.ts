import type {
  BlockContent,
  Blockquote,
  Code,
  DefinitionContent,
  PhrasingContent,
  Root,
  RootContent,
} from 'mdast';
import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import { toMdast, type Options } from 'hast-util-to-mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { toHast } from 'mdast-util-to-hast';
import { gfm } from 'micromark-extension-gfm';
import {
  htmlCommentRanges,
  htmlCommentRangesInHtml,
  maskHtmlComments,
  rangeContaining,
  replaceHtmlComments,
  type TextRange,
} from '@clean-jsdoc-theme/utils';
import { callout, playground, step, steps, tab, tabs } from './builders';
import { codeLanguageHandlers } from './code-language';
import { escapeLiteralTags } from './literal-tags';
import { passthroughHandlers } from './passthrough-html';
import {
  KNOWN_PROVIDERS,
  parsePlaygroundSpec,
  resolvePlaygroundOpts,
  type PlaygroundOpts,
  type PlaygroundSpec,
} from '../playground';

/**
 * GitHub-style alert keyword → rang callout variant. A prose blockquote whose
 * first line is one of these markers (`> [!TIP]`, `> [!WARNING]`, …) becomes a
 * typed callout instead of a plain quote. The keywords fold onto rang's four
 * variants (`info` | `tip` | `warning` | `error`): `NOTE`/`IMPORTANT` read as
 * info, `TIP`/`SUCCESS` as the green tip, and `CAUTION` as warning.
 */
const CALLOUT_ALERTS: Record<string, 'info' | 'tip' | 'warning' | 'error'> = {
  info: 'info',
  note: 'info',
  important: 'info',
  tip: 'tip',
  success: 'tip',
  warning: 'warning',
  caution: 'warning',
  error: 'error',
  danger: 'error',
};

/** Leading `[!type]` marker at the start of a blockquote's first text node. */
const ALERT_MARKER = /^\s*\[!(\w+)\]\s*/;

/**
 * Promote a blockquote that opens with a GitHub-style alert marker
 * (`> [!INFO]`, `> [!WARNING]`, …) to a rang callout, stripping the marker from
 * the body. An absent or unknown marker leaves the blockquote untouched (a plain
 * quote). The callout is the same capitalized `<Callout type="…">` MDX JSX node
 * setu emits for `@deprecated`, so it round-trips through serialization to dwar.
 */
function blockquoteToCallout(node: Blockquote): RootContent {
  const para = node.children[0];
  if (!para || para.type !== 'paragraph') return node;
  const lead = para.children[0];
  if (!lead || lead.type !== 'text') return node;
  const match = ALERT_MARKER.exec(lead.value);
  if (!match) return node;
  const variant = CALLOUT_ALERTS[match[1].toLowerCase()];
  if (!variant) return node;

  // Strip the marker from the body. If that empties the lead text node, drop it
  // (plus a soft break the conversion may have left right after the marker), and
  // drop the now-empty first paragraph entirely.
  lead.value = lead.value.slice(match[0].length);
  if (lead.value.length === 0) {
    para.children.shift();
    if (para.children[0]?.type === 'break') para.children.shift();
  }
  if (para.children.length === 0) node.children.shift();

  return callout(variant, node.children);
}

/** A node that may own a `children` array we can recurse into. */
type MaybeParent = RootContent & { children?: RootContent[] };

/**
 * Promote GitHub-style alert blockquotes (`> [!NOTE]`, …) to typed callouts at
 * ANY depth — top level, inside list items, inside other blockquotes — mirroring
 * GitHub, which renders alerts nested in lists. Each node is promoted first
 * (outer blockquote → callout), then we descend into the result's children so a
 * nested alert inside it is promoted too. A blockquote with no recognized marker
 * is left as a blockquote but still descended into.
 */
function promoteCallouts(nodes: RootContent[]): RootContent[] {
  return nodes.map((node) => {
    const promoted = node.type === 'blockquote' ? blockquoteToCallout(node) : node;
    const parent = promoted as MaybeParent;
    if (Array.isArray(parent.children)) parent.children = promoteCallouts(parent.children);
    return promoted;
  });
}

// ── `<steps>` / `<tabs>` authoring containers ───────────────────────────────

/**
 * A `<steps>`/`<tabs>` container item: its optional `label` and the inner
 * markdown/HTML `raw` (full content, re-parsed recursively).
 */
interface ContainerItem {
  label?: string;
  /** `<tab value="…">` sync key (see rang's `Tabs`); ignored for `<step>`. */
  value?: string;
  raw: string;
}

/**
 * One slice of a raw prose string: either a `plain` run (no container) handed
 * to the normal converter, or a `steps`/`tabs` container whose items expand into
 * the capitalized `<Steps>`/`<Tabs>` JSX nodes.
 */
type Segment =
  | { kind: 'plain'; raw: string }
  | { kind: 'steps' | 'tabs'; items: ContainerItem[]; group?: string }
  | { kind: 'playground'; spec: PlaygroundSpec; raw: string };

/** Matches a top-level `<steps …>` / `<tabs …>` / `<playground …>` opening tag. */
const CONTAINER_OPEN = /<(steps|tabs|playground)(\s[^>]*)?>/i;

/** Which syntax a raw prose string is in — decides how comments are found. */
type ProseFormat = 'markdown' | 'html';

/**
 * A copy of `raw` with its comments blanked out (same length, same line
 * breaks) for the container splitter to scan. It runs on RAW text before the
 * HTML round-trip, so scanning `raw` itself would lift a `<steps>`, a `</step>`
 * or a `<playground>` out of a commented-out region and publish what the author
 * hid. (A ```` ```js playground ```` fence is found in the parsed tree instead,
 * where {@link markPlaygroundFences} skips commented-out text.) Offsets found
 * in the mask are sliced from `raw`, so the comments travel on inside the item
 * text, where the HTML normalization drops them ({@link dropComments}).
 * Markdown needs the shared code-aware scanner dwar also uses; in HTML (JSDoc
 * descriptions) code is already entity-escaped, so the scanner has only tags to
 * skip — a `<!--` in an attribute value is not a comment.
 */
function maskComments(raw: string, format: ProseFormat): string {
  return maskHtmlComments(
    raw,
    format === 'markdown' ? htmlCommentRanges(raw) : htmlCommentRangesInHtml(raw)
  );
}

/** Read a quoted attribute (`name="…"` / `name='…'`) off an opening tag. */
function readAttr(openTag: string, name: string): string | undefined {
  const m = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(openTag);
  return m ? (m[2] ?? m[3]) : undefined;
}

/**
 * The close tag matching an open tag of `name` whose open tag ends at
 * `openEnd`, as a `[start, end)` range in `scan` — depth-counted so a nested
 * same-name container closes the inner one first. `null` when none matches.
 */
function findMatchingClose(scan: string, name: string, openEnd: number): TextRange | null {
  const tag = new RegExp(`<(/?)${name}(\\s[^>]*)?>`, 'gi');
  tag.lastIndex = openEnd;
  let depth = 1;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(scan)) !== null) {
    if (match[1] === '/') {
      if (--depth === 0) return { start: match.index, end: tag.lastIndex };
    } else {
      depth += 1;
    }
  }
  return null;
}

/**
 * Parse a container's INNER string into items by scanning `masked` (the same
 * string with comments blanked) for `<step …>…</step>` / `<tab …>…</tab>`,
 * depth-counted so a nested same-name container inside an item doesn't end it
 * early. The open tag and the item body are sliced from `inner` by the offsets
 * found; text between items is ignored.
 */
function parseItems(inner: string, masked: string, itemName: string): ContainerItem[] {
  const items: ContainerItem[] = [];
  const open = new RegExp(`<${itemName}(\\s[^>]*)?>`, 'gi');
  let match: RegExpExecArray | null;
  while ((match = open.exec(masked)) !== null) {
    const bodyStart = match.index + match[0].length;
    const close = findMatchingClose(masked, itemName, bodyStart);
    if (!close) break; // unterminated item — stop scanning
    const openTag = inner.slice(match.index, bodyStart);
    const label = readAttr(openTag, 'label');
    const value = readAttr(openTag, 'value');
    items.push({
      label: label || undefined,
      value: value || undefined,
      raw: inner.slice(bodyStart, close.start).trim(),
    });
    open.lastIndex = close.end;
  }
  return items;
}

/**
 * Scan `raw` left to right for top-level `<steps>`/`<tabs>` containers, splitting
 * it into `plain` runs and container segments. A `raw` with no container returns
 * a single `plain` segment, so behavior is byte-identical to before when no
 * containers are present. A container that yields zero items falls back to a
 * `plain` segment carrying its whole match, so nothing is silently dropped.
 *
 * This must run on the RAW string BEFORE the HTML round-trip: `fromHtml`/
 * `toMdast` (and the markdown→html lowering) strip these custom lowercase tags,
 * so by the time conversion runs they would be gone.
 *
 * Scans a comment-blanked copy of `raw` (see {@link maskComments}) so a
 * container, item or close tag inside a comment is never seen, and slices
 * every segment from `raw` by offset.
 *
 * A container inside a list item or blockquote is not split out (#416): it
 * stays in its plain run with its tags renamed, and the returned `nested`
 * holds what {@link nestedHandlers} needs to lower it in place.
 */
function splitContainers(
  raw: string,
  format: ProseFormat
): { segments: Segment[]; nested?: NestedContainers } {
  const segments: Segment[] = [];
  let masked = maskComments(raw, format);
  const opener = new RegExp(CONTAINER_OPEN.source, 'gi');
  let pos = 0;
  // Plain text not yet pushed: source runs plus nested containers with their
  // tags renamed (see {@link renameNested}).
  let plain = '';
  let ranges: TextRange[] = [];
  let nested: NestedContainers | undefined;
  if (CONTAINER_OPEN.test(masked)) {
    // Code blocks inside a list item or blockquote are blanked too, so a
    // container shown there as an example is never found or renamed.
    const nesting = nestingRanges(raw, format);
    ranges = nesting.ranges;
    masked = blankRanges(masked, nesting.code);
  }
  for (;;) {
    opener.lastIndex = pos;
    const open = opener.exec(masked);
    const openEnd = open ? open.index + open[0].length : -1;
    const close = open && findMatchingClose(masked, open[1].toLowerCase(), openEnd);
    if (!open || !close) {
      // No further container, or one with no matching close — the remainder
      // is plain so nothing is dropped.
      plain += raw.slice(pos);
      if (plain.length > 0) segments.push({ kind: 'plain', raw: plain });
      break;
    }
    const range = rangeContaining(ranges, open.index);
    if (range && close.end <= range.end && !atLineStart(raw, open.index, format)) {
      // Inside a list item or blockquote: keep it in place (#416). Cutting the
      // source here would end the list or quote early. A Markdown tag at
      // column 0 is only a lazy continuation line, and a container whose close
      // lies past the list or quote spans it, so those split as before.
      nested ??= newNestedContainers(raw);
      plain +=
        raw.slice(pos, open.index) + renameNested(raw, masked, open.index, close.end, nested);
      pos = close.end;
      continue;
    }
    const name = open[1].toLowerCase() as 'steps' | 'tabs' | 'playground';
    plain += raw.slice(pos, open.index);
    if (plain.length > 0) segments.push({ kind: 'plain', raw: plain });
    plain = '';

    const openTag = raw.slice(open.index, openEnd);
    const inner = raw.slice(openEnd, close.start);
    if (name === 'playground') {
      // The opening tag's attributes ARE the playground config (same token
      // grammar as the `@playground` tag / fence); the inner content holds the
      // single fenced code block, lowered when the segment expands.
      const spec = parsePlaygroundSpec(openTag.slice(1 + open[1].length, -1).trim());
      segments.push({ kind: 'playground', spec, raw: inner });
    } else {
      const itemName = name === 'steps' ? 'step' : 'tab';
      const items = parseItems(inner, masked.slice(openEnd, close.start), itemName);
      if (items.length > 0) {
        // `group` (tabs only) opts the block into cross-block sync; read off the
        // container's own opening tag.
        const group = name === 'tabs' ? readAttr(openTag, 'group') || undefined : undefined;
        segments.push({ kind: name, items, group });
      } else {
        // Degenerate container (no items) — keep its source as plain text.
        segments.push({ kind: 'plain', raw: raw.slice(open.index, close.end) });
      }
    }
    pos = close.end;
  }
  return { segments, nested };
}

// ── Containers nested in a list item or blockquote (#416) ───────────────────

/**
 * The `<steps>`/`<tabs>`/`<playground>` containers {@link splitContainers} kept
 * in place because they sit inside a list item or blockquote. Their tags (and
 * their `<step>`/`<tab>` items') are renamed to `setu-c<suffix>-<name>` so they
 * survive the HTML round-trip as elements {@link nestedHandlers} can find; an
 * open tag carries `data-i`, the index of its original text in `openTags` (the
 * attributes are the config). For Markdown, a run of text that a raw HTML
 * block swallowed (a container written without blank lines) is stored in
 * `markdown` and stands as a `setu-c<suffix>-md` element (see
 * {@link extractNestedMarkdown}). `suffix` is grown until the source does not
 * contain the prefix, so raw HTML in the page can't pose as a container.
 */
interface NestedContainers {
  prefix: string;
  openTags: string[];
  markdown: string[];
}

function newNestedContainers(raw: string): NestedContainers {
  const lower = raw.toLowerCase();
  let suffix = '';
  for (let n = 1; lower.includes(`setu-c${suffix}-`); n++) suffix = String(n);
  return { prefix: `setu-c${suffix}-`, openTags: [], markdown: [] };
}

/** Root-level block types whose content is nested (#416). */
const NESTING_BLOCKS = new Set(['list', 'blockquote', 'footnoteDefinition']);
/** HTML elements whose content is nested (#416). */
const NESTING_ELEMENTS = new Set(['li', 'blockquote']);

/**
 * The sorted, disjoint source ranges of `raw` that lie inside a list item or a
 * blockquote: a container opened there is kept in place rather than split out.
 * Markdown: the root-level lists, blockquotes (alerts included) and footnote
 * definitions. HTML: the outermost `<li>`/`<blockquote>` elements.
 */
function nestingRanges(
  raw: string,
  format: ProseFormat
): { ranges: TextRange[]; code: TextRange[] } {
  const ranges: TextRange[] = [];
  const code: TextRange[] = [];
  type Pos = { start: { offset?: number }; end: { offset?: number } } | undefined;
  const push = (pos: Pos, into: TextRange[] = ranges) => {
    if (pos?.start.offset !== undefined && pos.end.offset !== undefined) {
      into.push({ start: pos.start.offset, end: pos.end.offset });
    }
  };
  if (format === 'markdown') {
    // Fenced and indented code at any depth inside a nesting block.
    const visitCode = (nodes: readonly RootContent[]): void => {
      for (const node of nodes) {
        if (node.type === 'code') push(node.position, code);
        else if ('children' in node) visitCode(node.children as RootContent[]);
      }
    };
    for (const node of parseMarkdown(raw).children) {
      if (!NESTING_BLOCKS.has(node.type)) continue;
      push(node.position);
      visitCode([node]);
    }
    return { ranges, code };
  }
  type HastNode = {
    type: string;
    tagName?: string;
    children?: HastNode[];
    position?: { start: { offset?: number }; end: { offset?: number } };
  };
  const visit = (nodes: readonly HastNode[]): void => {
    for (const node of nodes) {
      if (node.type === 'element' && NESTING_ELEMENTS.has(node.tagName ?? '')) push(node.position);
      else if (node.children) visit(node.children);
    }
  };
  // HTML code is entity-escaped, so it holds no tags to skip.
  visit((fromHtml(raw, { fragment: true }) as HastNode).children ?? []);
  return { ranges, code };
}

/** `text` with each range blanked (same length, line breaks kept). */
function blankRanges(text: string, ranges: readonly TextRange[]): string {
  let out = '';
  let pos = 0;
  for (const r of ranges) {
    out += text.slice(pos, r.start) + text.slice(r.start, r.end).replace(/[^\n]/g, ' ');
    pos = r.end;
  }
  return out + text.slice(pos);
}

/** Whether a Markdown tag at `pos` starts its line (column 0). */
function atLineStart(raw: string, pos: number, format: ProseFormat): boolean {
  return format === 'markdown' && (pos === 0 || raw[pos - 1] === '\n');
}

/** Any container or item tag, open or close. */
const NESTED_TAG = /<(\/?)(steps|step|tabs|tab|playground)(\s[^>]*)?>/gi;

/**
 * `raw[start, end)` — a nested container — with every container and item tag
 * in it renamed for {@link nestedHandlers}. Tags are found in `masked` (so a
 * commented-out one is left alone); each open tag's text is kept in `nested`.
 */
function renameNested(
  raw: string,
  masked: string,
  start: number,
  end: number,
  nested: NestedContainers
): string {
  let out = '';
  let pos = start;
  const tag = new RegExp(NESTED_TAG.source, 'gi');
  tag.lastIndex = start;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(masked)) !== null && match.index < end) {
    const name = `${nested.prefix}${match[2].toLowerCase()}`;
    out += raw.slice(pos, match.index);
    if (match[1] === '/') {
      out += `</${name}>`;
    } else {
      out += `<${name} data-i="${nested.openTags.length}">`;
      nested.openTags.push(raw.slice(match.index, tag.lastIndex));
    }
    pos = tag.lastIndex;
  }
  return out + raw.slice(pos, end);
}

/**
 * In a parsed Markdown tree, find the raw HTML nodes that hold a renamed
 * container tag and replace each run of text inside a container (after an open
 * tag or before a close tag) with a `setu-c…-md` placeholder, its source kept in
 * `nested.markdown`. A container written without blank lines is one raw HTML
 * block to CommonMark, so its Markdown (a fence, `**bold**`) would otherwise
 * stay text; at top level the splitter re-parses the same text as Markdown.
 * The HTML block's value has the list indentation and `>` markers already
 * stripped, so the text re-parses as written.
 */
function extractNestedMarkdown(tree: Root, nested: NestedContainers): void {
  const tag = new RegExp(`</?${nested.prefix}[a-z]+(?:\\s[^>]*)?>`, 'g');
  const visit = (nodes: readonly RootContent[]): void => {
    for (const node of nodes) {
      if (node.type === 'html' && node.value.includes(nested.prefix)) {
        const tags = [...node.value.matchAll(tag)];
        let out = '';
        let pos = 0;
        tags.forEach((m, i) => {
          out += placeholder(node.value.slice(pos, m.index), tags[i - 1], m);
          out += m[0];
          pos = m.index + m[0].length;
        });
        node.value = out + placeholder(node.value.slice(pos), tags[tags.length - 1], undefined);
      } else if ('children' in node) {
        visit(node.children as RootContent[]);
      }
    }
  };
  const placeholder = (
    text: string,
    before: RegExpMatchArray | undefined,
    after: RegExpMatchArray | undefined
  ): string => {
    const inside = (before && !before[0].startsWith('</')) || (after && after[0].startsWith('</'));
    if (!inside || text.trim() === '') return text;
    const name = `${nested.prefix}md`;
    nested.markdown.push(text);
    return `<${name} data-i="${nested.markdown.length - 1}"></${name}>`;
  };
  visit(tree.children);
}

/**
 * `toMdast` handlers for the containers {@link renameNested} renamed: they
 * build the same `<Steps>`/`<Tabs>`/`<Playground>` nodes as a top-level
 * container, in place. A container with no items, or a playground with no code,
 * gives up its content, as an unknown element does.
 */
function nestedHandlers(nested: NestedContainers): Record<string, Handle> {
  const { prefix } = nested;
  const openTag = (node: Element): string => {
    const index = node.properties?.dataI;
    return (typeof index === 'string' && nested.openTags[Number(index)]) || '';
  };
  const items = (node: Element, name: string): Element[] =>
    node.children.filter(
      (child): child is Element => child.type === 'element' && child.tagName === prefix + name
    );
  const blocks = (state: Parameters<Handle>[0], node: Element) =>
    wrapInlineRuns(liftFromParagraphs(state.toFlow(state.all(node)) as RootContent[])) as (
      | BlockContent
      | DefinitionContent
    )[];
  const handlers: Record<string, Handle> = {
    [`${prefix}md`]: (_state, node) => {
      const index = node.properties?.dataI;
      const md = typeof index === 'string' ? nested.markdown[Number(index)] : undefined;
      return md === undefined ? undefined : (markdownBlocksPlain(md, nested) as never);
    },
    [`${prefix}steps`]: (state, node) => {
      const found = items(node, 'step');
      if (found.length === 0) return state.all(node);
      return steps(
        found.map((it) => step(readAttr(openTag(it), 'label') || undefined, blocks(state, it)))
      ) as never;
    },
    [`${prefix}tabs`]: (state, node) => {
      const found = items(node, 'tab');
      if (found.length === 0) return state.all(node);
      const tag = (it: Element) => openTag(it);
      return tabs(
        found.map((it) =>
          tab(
            readAttr(tag(it), 'label') || undefined,
            blocks(state, it),
            readAttr(tag(it), 'value') || undefined
          )
        ),
        readAttr(openTag(node), 'group') || undefined
      ) as never;
    },
    [`${prefix}playground`]: (state, node) => {
      const inner = blocks(state, node) as RootContent[];
      const tag = openTag(node);
      const spec = parsePlaygroundSpec(tag.slice('<playground'.length, -1).trim());
      const opts = resolvePlaygroundOpts(spec, KNOWN_PROVIDERS);
      const idx = inner.findIndex((n) => n.type === 'code');
      if (opts && idx !== -1) inner[idx] = playground(opts, inner[idx] as Code);
      return inner as never;
    },
  };
  return handlers;
}

/** The flow JSX a nested container lowers to. */
const CONTAINER_JSX = new Set(['Steps', 'Tabs', 'Playground']);

/**
 * Split a paragraph around a `<Steps>`/`<Tabs>`/`<Playground>` that landed in
 * it — a container right after an item's text, with no blank line between, is
 * inline HTML to CommonMark — so the flow element stands in flow content, as a
 * top-level container does. Applied at any depth.
 */
function liftFromParagraphs(nodes: RootContent[]): RootContent[] {
  const out: RootContent[] = [];
  for (const node of nodes) {
    const parent = node as MaybeParent;
    if (Array.isArray(parent.children)) parent.children = liftFromParagraphs(parent.children);
    if (node.type !== 'paragraph' || !node.children.some(isContainerJsx)) {
      out.push(node);
      continue;
    }
    let run: PhrasingContent[] = [];
    const flush = (): void => {
      const kept = trimRun(run);
      if (kept.length > 0) out.push({ type: 'paragraph', children: kept });
      run = [];
    };
    for (const child of node.children as RootContent[]) {
      if (isContainerJsx(child)) {
        flush();
        out.push(child);
      } else {
        run.push(child as PhrasingContent);
      }
    }
    flush();
  }
  return out;
}

function isContainerJsx(node: unknown): boolean {
  const n = node as { type?: string; name?: string };
  return n.type === 'mdxJsxFlowElement' && CONTAINER_JSX.has(n.name ?? '');
}

/** `run` without the whitespace at its two ends (and with no blank text left). */
function trimRun(run: PhrasingContent[]): PhrasingContent[] {
  const first = run[0];
  if (first?.type === 'text') first.value = first.value.replace(/^\s+/, '');
  const last = run[run.length - 1];
  if (last?.type === 'text') last.value = last.value.replace(/\s+$/, '');
  return run.filter((n) => n.type !== 'text' || n.value !== '');
}

/**
 * Run {@link splitContainers} over `raw` and lower each segment: `plain` runs
 * through `plainFn` (the format's plain converter); `steps`/`tabs` containers
 * become the capitalized `<Steps>`/`<Tabs>` JSX nodes whose items re-parse their
 * inner content through `recurseFn` (the public converter, so nested callouts /
 * markdown / containers all resolve). `MdxJsxFlowElement` is assignable to
 * `RootContent` here (the mdast types are augmented), so no casts are needed.
 */
function expandContainers(
  raw: string,
  format: ProseFormat,
  plainFn: (s: string, nested?: NestedContainers) => RootContent[],
  recurseFn: (s: string) => RootContent[]
): RootContent[] {
  const out: RootContent[] = [];
  // Prose conversion yields `RootContent[]`; the step/tab builders model their
  // children as block content. The conversion only ever produces block-level
  // nodes at the top level here (it lowers through `toMdast`), so narrowing to
  // the builders' `(BlockContent | DefinitionContent)[]` is sound.
  const asBlocks = (nodes: RootContent[]): (BlockContent | DefinitionContent)[] =>
    nodes as (BlockContent | DefinitionContent)[];
  const { segments, nested } = splitContainers(raw, format);
  for (const seg of segments) {
    if (seg.kind === 'plain') {
      out.push(...plainFn(seg.raw, nested));
    } else if (seg.kind === 'playground') {
      // Re-parse the inner content (so a fenced code block lowers to a `code`
      // node) and wrap the FIRST code node in a `<Playground>`. Prose bare configs
      // fall back to ALL providers (KNOWN_PROVIDERS). When the config warrants no
      // wrapper or there's no code, the inner content passes through unchanged so
      // nothing is dropped.
      const inner = recurseFn(seg.raw);
      const opts = resolvePlaygroundOpts(seg.spec, KNOWN_PROVIDERS);
      const idx = inner.findIndex((n) => n.type === 'code');
      if (opts && idx !== -1) {
        // A <playground> is meant to hold ONE fenced code block; if an author
        // nests more, only the first is wrapped (the rest pass through as plain
        // code), warned-and-continue like the rest of the parser.
        const codeCount = inner.reduce((n, node) => n + (node.type === 'code' ? 1 : 0), 0);
        if (codeCount > 1) {
          console.warn(
            `[setu:playground] <playground> wraps only the first code block; ${codeCount - 1} additional fence(s) left unwrapped`
          );
        }
        inner[idx] = playground(opts, inner[idx] as Code);
      }
      out.push(...inner);
    } else if (seg.kind === 'steps') {
      out.push(steps(seg.items.map((it) => step(it.label, asBlocks(recurseFn(it.raw))))));
    } else {
      out.push(
        tabs(
          seg.items.map((it) => tab(it.label, asBlocks(recurseFn(it.raw)), it.value)),
          seg.group
        )
      );
    }
  }
  return out;
}

/**
 * Turn every `<!--` that has no `-->` after it into the text `&lt;!--`. Per the
 * HTML spec an unclosed comment runs to the end of the input, so a single stray
 * opener — a half-deleted badge comment in a README, a typo in a doc comment —
 * would silently hide everything after it on the page. Escaped, it parses as
 * the literal text the author typed and the rest of the content survives. Only
 * a `<!--` in text is one: code reaches here already entity-escaped
 * (`<pre><code>&lt;!--`), and the scanner skips tags, so an attribute value
 * holding `<!--` is left as written. `<!-->` / `<!--->` are complete (empty)
 * comments, so they are left alone. Terminated comments become hast comment
 * nodes, which {@link dropComments} removes.
 */
export function neutralizeUnterminatedComments(html: string): string {
  // Which openers are unterminated is the shared HTML-format definition,
  // `htmlCommentRangesInHtml`.
  return replaceHtmlComments(html, htmlCommentRangesInHtml(html), (c, text) =>
    c.closed ? text : '&lt;!--'
  );
}

/**
 * Remove every comment node from a hast tree, in place. Comments render to
 * nothing, and MDX has no syntax for them: left in, `toMdast` would emit each
 * one verbatim as a raw `html` node, which dwar's MDX pre-pass then has to
 * find again in serialized text — where an inline comment that spanned a blank
 * line (legal in HTML, e.g. `<p>a <!-- x\n\ny --> b</p>`) no longer reads as a
 * comment at all. Every prose path (README, tutorials, guides, JSDoc and
 * TypeDoc descriptions, captions with HTML) lowers through here, so dropping
 * them at the source leaves the page body — and its `.md` companion — clean;
 * dwar's pass stays as the safety net for bodies that didn't come from setu.
 */
function dropComments(node: { children?: unknown[] }): void {
  if (!node.children) return;
  node.children = node.children.filter((child) => (child as { type?: string }).type !== 'comment');
  for (const child of node.children) dropComments(child as { children?: unknown[] });
}

/** A `hast-util-to-mdast` element handler. */
type Handle = NonNullable<NonNullable<Options['handlers']>[string]>;
/** A hast element (typed through the handler, as setu has no direct `hast` dependency). */
type Element = Parameters<Handle>[1];

/** The `toMdast` handlers {@link htmlBlocksPlain} lowers with. */
const HANDLERS = { ...passthroughHandlers, ...codeLanguageHandlers };

/**
 * Convert an HTML fragment (as emitted by JSDoc into `description`, `classdesc`,
 * param descriptions, etc.) into block-level mdast nodes. Empty/blank input
 * returns `[]`.
 *
 * Path: HTML → hast (`hast-util-from-html`) → mdast (`hast-util-to-mdast`). This
 * is the canonical, structure-preserving conversion: it keeps GFM tables, lists,
 * code, links, emphasis, and arbitrary inline/block HTML, where the previous
 * HTML→Markdown→mdast round-trip silently dropped tables and other constructs.
 *
 * Why HTML in the first place: JSDoc's `plugins/markdown` renders Markdown in
 * doclet descriptions to HTML before the theme ever sees them, so a Markdown
 * table in a `@description` arrives here as a `<table>` — which this conversion
 * turns back into an mdast table node.
 *
 * `<steps>`/`<tabs>` container extraction (see {@link expandContainers}) happens
 * in the PUBLIC {@link htmlToMdastBlocks} wrapper; this is the plain conversion
 * for a segment with no containers.
 */
function htmlBlocksPlain(html: string, handlers: Record<string, Handle> = HANDLERS): RootContent[] {
  // `Promise<User>` / a generic `<T>` reach here as raw tags; left to the HTML
  // parser they'd be unwrapped (or worse) and vanish from the page. Escape the
  // ones that aren't real markup first, while their casing is still visible —
  // after unterminated comment openers are neutralized, so the tag scan (which
  // treats `<!--` as running to the end, as HTML does) sees the same comments.
  const hast = fromHtml(escapeLiteralTags(neutralizeUnterminatedComments(html)), {
    fragment: true,
  });
  dropComments(hast);
  // Inline HTML with no Markdown form (`<sub>`, `<sup>`, …) stays markup (#360).
  // A fenced block from JSDoc's markdown plugin keeps its language (#359).
  const mdast = toMdast(hast, { handlers }) as Root;
  // Promote GitHub-style alert blockquotes (`> [!INFO]`) to typed callouts,
  // recursively so an alert nested in a list item is promoted too. Done here,
  // after the HTML normalization, so it applies uniformly to every prose source
  // (README, tutorials, docs) and to JSDoc doclet descriptions — including
  // content nested inside steps/tabs, since the container recursion routes item
  // content back through the public functions whose plain segments reach this
  // transform.
  return promoteCallouts(wrapInlineRuns(liftFromParagraphs(mdast.children)));
}

/**
 * Wrap each run of root-level inline nodes in a paragraph. A fragment that is
 * only inline content (a `<step>` item without `<p>`, Markdown text after a
 * dropped comment) lowers to bare text/emphasis nodes at the root, and the MDX
 * serializer escapes `<` only inside a paragraph — so a literal `Promise<User>`
 * there reached MDX as a tag and failed the page. Inline callers are unaffected:
 * {@link blocksToInline} unwraps paragraphs. A whitespace-only run is left as is.
 */
function wrapInlineRuns(nodes: RootContent[]): RootContent[] {
  const out: RootContent[] = [];
  let run: PhrasingContent[] = [];
  const flush = (): void => {
    if (run.length === 0) return;
    const blank = run.every((n) => n.type === 'text' && n.value.trim() === '');
    out.push(...(blank ? run : [{ type: 'paragraph', children: run } as RootContent]));
    run = [];
  };
  for (const node of nodes) {
    if (PHRASING_TYPES.has(node.type)) {
      run.push(node as PhrasingContent);
    } else {
      flush();
      out.push(node);
    }
  }
  flush();
  return out;
}

/**
 * Convert an HTML fragment (as emitted by JSDoc into `description`, `classdesc`,
 * param descriptions, etc.) into block-level mdast nodes. Empty/blank input
 * returns `[]`.
 *
 * First splits out any lowercase `<steps>`/`<tabs>` authoring containers at the
 * RAW string level (see {@link splitContainers}), because the HTML round-trip
 * inside {@link htmlBlocksPlain} would strip those custom tags. Plain segments
 * go through {@link htmlBlocksPlain}; container segments become the capitalized
 * `<Steps>`/`<Tabs>` JSX nodes, their inner content re-parsed recursively (so
 * nested markdown, callouts, and even nested containers survive).
 */
export function htmlToMdastBlocks(html: string | null | undefined): RootContent[] {
  if (!html) return [];
  const trimmed = html.trim();
  if (trimmed.length === 0) return [];
  return expandContainers(
    trimmed,
    'html',
    (html, nested) =>
      htmlBlocksPlain(html, nested ? { ...HANDLERS, ...nestedHandlers(nested) } : HANDLERS),
    htmlToMdastBlocks
  );
}

/**
 * Convert a raw Markdown document into block-level mdast nodes, routing through
 * the same HTML normalization {@link htmlToMdastBlocks} uses.
 *
 * Path: Markdown → mdast (GFM) → hast → HTML string → {@link htmlToMdastBlocks}.
 * The HTML round-trip is deliberate: Markdown tutorials are full of constructs
 * that are valid GitHub-Flavored Markdown but NOT valid MDX — angle-bracket
 * autolinks (`<https://…>`), void/unclosed raw HTML (`<img …>`), and inline HTML
 * MDX would otherwise parse as JSX and reject. Re-parsing the rendered HTML with
 * a lenient HTML parser (`fromHtml`) and lowering it through `hast-util-to-mdast`
 * yields only structured mdast nodes (links, images, tables, …) — no raw HTML;
 * inline HTML with no Markdown form (`<sub>`, `<abbr>`) becomes lowercase MDX
 * JSX with allow-listed attributes (see `./passthrough-html`) —
 * which {@link import('../mdx').toMdx} can serialize into MDX-safe Markdown. This
 * mirrors the README path exactly, so tutorials and the README render identically.
 *
 * GFM (tables, strikethrough, task lists, autolink literals, footnotes) is parsed
 * via `micromark-extension-gfm`; without it those constructs would survive only
 * as plain text once round-tripped.
 *
 * `<steps>`/`<tabs>` container extraction (see {@link expandContainers}) happens
 * in the PUBLIC {@link markdownToMdastBlocks} wrapper; this is the plain
 * conversion for a segment with no containers. It calls {@link htmlBlocksPlain}
 * (not the public {@link htmlToMdastBlocks}) so a plain segment isn't re-scanned
 * for containers.
 */
function convertMarkdownSegment(md: string): RootContent[] {
  return lowerMarkdownTree(parseMarkdown(md));
}

/** Parse Markdown (with GFM) into an mdast tree. */
function parseMarkdown(md: string): Root {
  return fromMarkdown(md, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  }) as Root;
}

/**
 * Lower a parsed Markdown tree through the HTML round-trip (see
 * {@link convertMarkdownSegment}), with `handlers` for the HTML → mdast step.
 */
function lowerMarkdownTree(tree: Root, handlers: Record<string, Handle> = HANDLERS): RootContent[] {
  // `allowDangerousHtml` keeps embedded raw HTML in the tree so the HTML parser
  // downstream can normalize it (e.g. self-close `<img>`), rather than dropping it.
  const hast = toHast(tree, { allowDangerousHtml: true });
  const html = toHtml(hast, { allowDangerousHtml: true });
  return htmlBlocksPlain(html, handlers);
}

/**
 * Find the ```` ```js playground … ```` fences in a parsed Markdown tree, at any
 * depth (list items, blockquotes, `<details>`), and mark each one's code node so
 * {@link playgroundPre} can recognise it after the HTML round-trip. That
 * round-trip drops a fence's `meta` (only the language survives as a
 * `language-*` class), so the mark is an attribute on the `<code>` element
 * holding the index of the fence's spec in `specs`. Marking the tree, rather
 * than cutting the source at each fence, keeps the fence where it was written
 * (#362).
 *
 * `playground` may be the FIRST info token (no language — ```` ```playground
 * … ````) or the SECOND (```` ```js playground … ````). Skipped: an unterminated
 * fence (it stays plain code) and a fence inside an HTML comment. A fence merely
 * displayed inside an outer fence is text, not a code node, so it is never seen.
 * The attribute is renamed until the source does not contain it, so raw HTML in
 * the page can't pose as a marked fence.
 */
function markPlaygroundFences(tree: Root, md: string): { specs: string[]; prop: string } {
  const specs: string[] = [];
  const lower = md.toLowerCase();
  let suffix = '';
  for (let n = 1; lower.includes(`data-setu-playground${suffix}`); n++) suffix = String(n);
  const prop = `dataSetuPlayground${suffix}`;
  let comments: TextRange[] | undefined;

  // A closed fence spans its opening line, the code lines and its closing line.
  // An unclosed one ends with its last code line (or its opening line), one
  // line short — so this follows CommonMark's closing rules exactly, where a
  // look at the last line alone would take an over-indented ```` ``` ```` (code
  // text) or one in a deeper blockquote for the closer.
  const terminated = (node: Code): boolean => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return false;
    const spanned = md.slice(start, end).split('\n').length;
    return spanned === (node.value === '' ? 2 : node.value.split('\n').length + 2);
  };
  const commented = (node: Code): boolean => {
    const start = node.position?.start.offset;
    if (start === undefined) return false;
    comments ??= htmlCommentRanges(md);
    return comments.some((r) => start >= r.start && start < r.end);
  };

  const visit = (nodes: readonly RootContent[]): void => {
    for (const node of nodes) {
      if (node.type === 'code') {
        let spec: string | undefined;
        if (node.lang === 'playground') spec = node.meta ?? '';
        else if (node.lang && node.meta && /^playground(?=\s|$)/.test(node.meta)) {
          spec = node.meta.slice('playground'.length);
        }
        if (spec === undefined || !terminated(node) || commented(node)) continue;
        if (node.lang === 'playground') node.lang = null;
        node.data = { ...node.data, hProperties: { [prop]: String(specs.length) } };
        specs.push(spec.trim());
      } else if ('children' in node) {
        visit(node.children as RootContent[]);
      }
    }
  };
  visit(tree.children);
  return { specs, prop };
}

/** The resolved `<Playground>` config {@link playgroundPre} leaves on a code node. */
type PlaygroundCode = Code & { data?: Code['data'] & { setuPlayground?: PlaygroundOpts } };

/**
 * The `<pre>` handler for a tree {@link markPlaygroundFences} marked: lower the
 * block as usual (keeping its language) and, for a marked one, leave its
 * resolved config on the code node for {@link wrapPlaygrounds}. A spec that
 * resolves to nothing (`off`) leaves bare code. Bare prose configs default to
 * ALL providers.
 */
function playgroundPre(specs: readonly string[], prop: string): Handle {
  return (state, node, parent) => {
    const result = HANDLERS.pre(state, node, parent);
    const inner = node.children.find(
      (child): child is Element => child.type === 'element' && child.tagName === 'code'
    );
    const index = inner?.properties?.[prop];
    const spec = typeof index === 'string' ? specs[Number(index)] : undefined;
    if (spec === undefined || !result || Array.isArray(result) || result.type !== 'code') {
      return result;
    }
    const opts = resolvePlaygroundOpts(parsePlaygroundSpec(spec), KNOWN_PROVIDERS);
    if (opts) (result as PlaygroundCode).data = { ...result.data, setuPlayground: opts };
    return result;
  };
}

/** Parents whose children are flow content, where a `<Playground>` may stand. */
const FLOW_PARENTS = new Set([
  'root',
  'blockquote',
  'listItem',
  'footnoteDefinition',
  'mdxJsxFlowElement',
]);

/**
 * Wrap each code node {@link playgroundPre} configured in a `<Playground>` —
 * when it stands in flow content (the root, a list item, a blockquote, a
 * `<details>` or callout, …). Under a phrasing-only parent (a table cell, a
 * heading, a link, emphasis — reachable through raw HTML) a flow element would
 * break the page's MDX, so the code stays a plain highlighted block there.
 */
function wrapPlaygrounds(nodes: RootContent[], flow: boolean): RootContent[] {
  return nodes.map((node) => {
    if (node.type === 'code') {
      const code = node as PlaygroundCode;
      const opts = code.data?.setuPlayground;
      if (!opts) return node;
      delete code.data!.setuPlayground;
      if (Object.keys(code.data!).length === 0) delete code.data;
      return flow ? playground(opts, code) : code;
    }
    const parent = node as MaybeParent;
    if (Array.isArray(parent.children)) {
      parent.children = wrapPlaygrounds(parent.children, FLOW_PARENTS.has(node.type));
    }
    return node;
  });
}

/**
 * Plain-Markdown converter with playground fences lowered in place: a
 * ```` ```js playground … ```` fence becomes a `<Playground>`-wrapped `code`
 * node wherever flow content may stand — top level, list item, blockquote,
 * `<details>` (see {@link markPlaygroundFences}, {@link wrapPlaygrounds}). With
 * no playground fence this is exactly {@link convertMarkdownSegment}.
 */
function markdownBlocksPlain(md: string, nested?: NestedContainers): RootContent[] {
  const tree = parseMarkdown(md);
  const { specs, prop } = markPlaygroundFences(tree, md);
  let handlers = HANDLERS;
  if (nested) {
    extractNestedMarkdown(tree, nested);
    handlers = { ...handlers, ...nestedHandlers(nested) };
  }
  if (specs.length === 0) return lowerMarkdownTree(tree, handlers);
  return wrapPlaygrounds(
    lowerMarkdownTree(tree, { ...handlers, pre: playgroundPre(specs, prop) }),
    true
  );
}

/**
 * Convert a raw Markdown document into block-level mdast nodes. Empty/blank
 * input returns `[]`.
 *
 * First splits out any lowercase `<steps>`/`<tabs>` authoring containers at the
 * RAW string level (see {@link splitContainers}), because the HTML round-trip
 * inside {@link markdownBlocksPlain} would strip those custom tags. Plain
 * segments go through {@link markdownBlocksPlain}; container segments become the
 * capitalized `<Steps>`/`<Tabs>` JSX nodes, their inner content re-parsed
 * recursively through this same function (so nested markdown, callouts, and even
 * nested containers survive). The recursion is finite: inner content without a
 * container hits the plain path.
 */
export function markdownToMdastBlocks(md: string | null | undefined): RootContent[] {
  if (!md) return [];
  const trimmed = md.trim();
  if (trimmed.length === 0) return [];
  return expandContainers(trimmed, 'markdown', markdownBlocksPlain, markdownToMdastBlocks);
}

/**
 * Like {@link htmlToMdastBlocks} but flattens to phrasing (inline) content by
 * pulling children out of the paragraph(s) the conversion produces. Use for
 * fields meant to appear inline, e.g. a param description inside a list item.
 *
 * Calls {@link htmlBlocksPlain} directly (no container splitting): an inline
 * context can't host a block-level `<Steps>`/`<Tabs>` element anyway.
 */
export function htmlToMdastInline(html: string | null | undefined): PhrasingContent[] {
  if (!html) return [];
  const trimmed = html.trim();
  if (trimmed.length === 0) return [];
  return blocksToInline(htmlBlocksPlain(trimmed));
}

/**
 * Parse a Markdown fragment into inline (phrasing) mdast content. Used for bits
 * of JSDoc text that are NOT pre-rendered to HTML by the markdown plugin — e.g.
 * an `@example` `<caption>`, which may carry Markdown (`*emphasis*`) and inline
 * HTML (`<b>`). Block structure is flattened to inline.
 *
 * Every caption is parsed with the same GFM extensions as the other Markdown
 * surfaces, so `~~strikethrough~~`, autolink literals and the like render the
 * same whether or not the caption also holds a tag. One with raw HTML then
 * takes the HTML normalization every other prose surface gets (see
 * {@link convertMarkdownSegment}) — MDX rejects much of what Markdown accepts
 * (`<?php … ?>`, `<![CDATA[…]]>`, a void `<br>`); as in descriptions, inline
 * HTML with no mdast equivalent (`<sup>`, `<sub>`) is kept as lowercase JSX.
 */
export function markdownToMdastInline(md: string | null | undefined): PhrasingContent[] {
  if (!md) return [];
  const trimmed = md.trim();
  if (trimmed.length === 0) return [];
  const blocks = fromMarkdown(trimmed, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  }).children;
  return blocksToInline(hasRawHtml(blocks) ? convertMarkdownSegment(trimmed) : blocks);
}

/** Whether any node in `nodes` (at any depth) is a raw `html` node. */
function hasRawHtml(nodes: readonly RootContent[]): boolean {
  return nodes.some(
    (n) => n.type === 'html' || ('children' in n && hasRawHtml(n.children as RootContent[]))
  );
}

/** mdast phrasing (inline) node types that can sit directly among `blocks`. */
const PHRASING_TYPES = new Set<string>([
  'text',
  'emphasis',
  'strong',
  'inlineCode',
  'delete',
  'link',
  'linkReference',
  'image',
  'imageReference',
  'break',
  'html',
  'footnoteReference',
  // Inline HTML with no Markdown form, kept as JSX (`./passthrough-html`).
  'mdxJsxTextElement',
]);

/**
 * Flatten block content to inline: unwrap paragraphs, and pass through any
 * phrasing node that the conversion left at the top level. A short HTML/text
 * fragment (e.g. a bare `@deprecated` reason like `use foo instead`) lowers to
 * a root-level `text` node rather than a paragraph — without this it would be
 * silently dropped. Genuine block nodes (tables, lists) are still skipped; a
 * `<details>` gives up its summary and body, as it did before it was kept.
 */
function blocksToInline(blocks: RootContent[]): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  for (const block of blocks) {
    if (block.type === 'paragraph') {
      out.push(...block.children);
    } else if (
      block.type === 'mdxJsxFlowElement' &&
      (block.name === 'details' || block.name === 'summary')
    ) {
      out.push(...blocksToInline(block.children as RootContent[]));
    } else if (block.type === 'mdxJsxTextElement' && block.name === 'summary') {
      out.push(...block.children);
    } else if (PHRASING_TYPES.has(block.type)) {
      out.push(block as PhrasingContent);
    }
  }
  return out;
}
