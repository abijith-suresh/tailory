---
"tailory": patch
"@tailory/site": patch
---

Every command goes through one background Tailory, and the first command starts it.

- Commands work the same whether or not Tailory is running, `export-resume` included, and any number can start at once.
- After an update, the next command lets the earlier Tailory finish its work and replaces it. Replacing the package while Tailory runs breaks nothing.
- If Tailory ends in the middle of a command, the command says to check whether the change was saved. It never sends a change twice.
- Stopping finishes saves first, for up to 15 seconds.
- Only a tab you can see keeps Tailory running, and waking the computer doesn't stop it.
- Starting Tailory from PowerShell gives the prompt back, also with piped output.
- When a sandbox blocks this computer's own address, the message says what to allow. A missing `@file`, a folder Tailory can't write to and a reader that leaves early, such as `head`, no longer print a stack trace.
- Other sites can't put Tailory in a frame.

Breaking:

- A command leaves Tailory running in the background. It stops by itself after 30 minutes, or with `tailory stop`.
- `tailory stop` and `tailory update` also stop a Tailory running in a terminal, and that one also stops by itself after 30 minutes without use.
- `tailory` beside a running Tailory prints its address and exits with 0, instead of failing.
- The package's command is `dist/cli.js`. `bin/tailory.mjs` is gone.
