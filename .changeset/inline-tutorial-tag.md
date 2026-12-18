---
'clean-jsdoc-theme': patch
'@clean-jsdoc-theme/setu': patch
---

An inline `{@tutorial name}` in a doc comment, a guide, a tutorial or the README
now links to the tutorial page (#407). The link text is the tutorial's title, or
the label from `{@tutorial name|label}` or `[label]{@tutorial name}`. An unknown
tutorial still shows its name in code font, as an unresolved `{@link}` does.

A `{@tutorial}` in a parameter or member default value links the same way.
