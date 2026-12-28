// Fits, prints and exports resumes on the server, for the agent's commands and the web app. pdfmake's
// browser build runs in Node as is: it carries its own copy of pdfkit and reads fonts from a
// virtual file system, so the server build bundles it with Roboto and needs no files on disk.

import {
  type Application,
  buildPdfDocument,
  createPageMeasurer,
  DEFAULT_TEMPLATE_ID,
  exportJsonResumeDocument,
  type FitDensity,
  type FitResult,
  type FitStep,
  type FitTrailStep,
  fitApplication,
  fitResume,
  fitTrail,
  type InlineEntry,
  inlineEntries,
  type MeasurePages,
  normalizeResume,
  PDF_FONT_FAMILY,
  type PdfLayoutRuntime,
  printedResume,
  profileSectionOrder,
  ResumeExportValidationError,
  type ResumeSchema,
  type Rewording,
  readBlockAnchor,
  resolveApplication,
  type TemplateId,
  UNTIGHTENED,
  validateResumeForExport,
} from "@tailory/core";
import type { TDocumentDefinitions } from "pdfmake/interfaces";
import { plural } from "../lib/review";

interface PdfMake extends PdfLayoutRuntime {
  createPdf: (doc: TDocumentDefinitions) => { getBuffer: () => Promise<Uint8Array> };
  addVirtualFileSystem: (vfs: Record<string, string>) => void;
  addFonts: (fonts: Record<string, object>) => void;
}

let pdfMake: Promise<PdfMake> | null = null;

/**
 * A font file, as base64, without its ligatures: some PDF readers drop letters of a joined "fi"
 * ("fnance"). pdfmake can turn them off for a text, but then shapes each word again every time.
 */
const withoutLigatures = (base64: string) => {
  const file = Buffer.from(base64, "base64");
  // The feature list is in the GSUB table, whose place is in the directory after the file's header.
  const record = file.indexOf("GSUB");
  const table = file.readUInt32BE(record + 8);
  const features = table + file.readUInt16BE(table + 6);
  for (let index = 0; index < file.readUInt16BE(features); index++) {
    const tag = features + 2 + index * 6;
    if (file.toString("latin1", tag, tag + 4) === "liga") file.write("none", tag);
  }
  return file.toString("base64");
};

/** pdfmake with the fonts the templates use, loaded once per process. */
export function loadPdfMake(): Promise<PdfMake> {
  pdfMake ??= (async () => {
    const [pdfMakeModule, vfsModule] = await Promise.all([
      import("pdfmake/build/pdfmake.min"),
      import("pdfmake/build/vfs_fonts"),
    ]);
    const runtime = (pdfMakeModule.default ?? pdfMakeModule) as unknown as PdfMake;
    const files = (vfsModule.default ?? vfsModule) as unknown as Record<string, string>;
    runtime.addVirtualFileSystem(
      Object.fromEntries(
        Object.entries(files).map(([name, file]) => [name, withoutLigatures(file)])
      )
    );
    runtime.addFonts({
      [PDF_FONT_FAMILY]: {
        normal: "Roboto-Regular.ttf",
        bold: "Roboto-Medium.ttf",
        italics: "Roboto-Italic.ttf",
        bolditalics: "Roboto-MediumItalic.ttf",
      },
    });
    return runtime;
  })();
  return pdfMake;
}

const measurePages = createPageMeasurer(loadPdfMake);

/** How a resume falls on its page target, with a line an agent can act on. */
export interface PageResult {
  /** Pages the resume takes as it prints. */
  pagesNeeded: number;
  pageTarget: number | null;
  /** True when there is no target or the resume is within it. */
  fits: boolean;
  /** Spacing, margins or text were tightened to meet the target. */
  tightened: boolean;
  /** Roughly how many lines of body text run past the target. 0 when it fits. */
  linesOver: number;
  /** How much of the last page the content uses, from 0 to 1. */
  lastPageFill: number;
  /** How tight it prints: 0 to 1, with the body text size and narrowest margin. */
  density: FitDensity;
  /** Such as "1 page, fits" or "about 3 lines over 1 page". */
  message: string;
}

/** A resume as it will print, how it falls on its pages, and the step it is tightened to. */
export interface FittedResume {
  resume: ResumeSchema;
  template: TemplateId;
  page: PageResult;
  fit: FitResult;
}

export interface FittedApplicationResume extends FittedResume {
  /** Rewordings whose profile text has changed since they were made. They still print. */
  staleRewordings: Rewording[];
  sectionOrder: Application["sectionOrder"];
}

