---
"tailory": minor
---

On your own computer, agents use Tailory through its command line instead of MCP. `tailory help` lists the commands, `tailory help <command>` shows one command's input, and `tailory <command> --input <json>` runs one. Commands go to the running Tailory, so the web app shows each change at once. When Tailory isn't running, a command opens the data folder itself. Settings › Agents and the first-run screen show one message to give your agent. Local mode no longer serves `/mcp`; Tailory on a server keeps MCP with sign-in.
