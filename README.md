# Tailory

Tailory keeps one profile of your career and makes a resume from it for each job you apply to.
Your coding agent does the tailoring. You see each change on the printed page and keep or undo
it.

Tailory runs on your own computer, with no account. Only development builds exist so far.

## An example

Your profile holds eight years of work. You find a posting for a backend role, paste it into
Claude Code, Codex or another coding agent, and ask:

> Tailor my resume for this posting on two pages. Use only what's in my profile and leave the
> profile alone.

The agent checks whether you already have an application for the job and starts one if not. It
leaves out what doesn't help, rewords lines and checks the resume fits two pages. Then it tells
you what it changed and gives you a link. On that page each change waits for you to keep or undo.
When you're happy, download a PDF or a JSON Resume file.

## Start

You need Node.js 24.19 or later. Run both commands to install Tailory and its agent skill. Run
them again to update.

```sh
npm install -g tailory@dev
npx skills add -g abijith-suresh/tailory
```

The second command asks which of your coding agents get the skill. It is a separate tool that sends
anonymous usage data to its maker, unless you set `DISABLE_TELEMETRY=1`.

Then start it:

```sh
tailory ui --open
```

Tailory starts in the background and opens in your browser at `http://127.0.0.1:4413`. Without
`--open`, it prints the address for you to open.

1. Import a PDF, Word or JSON Resume file, or let your agent set up your profile.
2. Copy the message on the first screen, or in Settings › Agents, into a coding agent on this
   computer. It tells the agent which `tailory` command to run, for the version you started.
3. Ask for a tailored resume, as in the example.

`tailory stop` stops Tailory. It also stops by itself after 30 minutes with no Tailory tab in view and
no agent using it. To run it in your terminal instead, use `tailory` and press Ctrl+C to stop it.

## Where your data lives

Tailory keeps everything in your system's data folder and never sends your resume anywhere:

- Linux: `$XDG_DATA_HOME/tailory`, or `~/.local/share/tailory`
- macOS: `~/Library/Application Support/Tailory`
- Windows: `%LOCALAPPDATA%\Tailory`

Your coding agent reads your profile and applications through the `tailory` command, and may send
what it reads to its model provider. Check your agent's data settings before you start.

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
