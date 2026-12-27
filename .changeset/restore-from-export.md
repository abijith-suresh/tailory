---
"tailory": patch
---

Settings › Data can restore from an export. You see what the file holds before it replaces anything, your agent's waiting changes still wait afterwards, and you can undo the restore.

Breaking:

- An export now holds what waits for review and the change log, and is version 2 of the format. Exports from earlier dev builds can't be restored.
- An earlier build can't open data this one has saved.
