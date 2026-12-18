---
'@clean-jsdoc-theme/dwar': patch
'clean-jsdoc-theme': patch
'@clean-jsdoc-theme/typedoc': patch
---

Leave pages that failed to render out of `llms.txt` and `llms-full.txt` (#417).

A page skipped from the HTML site with a render warning was still listed in
both files, with a link to a `.md` file that was never written. Both files are
now built from the pages that rendered, matching the sitemap and search index.
