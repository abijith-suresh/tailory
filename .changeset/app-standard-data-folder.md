---
"tailory": patch
---

Local mode now keeps its data in the system's standard data folder (`~/.local/share/tailory` or `$XDG_DATA_HOME/tailory` on Linux, `~/Library/Application Support/Tailory` on macOS, and `%LOCALAPPDATA%\Tailory` on Windows). The `--data-dir` flag and `TAILORY_DATA_DIR` environment variable are gone.
