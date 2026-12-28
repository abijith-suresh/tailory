# Tailory

Tailory keeps one profile of your career and makes a tailored resume from it for each job you apply
to. Your coding agent does the tailoring, and you keep or undo each change on the printed page.

It runs on your own computer, with no account. Only development builds exist so far, and a new one
can change how your data is stored.

## Start

You need Node.js 24.19 or later.

```sh
npm install -g tailory@dev
npx skills add -g abijith-suresh/tailory
tailory ui
```

The second command adds the skill your agent follows. It is a separate tool that sends anonymous
usage data to its maker, unless you set `DISABLE_TELEMETRY=1`. Run the first two commands again to
update.

Import a resume in the browser and give your agent the message on the
[setup page](https://tailory-nine.vercel.app/setup#agent). Then paste it a job posting and ask for a
tailored resume.

## Where your data lives

In your system's data folder: `~/.local/share/tailory` on Linux,
`~/Library/Application Support/Tailory` on macOS, `%LOCALAPPDATA%\Tailory` on Windows. Tailory never
sends your resume off your computer. Your agent sends what it reads to its model provider.

[An example, and what import can't read yet](https://github.com/abijith-suresh/tailory#readme) ·
[How Tailory works](https://github.com/abijith-suresh/tailory/blob/main/apps/app/guide.md) ·
[Contributing](https://github.com/abijith-suresh/tailory/blob/main/CONTRIBUTING.md) ·
[Security](https://github.com/abijith-suresh/tailory/blob/main/SECURITY.md)
