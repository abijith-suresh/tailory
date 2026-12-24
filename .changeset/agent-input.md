---
"tailory": patch
"@tailory/core": patch
---

Agents can no longer lose resume content by accident.

- `update-profile` with `replace` takes what `get-profile` returns and keeps every bullet and id. It lists fields Tailory doesn't keep in `ignoredFields`.
- Replacing or importing a profile keeps the ids of what is the same, so applications keep what they leave out and reword.
- Undoing the removal of a bullet brings back an application's wording for it.
- A web address that ends in a bracket it opened, such as a Wikipedia link, keeps it.
- Every write says whether it changed anything, in `changed`. A saved change is a success even when the page can't be measured: `page` is `null` and `warning` says why.

Breaking for agents:

- Every command refuses unknown fields and wrong types, inside entries and basics too, and names the valid fields. Clear a text field with `""`, not `null`.
- `id` is no longer accepted in a new entry.
- `replace` is refused when two items in it have the same id.
- `outcome` is refused unless the application is closed, and `offer` unless it is interviewing. Moving on from interviewing clears the offer.
