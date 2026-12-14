# Tailory

Tailory keeps one profile of your whole career and makes a resume from it for each job you apply
to. Your coding agent does the tailoring: it rewords lines, leaves out entries and fits the resume
to the page count you pick. Tailory shows each change on the printed page, and you keep or undo
it.

Only dev builds exist so far. There is no stable release and no hosted version.

## Run it

Tailory needs Node.js 24 or later.

```sh
npx tailory@dev
```

It opens on `http://127.0.0.1:4413` and answers only on your computer. There is no account. Your
data stays in your system's data folder:

- Linux: `$XDG_DATA_HOME/tailory`, or `~/.local/share/tailory`
- macOS: `~/Library/Application Support/Tailory`
- Windows: `%LOCALAPPDATA%\Tailory`

Settings › Agents gives you a message to paste into Claude Code, Codex or another agent on the
same computer. The agent uses the `tailory` command line, and every change it makes waits for you
to keep or undo it. You can also import a PDF, DOCX or JSON Resume file and edit everything
yourself. Each resume downloads as a PDF or a JSON Resume file.

## Repository

| Path            | What it is                                                           |
| --------------- | -------------------------------------------------------------------- |
| `apps/app`      | The app, published to npm as `tailory`. Its README is the reference. |
| `packages/core` | Resume logic: the model, import, parser, templates and page fit.     |
| `apps/site`     | The website, built with Astro.                                       |

See [CONTRIBUTING.md](CONTRIBUTING.md) to make a change, and [SECURITY.md](SECURITY.md) to report
a security problem.

## Licence

MIT. See [LICENSE](LICENSE). The fonts in `apps/app/public/fonts` and `apps/site/public/fonts` are
under the SIL Open Font License; their licence texts sit next to them.
