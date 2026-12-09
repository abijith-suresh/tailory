# Tailory

Tailory keeps one profile of your whole career and makes a resume from it for each job you apply
to. Your coding agent does the tailoring: it rewords lines, leaves out entries and fits the resume
to the page count you pick. Tailory shows each change on the printed page, and you keep or undo
it.

Only dev builds exist so far. There is no stable release and no hosted version yet.

## What it does

- Import a PDF, DOCX or JSON Resume file into your profile, or edit it by hand.
- Track applications on a board: Drafting, Applied, Interviewing and Closed.
- Tailor a resume per application. Nothing you do there changes the profile unless you ask.
- Fit the resume to 1, 2 or 3 pages, with tighter spacing if it runs over.
- Review the agent's changes on the page as they will print.
- Download each resume as a PDF or a JSON Resume file.

## Run it

```sh
npx tailory@dev
```

This starts Tailory on `http://127.0.0.1:4413` in local mode. Local mode has no account and
listens on your computer only. Your data stays in your system's data folder:

- Linux: `$XDG_DATA_HOME/tailory`, or `~/.local/share/tailory`
- macOS: `~/Library/Application Support/Tailory`
- Windows: `%LOCALAPPDATA%\Tailory`

To self-host, run the Docker image `ghcr.io/abijith-suresh/tailory:dev`. It starts in server mode,
which needs sign-in and keeps data in Postgres or PGlite on that server.
[apps/app/README.md](apps/app/README.md#try-the-dev-build) has the command and every setting.

## Connect an agent

On your own computer, agents use the `tailory` command line. `tailory help` lists the commands,
and `tailory <command> --input <json>` runs one. Local mode has no MCP endpoint.

On a server, agents connect over MCP (revision 2026-07-28) at `<your address>/mcp` and sign in
with OAuth.

Settings › Agents in the app gives you the message or setup line to paste into your agent. Every
change an agent makes waits for you to keep or undo it.

## Repository

| Path            | What it is                                                                        |
| --------------- | --------------------------------------------------------------------------------- |
| `apps/app`      | The app, published to npm as `tailory`. Its README is the detailed reference.     |
| `packages/core` | Resume logic shared by both apps: model, import, parser, templates and page fit.  |
| `apps/site`     | The public website, built with Astro. It still has the older browser-only editor. |

See [CONTRIBUTING.md](CONTRIBUTING.md) to make a change, and [SECURITY.md](SECURITY.md) to report
a security problem.

## Licence

MIT. See [LICENSE](LICENSE). The fonts in `apps/app/public/fonts` and `apps/site/public/fonts` are
under the SIL Open Font License; their licence texts sit next to them.
