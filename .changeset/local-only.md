---
"tailory": patch
"@tailory/site": patch
---

Tailory runs only on your own computer. Server mode, sign-in, OAuth, MCP, Postgres and the Docker image are gone, along with Settings › Account and the agent connection check. The database starts from a new single-person schema in a new `database` folder inside the data folder, so data from earlier dev builds, in `pglite`, is not read. Tailory leaves that folder where it is. `tailory help` now explains how an agent should work with Tailory. The website drops the old browser editor and describes the app you run with `npx tailory@dev`, with a new setup page.
