---
"tailory": patch
"@tailory/core": patch
---

Importing keeps a resume in one piece. A Word file is read by its headings, paragraphs and lists, and text that Word and PDF import can't place goes to the nearest field instead of being dropped. Jobs, degrees and other entries are told apart by the layout a whole section uses, so entries without bullets or blank lines between them stay separate. JSON Resume work entries keep their location and company description, and the profile editor edits both. Dates print as "Mar 2022 – Present".

Changes in behaviour:

- Printed and listed dates read "Mar 2022 – Present", with an en dash, whatever form they were stored in. Stored values are not rewritten.
- Editor rows say "Present" where they said "Now".
- An imported JSON Resume work entry with a start date and no end date is current, unless it has a Tailory id, as `tailory profile get` returns it. Export writes `current` when that is needed to read it back the same way.
- Text import keeps a skills line such as "Web: TypeScript, SolidJS" as a group with keywords.
