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
