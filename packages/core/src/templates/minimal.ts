import type { TDocumentDefinitions } from "pdfmake/interfaces";
import { applySectionOrder, scalePageMargins } from "../applications/section-order.ts";
import { renderPdfResumeModel } from "../export/pdf-renderer.ts";
import { contactItems } from "../export/template-helpers.ts";
import type { PdfTemplateOptions } from "../export/template-types.ts";
import { type ResumeDesignSettings, resolveResumeDesignSettings } from "../resume/design.ts";
import type { ResumeSchema } from "../types/resume.ts";
import type { ResumeRenderModel } from "./render-model.ts";
import { buildSections } from "./section-builders.ts";

const PAGE_MARGINS = [50, 50, 50, 50] as const;

export function buildMinimalRenderModel(
  resume: ResumeSchema,
  design: ResumeDesignSettings
): ResumeRenderModel {
  return {
    template: "minimal",
    design,
    pageMargins: [...PAGE_MARGINS],
    header: {
      name: resume.basics.name,
      label: resume.basics.label,
      contactItems: contactItems(resume.basics),
    },
    sections: buildSections(resume, {
      subtitleMode: "inline",
      // Sets a project's name apart from the link above it.
      spacerAfter: { projects: 4 },
    }),
  };
}

export function minimalTemplate(
  resume: ResumeSchema,
  options: PdfTemplateOptions = {}
): TDocumentDefinitions {
  const design = resolveResumeDesignSettings({
    template: "minimal",
    accentColor: options.accentColor,
  });

  return renderPdfResumeModel(
    scalePageMargins(
      applySectionOrder(buildMinimalRenderModel(resume, design), options.sectionOrder),
      options.marginScale
    )
  );
}
