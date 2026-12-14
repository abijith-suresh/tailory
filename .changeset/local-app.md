---
"tailory": patch
---

Tailory runs on your own computer. Start it with `npx tailory@dev` and open it in your browser. There is no account or sign-in, it only accepts requests from your own computer, and your resume never leaves it. Everything is kept in your system's data folder: `~/.local/share/tailory` (or `$XDG_DATA_HOME/tailory`) on Linux, `~/Library/Application Support/Tailory` on macOS and `%LOCALAPPDATA%\Tailory` on Windows. Only one Tailory can use that folder at a time. Settings › Data shows where it is and can export everything as one JSON file or erase it all. A fresh install opens on a first-run screen: connect your agent or import a resume. Data from earlier dev builds is not read.