/** How the bare profile prints. It has no page target unless the caller gives one. */
export interface ProfileRenderOptions {
  template?: TemplateId;
  pageTarget?: number | null;
  autoFit?: boolean;
}

/** The page result in words: short, factual, and saying what the agent can change. */
export function describeFit(fit: FitResult, autoFit: boolean): string {
  const pages = plural(fit.pagesNeeded, "page");
  const target = fit.pageTarget;
  switch (fit.status) {
    case "none":
      return pages;
    case "fits":
      return `${pages}, fits`;
    case "tightened":
      return `${pages}, fits with tighter spacing`;
    case "over": {
      const over = `about ${plural(fit.linesOver, "line")} over ${plural(target ?? 0, "page")}`;
      return autoFit
        ? `${over} at the tightest; leave some lines out`
        : `${over}; tightening is off`;
    }
  }
}

function pageResult(fit: FitResult, autoFit: boolean): PageResult {
  return {
    pagesNeeded: fit.pagesNeeded,
    pageTarget: fit.pageTarget,
    fits: fit.status !== "over",
    tightened: fit.status === "tightened",
    linesOver: fit.linesOver,
    lastPageFill: fit.lastPageFill,
    density: fit.density,
    message: describeFit(fit, autoFit),
  };
}

/** An application's resume as it will print, fitted to the application's page target. */
export async function fitApplicationResult(
  profile: ResumeSchema,
  application: Application,
  measure: MeasurePages = measurePages
): Promise<FittedApplicationResume> {
  const fitted = await fitApplication(profile, application, measure);
  return {
    resume: fitted.resume,
    template: fitted.templateId,
    sectionOrder: fitted.sectionOrder,
    staleRewordings: fitted.staleRewordings,
    page: pageResult(fitted.fit, fitted.autoFit),
    fit: fitted.fit,
  };
}

/** The bare profile as it will print. */
export async function fitProfileResult(
  profile: ResumeSchema,
  options: ProfileRenderOptions = {}
): Promise<FittedResume> {
  const template = options.template ?? DEFAULT_TEMPLATE_ID;
  const autoFit = options.autoFit ?? false;
  const { resume } = resolveApplication(profile, { excluded: [], rewordings: [] });
  const fit = await fitResume(
    { resume, template, pageTarget: options.pageTarget ?? null, autoFit },
    measurePages
  );
  return { resume, template, page: pageResult(fit, autoFit), fit };
}

async function printPdf(
  resume: ResumeSchema,
  template: TemplateId,
  options: { step: FitStep; sectionOrder?: Application["sectionOrder"] }
): Promise<Uint8Array> {
  const validation = validateResumeForExport(resume);
  if (!validation.ok)
    throw new ResumeExportValidationError(validation.message ?? "Nothing to print.");
  const runtime = await loadPdfMake();
  const doc = buildPdfDocument(resume, template, {
    fitStep: options.step,
    sectionOrder: options.sectionOrder,
  });
  return runtime.createPdf(doc).getBuffer();
}

/**
 * The PDF of an application's resume, fitted as `fitApplicationResult` reports, or of the bare
 * profile when there is no application. Throws `ResumeExportValidationError` for a resume with
 * nothing to print.
 */
export async function renderPdf(
  profile: ResumeSchema,
  application: Application | null,
  options: ProfileRenderOptions = {}
): Promise<Uint8Array> {
  if (!application) {
    // Without a target there is nothing to fit, so skip the measure.
    if ((options.pageTarget ?? null) === null) {
      const { resume } = resolveApplication(profile, { excluded: [], rewordings: [] });
      return printPdf(resume, options.template ?? DEFAULT_TEMPLATE_ID, {
        step: UNTIGHTENED,
        sectionOrder: profileSectionOrder(profile),
      });
    }
    const fitted = await fitProfileResult(profile, options);
    return printPdf(fitted.resume, fitted.template, {
      step: fitted.fit.step,
      sectionOrder: profileSectionOrder(profile),
    });
  }
  return (await printApplication(profile, application)).pdf;
}

/**
 * An application's fit and its PDF from one measure, for the web app's preview. Each layout holds
 * the process up for a moment, so work that can wait gives a `pause` to take before each. Throws
 * `ResumeExportValidationError` for a resume with nothing to print.
 */
export async function printApplication(
  profile: ResumeSchema,
  application: Application,
  pause?: () => Promise<unknown>
): Promise<FittedApplicationResume & { pdf: Uint8Array }> {
  const fitted = await fitApplicationResult(profile, application, async (doc) => {
    await pause?.();
    return measurePages(doc);
  });
  await pause?.();
  const pdf = await printPdf(fitted.resume, fitted.template, {
    step: fitted.fit.step,
    sectionOrder: fitted.sectionOrder,
  });
  return { ...fitted, pdf };
}

