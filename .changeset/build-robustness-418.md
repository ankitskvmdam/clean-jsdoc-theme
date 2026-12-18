---
'clean-jsdoc-theme': patch
'@clean-jsdoc-theme/dwar': patch
'@clean-jsdoc-theme/typedoc': patch
---

Build robustness fixes (#418).

- JSDoc: a build failure now exits with code 1 even when JSDoc's logger can't be
  loaded. Before, it surfaced as "Unhandled rejection" and JSDoc exited 0.
- With `hashCustomAssets: false`, custom CSS/JS files that share a name (also
  when the names differ only in case) are all kept: later ones are written as
  `<name>-1.css`, `<name>-2.css`, … in option order, and the build warns.
  Identical copies are still written once. Applies to both JSDoc and TypeDoc.
- Island bundling restarts esbuild and retries once when its service has died,
  so long-lived processes such as `typedoc --watch` recover without a restart.
