---
"tailory": patch
"@tailory/site": patch
---

`tailory ui` starts Tailory in the background, or finds the one already running, prints its address and gives your terminal back. `tailory ui --open` also opens it in your browser. `tailory stop` stops it, and it stops by itself after 30 minutes with no Tailory tab in view and no agent using it. `tailory` on its own still runs in your terminal. The website and READMEs now start with `npx tailory@dev ui --open`.
