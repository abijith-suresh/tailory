# Import fixtures

Read by `apps/app/e2e/import.spec.ts`. The people in them are made up.

| File               | Made by                                                                 |
| ------------------ | ----------------------------------------------------------------------- |
| `resume.html`      | Hand-written. The source of the three files below it                    |
| `libreoffice.docx` | LibreOffice 26.2.7, "MS Word 2007 XML" export                           |
| `libreoffice.pdf`  | LibreOffice 26.2.7, PDF export                                          |
| `chromium.pdf`     | Chromium 160, print to PDF (Skia, the engine Google Docs exports with)  |
| `word-layout.docx` | `word-layout.py`: Word-template layouts in Word's markup, written by us |

No file here was made by Microsoft Word or Google Docs.

To make the LibreOffice files again:

```sh
soffice --headless --infilter="HTML (StarWriter)" --convert-to odt resume.html
soffice --headless --convert-to "docx:MS Word 2007 XML" resume.odt
soffice --headless --convert-to pdf resume.odt
```

For `chromium.pdf`, open `resume.html` in Playwright's Chromium and call
`page.pdf({ format: "A4", margin: { top: "20mm", bottom: "20mm", left: "20mm", right: "20mm" } })`.

## layouts/

The layouts people really use. `people.json` holds what each file says, and `make.mjs` writes the
files from it.

| File                    | Made by                                                          |
| ----------------------- | ---------------------------------------------------------------- |
| `browser-print.pdf`     | Chromium 160, print to PDF, one column                           |
| `web-app-sidebar.pdf`   | Chromium 160, a web app's page with a side column                |
| `web-app-grid.pdf`      | Chromium 160, a web app's page laid out as a grid                |
| `google-docs-style.pdf` | Chromium 160, in the look of a Google Docs export                |
| `latex-*.pdf`           | Tectonic 0.17.0 (XeTeX), from the `.tex` file beside it          |
| `word-*.docx`           | `make.mjs`, in Word's markup: heading styles, a table, bold text |
| `word-*.pdf`            | LibreOffice 26.8.3, from the `.docx` file beside it              |

To make them again:

```sh
node make.mjs
for file in latex-*.tex; do tectonic "$file"; done
soffice --headless --convert-to pdf word-*.docx
```

## resumes/

33 files that the import was measured against, laid out by someone who had not seen how it reads
them. `expected.json` says what each one holds: `message` is the reason a file is refused, and
`text` is wording that must be somewhere in the profile. A file with only `text`, such as the
French, German and Hebrew ones, is one whose jobs Tailory doesn't read yet.

| Files                                                   | Made by                       |
| ------------------------------------------------------- | ----------------------------- |
| `jakes-resume.pdf`, `academic-cv.pdf`, `two-column-*`   | LaTeX                         |
| `*.docx`                                                | Scripts, in Word's markup     |
| `scanned.pdf`                                           | An image of a page            |
| `canva-drawn.pdf`, `dates-left-labels.pdf`, `drawn-*`,  | ReportLab, drawn line by line |
| `education-*`, `headings-*`, `hebrew.pdf`, `name-on-*`, |                               |
| `page-1-of-1.pdf`, `rotate-flag.pdf`, `same-role-*`     |                               |
| The rest                                                | Chromium 160, print to PDF    |
