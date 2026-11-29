import type { TDocumentDefinitions } from "pdfmake/interfaces";
import { type ResolvedApplication, resolveApplication } from "../applications/resolve.ts";
import { buildPdfDocument } from "../export/pdf-document.ts";
import type { Application, ResumeSectionKey } from "../types/application.ts";
import type { ResumeSchema } from "../types/resume.ts";
import type { TemplateId } from "../types/template.ts";
import type { MeasurePages, PageLayout } from "./measure.ts";
import { type FitStep, fitSteps, stepDensity } from "./steps.ts";

/** Roboto's line height as pdfmake sets it, per point of font size. */
export const ROBOTO_LINE_HEIGHT = 2400 / 2048;

export interface FitInput {
  resume: ResumeSchema;
  template: TemplateId;
  accentColor?: string;
  sectionOrder?: readonly ResumeSectionKey[];
  pageTarget: number | null;
  autoFit: boolean;
}

/**
 * - `none`: no target, so only the page count matters.
 * - `fits`: on target as designed.
 * - `tightened`: on target after tightening.
 * - `over`: past the target, tightened as far as allowed or not at all.
 */
export type FitStatus = "none" | "fits" | "tightened" | "over";

/** How tight the printed page is: the step it is at, and what that means on paper. */
export interface FitDensity {
  /** From 0, the template as designed, to 1, the tightest it may go. */
  level: number;
  /** Body text size, in points. Never below MIN_BODY_TEXT_PT. */
  bodyPt: number;
  /** The narrowest page margin, in millimetres. Never below MIN_PAGE_MARGIN_MM. */
  marginMm: number;
}

export interface FitResult {
  status: FitStatus;
  /** Index into the template's steps; 0 is untightened. */
  stepIndex: number;
  step: FitStep;
  density: FitDensity;
  /** Pages the resume takes as it prints, at this density. */
  pagesNeeded: number;
  pageTarget: number | null;
  /** Roughly how many lines of body text run past the target. 0 unless over. */
  linesOver: number;
  /** How much of the last page the content uses, from 0 to 1. */
  lastPageFill: number;
  /** For each page after the first, the block it starts with. */
  pageStarts: PageLayout["pageStarts"];
}

/** The size of body text in a document, in points. */
function bodyFontSize(doc: TDocumentDefinitions): number {
  return doc.styles?.body?.fontSize ?? doc.defaultStyle?.fontSize ?? 10;
}

/** The height of one line of body text in a document, in points. */
function bodyLineHeight(doc: TDocumentDefinitions): number {
  const lineHeight = doc.styles?.body?.lineHeight ?? doc.defaultStyle?.lineHeight ?? 1;
  return bodyFontSize(doc) * lineHeight * ROBOTO_LINE_HEIGHT;
}

const MM_PER_POINT = 25.4 / 72;

/** The narrowest page margin of a document, in millimetres. */
function narrowestMarginMm(doc: TDocumentDefinitions): number {
  const margins = doc.pageMargins;
  const points =
    typeof margins === "number" ? margins : Array.isArray(margins) ? Math.min(...margins) : 0;
  return Math.round(points * MM_PER_POINT * 10) / 10;
}

/** The document a fit input gives at one step. */
export function fitDocument(input: FitInput, step: FitStep): TDocumentDefinitions {
  return buildPdfDocument(input.resume, input.template, {
    accentColor: input.accentColor,
    sectionOrder: input.sectionOrder,
    fitStep: step,
  });
}

/**
 * Finds the least tightening that brings a resume within its page target: with tightening on,
 * always the smallest density that fits. Without a target, or with tightening off, it only
 * measures. When even the tightest step runs over, that step is kept and the overflow reported.
 * Content is never dropped.
 *
 * Pages never grow as a step tightens, so the search halves the steps between the first that
 * fits and the last that doesn't: a handful of layouts at most.
 */
