---
'@clean-jsdoc-theme/dwar': patch
---

Prune the island bundle cache (`node_modules/.cache/clean-jsdoc-theme`) after each write: remove entries from older cache formats and abandoned temp files, and keep only the 5 most recently used current entries, so the directory no longer grows with every theme upgrade or configuration change (#404).
