import type { TDocumentDefinitions } from "pdfmake/interfaces";
import { applySectionOrder, scalePageMargins } from "../applications/section-order.ts";
import { renderPdfResumeModel } from "../export/pdf-renderer.ts";
import { contactItems } from "../export/template-helpers.ts";
import type { PdfTemplateOptions } from "../export/template-types.ts";
import { type ResumeDesignSettings, resolveResumeDesignSettings } from "../resume/design.ts";
import type { ResumeSchema } from "../types/resume.ts";
import type { ResumeRenderModel } from "./render-model.ts";
import { buildSections } from "./section-builders.ts";

// Compact template (id "compact-ats", kept for saved drafts): single column, dense layout.
// No tables, no images, standard fonts.

const PAGE_MARGINS = [36, 36, 36, 36] as const;

export function buildCompactAtsRenderModel(
  resume: ResumeSchema,
  design: ResumeDesignSettings
): ResumeRenderModel {
  const { label } = resume.basics;

  return {
    template: "compact-ats",
    design,
    pageMargins: [...PAGE_MARGINS],
    header: {
      name: resume.basics.name,
      dividerAfter: true,
      // The headline leads the contact line, to save a line.
      contactItems: [...(label ? [{ text: label }] : []), ...contactItems(resume.basics)],
    },
    sections: buildSections(resume, {
      titles: {
        work: "Professional Experience",
        volunteer: "Volunteer Experience",
        skills: "Technical Skills",
      },
      subtitleMode: "stacked",
      dividers: true,
      // Sets a project's name apart from the link above it.
      spacerAfter: { projects: 4 },
    }),
  };
}

export function compactAtsTemplate(
  resume: ResumeSchema,
  options: PdfTemplateOptions = {}
): TDocumentDefinitions {
  const design = resolveResumeDesignSettings({
    template: "compact-ats",
    accentColor: options.accentColor,
  });

  return renderPdfResumeModel(
    scalePageMargins(
      applySectionOrder(buildCompactAtsRenderModel(resume, design), options.sectionOrder),
      options.marginScale
    )
  );
}
