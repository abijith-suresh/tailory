# Tailory workflows

## Tailor a resume for a posting (the main job)

1. Ensure the `tailory` command exists (`tailory --version`). If not, the user installs it: `npm install -g tailory@dev` (Node 24.19+ required).
2. `tailory get-profile`. Empty profile (no name, no entries): stop, explain the user can import a PDF/DOCX/JSON Resume in the UI or approve you building the profile with `update-profile`. Never invent a career.
3. Read the posting the user pasted. `tailory list-applications --input '{"query":"<company>","archived":"include"}'`, match on role and `postingUrl`:
   - Match found → `get-application` and tailor that application.
   - Match archived or ambiguous → ask the user before reusing it.
   - No match → `create-application` with `company`, `role`, `postingUrl`, and `jobDescription` (the posting text). It starts drafting with the whole profile; then tailor.
4. `tailor-application` for this job: exclude entries/bullets that do not help, reword toward the posting's language using only what the profile supports, set `pageTarget` the user asked for (commonly 1 or 2) and `autoFit: true` only if tightening spacing is acceptable. Read the returned `page` (`pagesNeeded`, `linesOver`, `lastPageFill`, `density`, `message`) and iterate: overflow means leave out or shorten lines, not smaller claims.
5. Check `staleRewordings`: if the profile text behind a rewording changed, `get-application` shows `profileText`. Refresh the rewording, drop it (reword to the profile text), or leave it — and tell the user.
6. Report: what you excluded/reworded, the page result, and the application `url`. The user keeps or undoes each change on that page. Do not present pending changes as final.
7. On request: `update-application` to record status/outcome/offer/dates/notes, and `export-resume` for the download link (needs `tailory ui` running; link lives one hour).

Ask before: reusing an archived application, changing the profile, closing an application, or exporting under a template the user did not choose.

## Set up a profile from a resume the user provides

Only when the user asks and approves the content: import their file in the UI is the safe path; if they instead hand you the text/JSON, build the profile with one `update-profile` call (`replace` with a full JSON Resume for a first import, or `add`/`change` for edits), then report the `entries`/`bullets` counts and the profile `url` for review. Bullets as strings in `replace`; ids are assigned for you and returned in `added`.

## Track an application through the process

`update-application` with `status`: `drafting → applied → interviewing → closed`. Set `offer: true` while an offer waits (still `interviewing`); close with the matching `outcome` (`accepted`, `declined`, `rejected`, `withdrawn`) when the user decides. Keep `notes` factual and based on what the user told you. Archive (`archived: true`) only when the user wants it out of the board; archived applications still list with `archived: "include"`.

## Export for sending

`export-resume` (application or profile, `format` pdf/json) returns a loopback link. Ensure Tailory runs (`tailory ui`), give the user the link, and warn it expires in an hour or when Tailory stops. The PDF preview in the UI is the same render as the download.

## Update Tailory or its skill

Ask the user before either of these: `update` replaces the global binary, and `skill remove` records a permanent decline.

- `tailory update --check` to see installed/target/channel without changing anything (read-only; works from any install and notes when an update would be refused). `tailory update` stops a background Tailory gracefully (finishing saves/exports), installs the exact new version globally, verifies the installed shim's `--version`, refreshes the skill if the preference is `installed`, and prints `old → new`; on failure it relaunches the previous Tailory when it still answers. Dev installs (only builds that exist so far) track the `dev` channel; there is no stable release yet, so `--channel stable` reports `no-stable-release`.
- `tailory skill status --json` before touching the skill. `tailory skill install` reinstalls the bundled copy for the agents the user picks (their stored pick when non-interactive); `tailory skill remove` removes it and records the decline so the one-time prompt never repeats.
