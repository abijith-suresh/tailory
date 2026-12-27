// The web app's export and erase actions. The server functions in ./functions.ts check who is
// calling and hand the work here, so this runs in tests without a request.

import { type DataContext, type DataExport, eraseEverything, exportEverything } from "./data";
import { toExportFile } from "./restore";

type ReadContext = Pick<DataContext, "db">;

/** Everything Tailory keeps as one JSON file: its name and its value. */
export const exportFile = (
  ctx: ReadContext,
  now = new Date()
): { fileName: string; data: DataExport } => ({
  fileName: `tailory-export-${now.toISOString().slice(0, 10)}.json`,
  data: toExportFile(exportEverything(ctx, now)),
});

/** Erases the profile, every application and the change log. */
export const eraseData = (ctx: ReadContext): { erased: true; applications: number } => {
  const { applications } = eraseEverything(ctx.db);
  return { erased: true, applications };
};
