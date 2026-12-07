---
'clean-jsdoc-theme': patch
'@clean-jsdoc-theme/dwar': patch
---

Keep the unbalanced-backtick check fast on a long line with many stray backticks.

Each stray backtick's line was looked up by scanning from it to the end of its
line, so a line holding many of them was rescanned once per backtick: a 4 MB
paragraph with about 2,000 stray runs took about a second. Each line is now
read once (about 6 ms for the same page). The reported positions are unchanged.
