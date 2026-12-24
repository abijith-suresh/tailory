---
"tailory": patch
"@tailory/site": patch
---

Tailory keeps its data in one SQLite file, `tailory.db`, and has no dependencies to install.

- A saved change is on the disk before Tailory confirms it, so a crash or a power cut can't take it back.
- A crash never locks you out: the next start or command works at once.
- Only your account can read the data folder and its files.
- A Tailory older than the data refuses to open it, instead of damaging it.
- Erasing everything also clears the erased text from the data file.
- A damaged data file, a full disk or a folder Tailory can't write to gets a plain message.
- It starts faster and uses far less memory and disk space.

Breaking:

- Data from earlier dev builds isn't read. Tailory starts empty, leaves the old folder where it is, and tells you where that is.
- Node.js 24.19 or later is required.
