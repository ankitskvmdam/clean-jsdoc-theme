---
'clean-jsdoc-theme': patch
---

`strict` now applies in localization extract mode (#352). The footer, favicon, `meta`, logo, custom CSS/JS file and `shiki` grammar checks run before extract mode writes its manifest, so an extract run warns about them like a normal build, and `strict` fails it before anything is written.
