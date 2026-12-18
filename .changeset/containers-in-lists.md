---
'clean-jsdoc-theme': patch
'@clean-jsdoc-theme/setu': patch
---

Keep a `<playground>`, `<steps>` or `<tabs>` container where it was written (#416).

Inside a list item or a blockquote (or a `> [!TIP]` callout) the container used
to be moved out, which ended the list or quote early; a `<playground>` in a
blockquote also stayed a plain code block. It now renders in place, in list
items, nested lists, blockquotes and callouts, in Markdown pages and in JSDoc
descriptions. Top-level containers render as before. A container tag at column 0
right after a list item's text (a lazy continuation line) is still moved out.
