// What the browser and the server agree on for restoring from an export.

export const RESTORE_PATH = "/restore";

/** Far above what an export comes to, which is a few MB after years of use. */
export const MAX_EXPORT_BYTES = 100_000_000;

export const TOO_LARGE = "That file is too large to be a Tailory export.";

/** What an export holds, to show before it replaces anything. */
export type ExportSummary = {
  /** The name on the profile. Empty when it has none. */
  name: string;
  entries: number;
  applications: number;
  /** Changes waiting for review. */
  waiting: number;
  exportedAt: string;
};

/** What restoring a file would do. */
export type RestorePreview = {
  summary: ExportSummary;
  /** What Undo brings back afterwards: what is here now, what was here until a time, or nothing. */
  undo: "here" | { until: string } | null;
  /** The copy Undo holds now that restoring deletes. */
  drops: ExportSummary | null;
};

/** What the server answers: `preview` when it was only asked what restoring a file would do. */
export type RestoreReply = { ok: true; preview?: RestorePreview } | { ok: false; error: string };
