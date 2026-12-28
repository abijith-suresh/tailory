# Tailory

Tailory keeps one profile of your career and makes a tailored resume from it for each job you apply
to. Your coding agent does the tailoring, and you keep or undo each change on the printed page.

It runs on your own computer, with no account. Only development builds exist so far, and a new one
can change how your data is stored.

## An example

Paste a job posting into Claude Code, Codex or another coding agent and ask:

> Tailor my resume for this posting on two pages. Use only what's in my profile and leave the
> profile alone.

The agent starts an application for the job, leaves out what doesn't help, rewords bullets and fits
two pages. It tells you what it changed and gives you a link, where each change is waiting for
review. Then download a PDF or a JSON Resume file.

## Start

You need Node.js 24.19 or later.

```sh
npm install -g tailory@dev
npx skills add -g abijith-suresh/tailory
tailory ui
```

The second command adds the skill your agent follows, and asks which of your agents get it. It is a
separate tool that sends anonymous usage data to its maker, unless you set `DISABLE_TELEMETRY=1`.
Run the first two commands again to update.

`tailory ui` starts Tailory in the background and opens `http://127.0.0.1:4413` in your browser.
Then:

1. Import a PDF, Word or JSON Resume file into your profile, or let your agent set it up.
2. Give your agent the message on the
   [setup page](https://tailory-nine.vercel.app/setup#agent). It names the command to start with.
3. Ask for a tailored resume.

`tailory server stop` stops Tailory. It also stops by itself after 30 minutes with no Tailory tab in
view and no agent using it. `tailory help` lists every command.

## Where your data lives

Tailory keeps your data in your system's data folder, and never sends your resume off your computer:

- Linux: `$XDG_DATA_HOME/tailory`, or `~/.local/share/tailory`
- macOS: `~/Library/Application Support/Tailory`
- Windows: `%LOCALAPPDATA%\Tailory`

Your coding agent reads your profile and applications through the `tailory` command, and sends what
it reads to its model provider. Check your agent's data settings first.

## What import can't read yet

Check an imported resume. Tailory can't yet read section headings in French or German, contact
details in a Word page header, right-to-left text, or a PDF table with the duties in a third column.
A scanned PDF holds pictures of text, so there is nothing to read.

## Repository

| Path            | What it is                                                                  |
| --------------- | --------------------------------------------------------------------------- |
| `apps/app`      | The app, published to npm as `tailory`. See its [guide](apps/app/guide.md). |
| `packages/core` | Resume logic: the model, import, parser, templates and page fit.            |
| `apps/site`     | The website, built with Astro.                                              |

See [CONTRIBUTING.md](CONTRIBUTING.md) to make a change, and [SECURITY.md](SECURITY.md) to report
a security problem.

## Licence

MIT. See [LICENSE](LICENSE). The fonts in `apps/app/public/fonts` and `apps/site/public/fonts` are
under the SIL Open Font License; their licence texts sit next to them.
