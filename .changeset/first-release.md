---
"tailory": major
"@tailory/core": patch
---

The first release. Tailory keeps one profile of your career and makes a tailored resume from it for each job you apply to. It runs on your own computer, with no account.

**Profile**

- Import a PDF, Word (`.docx`) or JSON Resume file, or write your profile by hand beside a preview of the printed page. Click the page to edit what it says there. Importing a newer file keeps what each application leaves out and rewords.
- Import can't yet read section headings in French or German, contact details in a Word page header, right-to-left text, or a PDF table with the duties in a third column. A scanned PDF holds pictures of text.

**Applications**

- A board from drafting to applied, interviewing and closed, with outcomes, offers, notes and the job posting. Give an application a next step with a day, such as an interview, and the soonest comes first.
- Each application has its own resume: leave out entries and bullets or reword them, reorder sections, and pick a template and a page target. Tailory tightens the spacing to fit and says how far over the resume runs.
- The resume you sent stays as you sent it. Move the application back to drafting and it follows your profile again.
- Download a PDF with clickable links, or a JSON Resume file.

**Coding agents**

- An agent on your computer uses the `tailory` command line. `tailory guide` says how, `tailory help` lists the commands, and each answers with one JSON object. A field it doesn't know is refused.
- Every change an agent makes, to your profile or an application, waits for review on the printed page. Step through the changes, by keyboard too, and keep or undo each one, or all at once. A number, name or skill your profile didn't have is pointed out. Open pages follow while it works.

**Your data**

- Tailory answers only on this computer and keeps your data in your system's data folder. Your agent sends what it reads to its own model provider.
- Settings exports everything, restores an export, and erases it all.

**Install**

- `npm install -g tailory` and `npx skills add -g abijith-suresh/tailory` install Tailory and its agent skill, and update them. You need Node.js 24.19 or later.
- `tailory ui` opens it in your browser. It runs in the background and stops by itself after 30 minutes unused.

**If you used a development build**

- The commands were renamed to noun then verb, such as `tailory application tailor`, and `tailory update` and `tailory skill` are gone.
- Data and exports from early development builds can't be read. Tailory leaves an old data folder where it is.
