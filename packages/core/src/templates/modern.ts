import type { TDocumentDefinitions } from "pdfmake/interfaces";
import { applySectionOrder, scalePageMargins } from "../applications/section-order.ts";
import { renderPdfResumeModel } from "../export/pdf-renderer.ts";
import { contactItems } from "../export/template-helpers.ts";
import type { PdfTemplateOptions } from "../export/template-types.ts";
import { type ResumeDesignSettings, resolveResumeDesignSettings } from "../resume/design.ts";
import type { ResumeSchema } from "../types/resume.ts";
import type { ResumeRenderModel } from "./render-model.ts";
import { buildSections } from "./section-builders.ts";

const PAGE_MARGINS = [45, 45, 45, 45] as const;

export function buildModernRenderModel(
  resume: ResumeSchema,
  design: ResumeDesignSettings
): ResumeRenderModel {
  return {
    template: "modern",
    design,
    pageMargins: [...PAGE_MARGINS],
    header: {
      name: resume.basics.name,
      label: resume.basics.label,
      contactItems: contactItems(resume.basics),
    },
    sections: buildSections(resume, {
      subtitleMode: "stacked",
      groupSeparator: " | ",
      spacerAfter: {
        work: 6,
        volunteer: 6,
        education: 4,
        awards: 4,
        publications: 4,
        projects: 4,
        references: 4,
      },
    }),
  };
}

export function modernTemplate(
  resume: ResumeSchema,
  options: PdfTemplateOptions = {}
): TDocumentDefinitions {
  const design = resolveResumeDesignSettings({
    template: "modern",
    accentColor: options.accentColor,
  });

  return renderPdfResumeModel(
    scalePageMargins(
      applySectionOrder(buildModernRenderModel(resume, design), options.sectionOrder),
      options.marginScale
    )
  );
}
