import { createSignal } from "solid-js";

import type { ImportResult } from "../../server/profile-page";
import type { ImportPreview } from "./import-file";

export type SentImport = {
  preview: ImportPreview;
  result: Exclude<ImportResult, { reason: "invalid" }>;
};

/** An import the first-run screen sent, and the server's answer. The Profile page finishes it. */
export const [sentImport, setSentImport] = createSignal<SentImport | null>(null);

/** A file the first-run screen read and didn't send: the Profile page's dialog checks it first. */
export const [uncheckedImport, setUncheckedImport] = createSignal<ImportPreview | null>(null);

/** "Fill it in by hand" was chosen on the first-run screen: the Profile page starts with its form. */
export const [startByHand, setStartByHand] = createSignal(false);
