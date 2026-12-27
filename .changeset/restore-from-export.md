---
"tailory": patch
"@tailory/core": patch
---

Settings › Data can restore from an export. You see what the file holds before it replaces anything, your agent's waiting changes still wait afterwards, and you can undo the restore. Before a restore or an erase deletes the copy that undo would bring back, you're told what's in it.

Cleaning a link or a date now gives the same result the second time, so what Tailory saved stays as it is when read again. A very long run of brackets or dots no longer stalls the server.

Breaking:

- An export now holds what waits for review and the change log, and is version 2 of the format. Exports from earlier dev builds can't be restored.
- An earlier build can't open data this one has saved.
