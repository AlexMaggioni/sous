---
start: writer
team:
  writer:
    harness: claude
    model: haiku
    effort: low
    to: [checker]
  checker:
    harness: claude
    model: haiku
    effort: low
    to: [done]
---
writer: first run `./wait.sh 60` in your shell and wait for it to finish. Then write notes.txt with three short lines about caching. Then hand to checker.
checker: count the lines of notes.txt and hand to done with the count.
