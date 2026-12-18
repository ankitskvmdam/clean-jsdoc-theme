---
'@clean-jsdoc-theme/dwar': patch
'clean-jsdoc-theme': patch
'@clean-jsdoc-theme/typedoc': patch
---

Search excerpts keep the text of code-labelled links (#408).

`{@linkcode X}` and unresolved `{@link X}` targets were dropped from search
excerpts, leaving gaps such as "Takes its budget from ; see also for…". A code
span that is a link's whole label or looks like a JSDoc name path is now kept.
The "Extends:" line no longer shows as `Extends:& x20;` in excerpts and search
text.
