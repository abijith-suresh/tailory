---
"tailory": patch
"@tailory/core": patch
"@tailory/site": patch
---

Every field you can edit can print. Country, courses, project roles and keywords, and the links of work, volunteering, education, certificates and publications now print in every template.

Changes in behaviour:

- The contact line reads "London, UK": city, region, country. Tailor lists the same text, and the country picker names countries the same way.
- A link sits on the name it belongs to and is clickable in the PDF. Projects and publications also print the address under the entry, in every template.
- A project's roles, place and type print under its name. Its dates print alone in the date column.
- The editor has no Level field for a skill group. Skill level, street and postcode still import and export.
- An application can no longer reword a skill level, which never printed.
- Every template separates skill groups, languages and interests with a bar, and breaks the contact line only between items.
- The gap after an entry in Modern no longer opens the next page, and tightens like other gaps.
- Profile has inputs for the region, a project's type, roles and keywords, and a school's link.
- An application can reword or leave out a school's courses and a project's roles and keywords, in Tailor and with `tailory application tailor`. Their ids are `<entry id>:courses`, `:roles` and `:keywords`.
- A score that isn't a number prints as "Grade:", as the editor calls it. A number still prints as "GPA:".
- A country already written out, such as "USA", isn't printed again as "US".
- An entry's name stays on the page with what is under it, and projects in Compact ATS and Minimal have a gap between them. Some resumes take more room.
- Emptying the country box saves no country.
- A PDF no longer ends on a blank page when the last line fills one. Compact ATS has no rule under its last section.
- An agent can't reword a line to nothing; it leaves the line out instead. Blank items in a reworded list are dropped.
- Importing keeps a grade such as "2:1" or "1st" whole.
- The country picker takes the country typed by name, such as "India", over a longer name with it in.
- A link imported with a username shows it in the editor, keeps its network and can be brought back with Undo.
- In Tailor, the words "Save to profile too" tick the box.
- Reviewing an agent's changes shows courses, roles and keywords it left out or reworded, and marks each on its own line.
