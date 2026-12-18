/**
 * Inline `{@link}` / `{@linkcode}` / `{@linkplain}` / `{@tutorial}` rewriting
 * over an mdast tree.
 *
 * JSDoc inline link tags survive into the mdast as plain `text` runs (dwar's
 * `preprocessJsdocInlineTags` and `remarkInlineTags` only show the ones MDX
 * reads as prose as code spans, so MDX doesn't choke on the `{`; like this
 * pass, they leave a tag in code as written). This pass turns each tag into a
 * real `link` node when its target resolves, and into an inert `inlineCode`
 * span when it doesn't — mirroring the
 * dwar safety net so an unresolved reference still reads as today's code span
 * rather than a broken anchor.
 *
 * Two rules keep the rewrite honest:
 * - We never descend into `code` / `inlineCode` subtrees, so a `{@link}` shown
 *   literally inside an example block stays literal.
 * - We only ever rewrite `text` children; existing `link` nodes are left alone.
 */
import type { Link, PhrasingContent, Root, RootContent, Text } from 'mdast';
import type { ResolvedLink } from '../link-registry';
import { inlineCode, link, text } from './builders';

/** A node that owns a `children` array we can walk/rewrite. */
interface HasChildren {
  children: RootContent[] | PhrasingContent[];
}

function hasChildren(node: unknown): node is HasChildren {
  return (
    typeof node === 'object' &&
    node !== null &&
    Array.isArray((node as { children?: unknown }).children)
  );
}

/**
 * Combined matcher for both tag shapes, scanned left-to-right via `lastIndex`:
 *
 * 1. Leading-label: `[label]{@link|linkcode|linkplain target}` — the label is the
 *    `[...]` text; JSDoc ignores any in-brace label in this form.
 * 2. Bare tag: `{@link|linkcode|linkplain target( |\|)label?}` — the target is the
 *    first token, the optional label follows a `|` or the first run of whitespace.
 *
 * Capture groups:
 *   1 label   2 tag   3 target   (leading-label branch)
 *   4 tag     5 target 6 label   (bare branch)
 */
const TAG_RE =
  /\[([^\]]*)\]\{@(link|linkcode|linkplain|tutorial)\s+([^}]+)\}|\{@(link|linkcode|linkplain|tutorial)\s+([^}|]+?)(?:[|\s]([^}]*))?\}/g;

type Tag = 'link' | 'linkcode' | 'linkplain' | 'tutorial';

/**
 * Resolves a `{@tutorial name}` to its guide page href + title (the same
 * resolver the `@tutorial` block tag uses), or `null` when the name is unknown.
 */
export type TutorialResolver = (name: string) => { href: string; title: string } | null;

/**
 * Whether `value` carries at least one `{@link}` / `{@linkcode}` /
 * `{@linkplain}` tag (either shape). A `{@tutorial}` counts only when
 * `withTutorial` is set (the caller holds a tutorial resolver).
 * `TAG_RE` is global/stateful, so its `lastIndex` is reset before and after
 * the probe.
 */
export function hasLinkTag(value: string, withTutorial = false): boolean {
  TAG_RE.lastIndex = 0;
  let hit = false;
  for (let m = TAG_RE.exec(value); m; m = TAG_RE.exec(value)) {
    if (withTutorial || (m[2] ?? m[4]) !== 'tutorial') {
      hit = true;
      break;
    }
  }
  TAG_RE.lastIndex = 0;
  return hit;
}

/**
 * Split one text value into a sequence of `text` / `link` / `inlineCode` nodes:
 * each tag becomes a `link` when its target resolves (monospaced child for
 * `@linkcode`, plain text otherwise) and an inert `inlineCode` span when it
 * doesn't; the runs between tags stay `text`. This is the per-string half of
 * {@link resolveLinkTags}, exported so a builder that holds a string it would
 * otherwise put in a code span (a `{@link}` parameter default) can link it the
 * same way a description is linked.
 *
 * Gaps between tags (and surrounding prose/punctuation) are preserved as `text`
 * nodes. A value with no tags returns a single-element array holding the
 * original node, so the common case allocates nothing extra.
 */