export async function fitResume(input: FitInput, measure: MeasurePages): Promise<FitResult> {
  const steps = fitSteps(input.template);
  const target = input.pageTarget;
  const layouts = new Map<number, PageLayout>();
  const layoutAt = async (index: number) => {
    let layout = layouts.get(index);
    if (!layout) {
      layout = await measure(fitDocument(input, steps[index] as FitStep));
      layouts.set(index, layout);
    }
    return layout;
  };
  const fits = async (index: number) =>
    target !== null && (await layoutAt(index)).pageCount <= target;

  const result = async (status: FitStatus, stepIndex: number): Promise<FitResult> => {
    const layout = await layoutAt(stepIndex);
    const step = steps[stepIndex] as FitStep;
    const doc = fitDocument(input, step);
    const linesOver =
      status === "over" && target !== null
        ? Math.max(1, Math.ceil(layout.heightPast(target) / bodyLineHeight(doc)))
        : 0;
    return {
      status,
      stepIndex,
      step,
      density: {
        level: stepDensity(input.template, stepIndex),
        bodyPt: bodyFontSize(doc),
        marginMm: narrowestMarginMm(doc),
      },
      pagesNeeded: layout.pageCount,
      pageTarget: target,
      linesOver,
      lastPageFill: layout.lastPageFill,
      pageStarts: layout.pageStarts,
    };
  };

  if (target === null) return result("none", 0);
  if (await fits(0)) return result("fits", 0);
  const tightest = steps.length - 1;
  if (!input.autoFit) return result("over", 0);
  if (!(await fits(tightest))) return result("over", tightest);

  let low = 1;
  let high = tightest;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (await fits(middle)) high = middle;
    else low = middle + 1;
  }
  return result("tightened", high);
}

/** One step on the way to a fit: how far it tightens, and how much still runs over. */
export interface FitTrailStep {
  stepIndex: number;
  /** From 0, as designed, to 1, the tightest. */
  level: number;
  pagesNeeded: number;
  /** Roughly how many lines of body text run past the target. 0 once it fits. */
  linesOver: number;
}

/**
 * Every step from the template as designed towards its tightest, measured, until one fits the
 * page target: what the fit moment counts down through. It ends at the first step that fits, or
 * at the tightest when none does. Empty without a target. Each step is a real layout, so this
 * costs one measure per step; call it when the person asks for a fit, not on every edit.
 */
export async function fitTrail(input: FitInput, measure: MeasurePages): Promise<FitTrailStep[]> {
  const target = input.pageTarget;
  if (target === null) return [];
  const steps = fitSteps(input.template);
  const trail: FitTrailStep[] = [];
  for (const [index, step] of steps.entries()) {
    const doc = fitDocument(input, step);
    const layout = await measure(doc);
    const over = layout.pageCount > target;
    trail.push({
      stepIndex: index,
      level: stepDensity(input.template, index),
      pagesNeeded: layout.pageCount,
      linesOver: over ? Math.max(1, Math.ceil(layout.heightPast(target) / bodyLineHeight(doc))) : 0,
    });
    if (!over) break;
  }
  return trail;
}

/** An application's resume as it will print, and how it falls on its page target. */
export interface FittedApplication extends ResolvedApplication {
  fit: FitResult;
}

/**
 * Resolves an application against the profile and fits the result to the application's page
 * target, with its template and section order.
 */
export async function fitApplication(
  profile: ResumeSchema,
  application: Application,
  measure: MeasurePages,
  options: { accentColor?: string } = {}
): Promise<FittedApplication> {
  const resolved = resolveApplication(profile, application);
  const fit = await fitResume(
    {
      resume: resolved.resume,
      template: application.templateId,
      accentColor: options.accentColor,
      sectionOrder: application.sectionOrder,
      pageTarget: application.pageTarget,
      autoFit: application.autoFit,
    },
    measure
  );
  return { ...resolved, fit };
}
