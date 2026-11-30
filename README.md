# Tailory

Tailory is a browser-based resume editor. Import a PDF, DOCX, or JSON Resume-style document, edit structured resume data, preview it live, and export a text-based PDF or JSON document.

## What Tailory does today

- **Client-side import**: Open PDF, DOCX, and `.json` resume files locally in your browser.
- **Structured editing**: Edit basics, summary, work, education, skills, projects, certifications, languages, interests, references, volunteer work, awards, and publications.
- **Live preview**: See the current resume render update as you edit.
- **Templates**: Switch the layout at any time without retyping your content.
- **Export**: Download a PDF or export the current resume as JSON.
- **Local drafts**: Autosave and named drafts are stored in IndexedDB on your device. Saving a draft under an existing name updates it. Importing a file or loading a draft first saves the resume you were editing as a draft.

## Current limits

- Uploads are capped at 10 MB per file. PDF extraction stops at 20 pages, 10,000 positioned text items, or 250,000 extracted characters, whichever comes first.
- Several imported fields also have no editor controls yet: social profiles, street address and postal code, work summaries, project dates/keywords/roles, education URLs and courses, and skill levels. They are preserved in drafts and JSON round-trips but cannot be edited in the form UI.
- JSON Resume support is implemented through Tailory's normalization layer; it is **not yet formally validated against the official schema package**
- Tailory is browser-only and privacy-first, but it is **not an offline-first PWA**. There is no service worker, so the first load still depends on normal browser and network behavior.
- The preview is designed to stay close to export output, but the exported PDF remains the final source of truth
- On touch-first devices (phones and tablets with no mouse or trackpad) that support the Web Share API, exporting a PDF may open the system share sheet instead of downloading a file. Desktop browsers always download.
- Tailory does not score resumes or guarantee ATS or hiring outcomes. PDF export is text-based, but how an employer's system reads it is outside Tailory's control.

## JSON Resume support

Tailory supports JSON Resume-style import and export for the fields it models in its own resume schema.

Supported top-level sections are:

- `basics`
- `work`
- `volunteer`
- `education`
- `awards`
- `certificates`
- `publications`
- `skills`
- `languages`
- `interests`
- `references`
- `projects`

Tailory imports the sections above and skips any other top-level field, such as `$schema`, `meta`, or a custom key. After an import it lists the skipped field names so nothing is dropped silently. It normalizes supported content into its internal schema, removes internal entry IDs during export, and reports malformed section shapes instead of silently dropping them.

Tailory does not claim full validation against the upstream official JSON Resume schema package. Some supported sections can import, survive normalization, and render in preview and PDF export without having first-class editor controls yet.

Tailory rejects JSON files when the top-level value is not an object, a supported section has the wrong shape, or required identity fields are missing.

## Privacy and storage

Tailory has no application backend, no accounts, and no server-side resume processing. Your resume data stays in your browser unless **you** choose to export it.

Drafts and autosaves are stored in IndexedDB. Clearing site data in your browser will remove them.

The site may load normal web assets, but resume content is not sent to an application server.

## Try the dev build

Every change to the server app (`apps/app`) on `main` publishes a dev build: the npm package
`tailory` and the image `ghcr.io/abijith-suresh/tailory`. Dev builds are untested snapshots, not
releases, and the server app's pages are still placeholders. There are no stable releases yet.

```sh
npx tailory@dev            # or: npm i -g tailory@dev && tailory
```

This starts local mode on `http://127.0.0.1:4413` with data in your system's standard data folder (`~/.local/share/tailory` on Linux, `~/Library/Application Support/Tailory` on macOS, `%LOCALAPPDATA%\Tailory` on Windows). To run the image
instead, see [apps/app/README.md](./apps/app/README.md#try-the-dev-build).

## Stack

- [Astro 7](https://astro.build)
- [SolidJS](https://solidjs.com)
- [Tailwind CSS v4](https://tailwindcss.com)
- [TypeScript](https://www.typescriptlang.org)
- [Node.js 24](https://nodejs.org) and npm workspaces
- [PDF.js](https://mozilla.github.io/pdf.js/)
- [mammoth](https://github.com/mwilliamson/mammoth.js)
- [pdfmake](http://pdfmake.org)
- [idb](https://github.com/jakearchibald/idb)

## Development

```sh
npm ci
npm run dev
npm run verify
```

Useful individual commands:

```sh
npm run type-check
npm run lint
npm run format:check
npm run test
npm run build
npx playwright install   # once per machine, before browser tests
npm run test:e2e:build
```

The app lives in `apps/site` and the resume logic it shares lives in `packages/core`; the root
scripts run both.

Release and contribution workflow notes live in [CONTRIBUTING.md](./CONTRIBUTING.md).

## License

MIT. See [LICENSE](./LICENSE). The fonts in `apps/site/public/fonts` are under the SIL Open Font License;
their licence texts sit next to them.
