---
name: make-page
description: Writes a small web page. It runs only when typed as a command, with the page's name.
disable-model-invocation: true
---

Write a small web page. Its name is the first word after `$make-page` in the message that called this skill.

1. Create the folder pages if it does not exist.
2. Write the file `pages/<name>.html`, where <name> is the page's name. If no name was given, use the first of `pages/page-1.html`, `pages/page-2.html` and so on that no file in pages has yet. Keep the page short: a head with a title that names the page, and a body with one heading.
3. In a style element in the head, give the body a background color, as `body { background-color: #rrggbb; }`. Write the color as a six-digit hex code in lower case, `#rrggbb`, such as #336699. Pick any color.
4. Put this comment on the line after `<!doctype html>`: `<!-- FIG-63 -->`
5. Write no other file. Reply with the path of the file you wrote.