/** The JSON Resume document of an application's resume, or of the bare profile. */
export function renderJsonResume(
  profile: ResumeSchema,
  application: Application | null
): Record<string, unknown> {
  const { resume } = application
    ? printedResume(profile, application)
    : resolveApplication(profile, { excluded: [], rewordings: [] });
  return exportJsonResumeDocument(resume);
}

/** Where one part of the resume starts on the printed page, in points from the page's top. */
export interface PreviewBlock {
  page: number;
  top: number;
  /** `basics` or a section key. */
  section: string;
  /** The entry's id, for a block inside one entry. */
  item?: string;
  /** The id of a bullet, or of a list that prints as a line, such as an entry's courses. */
  line?: string;
}

/** A resume printed for the editor's preview, with where each part of it starts. */
export interface PrintedPreview {
  /** The PDF, base64. */
  pdf: string;
  pages: number;
  /** Page size in points, and the margins (left, top, right, bottom). */
  pageSize: [number, number];
  margins: [number, number, number, number];
  /** Every block that prints part of the resume, in reading order. */
  blocks: PreviewBlock[];
  /** The entries that share their lines with others, such as skills: found by their text. */
  inline: InlineEntry[];
}

const A4: [number, number] = [595.28, 841.89];

/**
 * The bare profile printed as it downloads, in its own section order, for the section editor's
 * preview. Null until the profile has a name. The preview prints from the name on, before the
 * profile has enough to export, so filling in Basics shows the header taking shape.
 */
export async function printProfilePreview(profile: ResumeSchema): Promise<PrintedPreview | null> {
  const { resume } = resolveApplication(profile, { excluded: [], rewordings: [] });
  if (!normalizeResume(resume).basics.name) return null;
  return printPreview(
    buildPdfDocument(resume, DEFAULT_TEMPLATE_ID, { sectionOrder: profileSectionOrder(profile) }),
    resume
  );
}

/** An application's resume printed for the Tailor preview, and how it falls on its target. */
export interface TailoredPreview {
  /** Null when there is nothing to print. */
  preview: PrintedPreview | null;
  page: PageResult;
  /** It runs over with tightening off, and tightening would fit it. */
  canTighten: boolean;
}

/**
 * An application's resume printed as it downloads, fitted to its page target, with where each
 * part lands: the Tailor preview. Nothing is written.
 */
export async function printApplicationPreview(
  profile: ResumeSchema,
  application: Application
): Promise<TailoredPreview> {
  const fitted = await fitApplicationResult(profile, application);
  const { page } = fitted;
  if (!validateResumeForExport(fitted.resume).ok) {
    return { preview: null, page, canTighten: false };
  }
  const canTighten =
    !page.fits &&
    !application.autoFit &&
    !application.sent &&
    (await fitApplicationResult(profile, { ...application, autoFit: true })).page.fits;
  const doc = buildPdfDocument(fitted.resume, fitted.template, {
    fitStep: fitted.fit.step,
    sectionOrder: fitted.sectionOrder,
  });
  return { preview: await printPreview(doc, fitted.resume), page, canTighten };
}

/**
 * Each step from as designed towards the tightest, measured, until one fits the application's
 * page target (see core's `fitTrail`). The Tailor fit moment counts down through it.
 */
export async function applicationFitTrail(
  profile: ResumeSchema,
  application: Application
): Promise<FitTrailStep[]> {
  const { templateId: template, ...printed } = printedResume(profile, application);
  return fitTrail({ ...printed, template, autoFit: true }, measurePages);
}

async function printPreview(
  doc: TDocumentDefinitions,
  resume: ResumeSchema
): Promise<PrintedPreview> {
  // The measure lays out a copy first: pdfmake writes into the nodes it prints.
  const layout = await measurePages(doc);
  const pdf = await (await loadPdfMake()).createPdf(doc).getBuffer();
  const margins = doc.pageMargins;
  const blocks: PreviewBlock[] = [];
  for (const block of layout.blocks) {
    const anchor = readBlockAnchor(block.id);
    if (anchor) blocks.push({ page: block.page, top: block.top, ...anchor });
  }
  return {
    pdf: Buffer.from(pdf).toString("base64"),
    pages: layout.pageCount,
    pageSize: A4,
    margins:
      Array.isArray(margins) && margins.length === 4
        ? (margins as [number, number, number, number])
        : [40, 40, 40, 40],
    blocks,
    inline: inlineEntries(resume),
  };
}