export function linkTagsToPhrasing(
  value: string,
  resolve: (target: string) => ResolvedLink | null,
  resolveTutorial?: TutorialResolver
): PhrasingContent[] {
  TAG_RE.lastIndex = 0;
  let match = TAG_RE.exec(value);
  if (!match) return [text(value)];

  const out: PhrasingContent[] = [];
  let cursor = 0;

  while (match) {
    if (match.index > cursor) {
      out.push(text(value.slice(cursor, match.index)));
    }

    let tag: Tag;
    let target: string;
    let label: string;
    if (match[2] !== undefined) {
      // Leading-label branch: [label]{@tag target}
      tag = match[2] as Tag;
      target = match[3] ?? '';
      label = match[1] ?? '';
    } else {
      // Bare branch: {@tag target( |\|)label?}
      tag = match[4] as Tag;
      target = match[5] ?? '';
      label = match[6] ?? '';
    }

    out.push(buildNode(tag, target.trim(), label.trim(), resolve, resolveTutorial));

    cursor = TAG_RE.lastIndex;
    match = TAG_RE.exec(value);
  }

  if (cursor < value.length) {
    out.push(text(value.slice(cursor)));
  }

  return out;
}

/**
 * Build the node for a single matched tag. Resolved targets become a `link`
 * (monospaced child for `@linkcode`, plain text otherwise); unresolved targets
 * fall back to an `inlineCode` span carrying the label or target.
 *
 * A `{@tutorial}` resolves only through `resolveTutorial` (never the `{@link}`
 * registry) and is labelled with the label or, failing that, the tutorial's
 * title. The title is a `text` node, so it is escaped on serialization like
 * any other label.
 */
function buildNode(
  tag: Tag,
  target: string,
  label: string,
  resolve: (target: string) => ResolvedLink | null,
  resolveTutorial?: TutorialResolver
): Link | Text | ReturnType<typeof inlineCode> {
  const displayLabel = label || target;
  if (tag === 'tutorial') {
    const tutorial = resolveTutorial?.(target);
    return tutorial ? link(tutorial.href, text(label || tutorial.title)) : inlineCode(displayLabel);
  }
  const resolved = resolve(target);
  if (resolved) {
    const child = tag === 'linkcode' ? inlineCode(displayLabel) : text(displayLabel);
    return link(resolved.href, child);
  }
  return inlineCode(displayLabel);
}

/**
 * Rewrite every `{@link}` family tag in `tree` in place.
 *
 * Walks all parents recursively, rebuilding each one's children: `text` children
 * are run through {@link linkTagsToPhrasing} (which may fan out into several nodes),
 * `code` / `inlineCode` children pass through untouched (and we never recurse
 * into them), and any other parent is recursed into and kept.
 */
export function resolveLinkTags(
  tree: Root,
  resolve: (target: string) => ResolvedLink | null,
  resolveTutorial?: TutorialResolver
): void {
  walk(tree, resolve, resolveTutorial);
}

function walk(
  parent: HasChildren,
  resolve: (target: string) => ResolvedLink | null,
  resolveTutorial?: TutorialResolver
): void {
  const children = parent.children;
  const next: (RootContent | PhrasingContent)[] = [];

  for (const child of children) {
    if (child.type === 'text') {
      next.push(...linkTagsToPhrasing(child.value, resolve, resolveTutorial));
    } else if (child.type === 'code' || child.type === 'inlineCode') {
      // Never rewrite a tag shown literally inside a code span/block.
      next.push(child);
    } else {
      if (hasChildren(child)) walk(child, resolve, resolveTutorial);
      next.push(child);
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mdast child unions are narrower than the rebuilt array; the contents are type-correct per branch above.
  parent.children = next as any;
}
