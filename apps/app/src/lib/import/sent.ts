import { createSignal } from "solid-js";

import type { ImportResult } from "../../server/profile-page";
import type { ImportPreview } from "./import-file";

export type SentImport = {
  preview: ImportPreview;
  result: Exclude<ImportResult, { reason: "invalid" }>;
};

/** An import the first-run screen sent, and the server's answer. The Profile page finishes it. */
export const [sentImport, setSentImport] = createSignal<SentImport | null>(null);
