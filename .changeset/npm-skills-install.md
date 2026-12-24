---
"tailory": patch
---

Install and update Tailory with the same two commands: `npm install -g tailory@dev` and `npx skills add -g abijith-suresh/tailory`.

Removed, with what to run instead:

- `tailory skill install` and the first-run question: `npx skills add -g abijith-suresh/tailory`
- `tailory skill remove`: `npx skills remove -g tailory`
- `tailory skill status`: `npx skills list -g`
- `tailory update`: `npm install -g tailory@dev`, then `npx skills add -g abijith-suresh/tailory`

The `preferences.json` file and `TAILORY_NO_SKILL_PROMPT` are no longer read. The package now includes its licence.
