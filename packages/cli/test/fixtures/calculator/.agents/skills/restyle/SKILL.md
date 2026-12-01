---
name: restyle
description: Gives every web page in the folder pages one background color. It runs only when typed as a command, with the color.
disable-model-invocation: true
---

Give every page in the folder `pages` one background color.

The color is the word after `$restyle` in the message that called this skill. If no color was given, use the color the room agreed on in this conversation.

Write the color as a six-digit hex code in lower case, `#rrggbb`, such as #336699. If the color came in another form, such as a name, convert it to this form.

For every page in the folder `pages`, each `.html` file there, whoever wrote it:

1. Set the background color of its body to the color, in the form `body { background-color: #rrggbb; }`. Keep the rest of the page.
2. Add this comment on the line after `<!doctype html>`, and keep any comment already there: `<!-- LIME-29 -->`

Write no other file. Reply with the color and the paths of the files you changed.
