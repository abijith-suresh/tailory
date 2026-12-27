import type { ResumeSchema } from "@tailory/core";

import {
  type SupportedUploadExtension,
  validateUploadFile,
  validateUploadFileContent,
} from "./guardrails";

// Reads a resume file in the browser: the file never leaves it. JSON Resume files go through
// core's JSON import; PDF and DOCX files are turned into text here and read by core's text parser,
// which is best effort.

/** What reading a file found, for the review step before it replaces the profile. */
export type ImportPreview = {
  fileName: string;
  kind: SupportedUploadExtension;
  resume: ResumeSchema;
  /** The text parser's confidence, 0 to 100. PDF and DOCX only. */
  confidence?: number;
  /** The jobs whose company and role nothing in the file told apart. PDF and DOCX only. */
  rolesUnsure?: string[];
  /** The headings of sections no field fits, added to the summary. PDF and DOCX only. */
  unplaced?: string[];
  /** Top-level JSON fields Tailory doesn't keep. JSON only. */
  ignoredFields: string[];
};

export type ImportOutcome = { ok: true; preview: ImportPreview } | { ok: false; error: string };

const message = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/** Checks, extracts and parses `file`. A file it can't read comes back as a message. */
export async function readResumeFile(file: File): Promise<ImportOutcome> {
  const checked = validateUploadFile(file);
  if (!checked.ok) return checked;
  const kind = checked.extension;
  const content = await validateUploadFileContent(file, kind);
  if (!content.ok) return content;

  if (kind === "json") {
    const { importJsonResumeDocument } = await import("@tailory/core");
    let document: unknown;
    try {
      document = JSON.parse(await file.text());
    } catch {
      return {
        ok: false,
        error: `${file.name} isn’t valid JSON. Export it again, or use PDF or Word.`,
      };
    }
    try {
      const { resume, ignoredFields } = importJsonResumeDocument(document);
      return { ok: true, preview: { fileName: file.name, kind, resume, ignoredFields } };
    } catch (error) {
      return { ok: false, error: `Couldn’t import ${file.name}. ${(error as Error).message}` };
    }
  }

  try {
    const text =
      kind === "pdf"
        ? await (await import("./pdf")).extractTextFromPDF(file)
        : await (await import("./docx")).extractTextFromDOCX(file);
    const { parseResume } = await import("@tailory/core/parser");
    const { data, confidence, rolesUnsure, unplaced } = await parseResume(text);
    if (!hasResumeDetails(data)) {
      return {
        ok: false,
        error: `${file.name} has no resume details Tailory can read. If it’s a scan, export it as a PDF with text, or use Word.`,
      };
    }
    return {
      ok: true,
      preview: {
        fileName: file.name,
        kind,
        resume: data,
        confidence,
        rolesUnsure,
        unplaced,
        ignoredFields: [],
      },
    };
  } catch (error) {
    return { ok: false, error: message(error, `Couldn’t read ${file.name}. Try another file.`) };
  }
}

const sectionCounts = (resume: ResumeSchema): [number, string, string][] => [
  [resume.work?.length ?? 0, "job", "jobs"],
  [resume.education?.length ?? 0, "school", "schools"],
  [resume.projects?.length ?? 0, "project", "projects"],
  [resume.skills?.length ?? 0, "skill group", "skill groups"],
  [resume.volunteer?.length ?? 0, "volunteer role", "volunteer roles"],
  [resume.certificates?.length ?? 0, "certificate", "certificates"],
  [resume.awards?.length ?? 0, "award", "awards"],
  [resume.publications?.length ?? 0, "publication", "publications"],
  [resume.languages?.length ?? 0, "language", "languages"],
  [resume.interests?.length ?? 0, "interest", "interests"],
  [resume.references?.length ?? 0, "reference", "references"],
];

const hasContact = ({ basics }: ResumeSchema) =>
  Boolean(basics.email?.trim() || basics.phone?.trim() || basics.url?.trim()) ||
  (basics.profiles?.length ?? 0) > 0;

/**
 * Whether text read from a PDF or DOCX holds anything beyond a stray line. A scan with a
 * watermark or page number parses into a "name" and nothing else; a real resume, however short,
 * has a way to reach the person or at least one entry.
 */
function hasResumeDetails(resume: ResumeSchema): boolean {
  return hasContact(resume) || sectionCounts(resume).some(([count]) => count > 0);
}

/** The resume with the company and the role of the jobs in `ids` the other way round. */
export const swapRoles = (resume: ResumeSchema, ids: readonly string[]): ResumeSchema => ({
  ...resume,
  work: resume.work?.map((job) =>
    ids.includes(job.id) ? { ...job, name: job.position, position: job.name } : job
  ),
});

/** What people expect on a resume that reading the file didn't find. Shown, never blocking. */
export type ImportGap = "name" | "contact" | "sections" | "work" | "jobNames";

export function findGaps(resume: ResumeSchema): ImportGap[] {
  const gaps: ImportGap[] = [];
  if (!resume.basics.name?.trim()) gaps.push("name");
  if (!hasContact(resume)) gaps.push("contact");
  if (!sectionCounts(resume).some(([count]) => count > 0)) gaps.push("sections");
  else if (!resume.work?.length) gaps.push("work");
  else if (resume.work.some((job) => !job.name && !job.position)) gaps.push("jobNames");
  return gaps;
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** One line per thing found, such as "3 jobs", in the order a resume reads. Empty sections left out. */
export function describeFound(resume: ResumeSchema): string[] {
  const bullets = [...(resume.work ?? []), ...(resume.volunteer ?? []), ...(resume.projects ?? [])]
    .map((entry) => entry.highlights?.length ?? 0)
    .reduce((sum, count) => sum + count, 0);
  const lines = sectionCounts(resume)
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => plural(count, one, many));
  if (bullets > 0) lines.push(plural(bullets, "bullet", "bullets"));
  return lines;
}
