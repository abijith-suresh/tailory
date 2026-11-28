---
"tailory": patch
"@tailory/core": patch
---

Rebuild Profile as the section editor: sections with counts on the left, compact rows that open in place in the middle, and a live preview of the printed PDF on the right that scrolls to the section and tints the entry being edited. Add opens a dialog and the entry lands in date order; Delete has Undo; dates use a month picker with a Current switch; the profile's section order can be changed. Import shows what it found and replaces the profile with Undo. Saving is silent unless it fails. Core marks each printed block with the section and entry it came from, and the page measure reports where every block starts.
