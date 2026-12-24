# Import fixtures

Read by `apps/app/e2e/import.spec.ts`. The person in them is made up.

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
