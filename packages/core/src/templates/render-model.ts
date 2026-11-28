import type { PdfMargin, ResumeDesignSettings } from "../resume/design.ts";
import type { ResumeSectionKey } from "../types/application.ts";
import type { TemplateId } from "../types/template.ts";

export interface ResumeContactItem {
  link?: string;
  text: string;
}

export interface ResumeHeaderModel {
  contactItems?: ResumeContactItem[];
  contactLine?: string;
  contactSeparator?: string;
  dividerAfter?: boolean;
  label?: string;
  name: string;
  urlLine?: string;
}

export interface ResumeEntryModel {
  body?: string;
  /** The profile entry this prints, so the preview can find it on the page. */
  itemId?: string;
  bullets?: string[];
  details?: string[];
  link?: string;
  meta?: string;
  spacerAfter?: number;
  subtitle?: string;
  subtitleMode?: "inline" | "stacked";
  title: string;
}

export interface ResumeSectionModel {
  dividerAfter?: boolean;
  entries?: ResumeEntryModel[];
  id: ResumeSectionKey;
  kind: "text" | "entries";
  text?: string;
  title: string;
}

export interface ResumeRenderModel {
  design: ResumeDesignSettings;
  header: ResumeHeaderModel;
  pageMargins: PdfMargin;
  sections: ResumeSectionModel[];
  template: TemplateId;
}
