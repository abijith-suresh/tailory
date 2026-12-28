import type { PdfMargin, ResumeDesignSettings } from "../resume/design.ts";
import type { ResumeSectionKey } from "../types/application.ts";
import type { TemplateId } from "../types/template.ts";

/** Text that prints, and where it leads when clicked. */
export interface ResumeLink {
  link?: string;
  text: string;
}

export interface ResumeHeaderModel {
  contactItems?: ResumeLink[];
  dividerAfter?: boolean;
  label?: string;
  name: string;
}

/** A line under an entry, and the profile's id for it: a bullet, or a list such as its courses. */
export interface ResumeLineModel {
  text: string;
  lineId?: string;
}

export interface ResumeEntryModel {
  body?: string;
  /** The profile entry this prints, so the preview can find it on the page. */
  itemId?: string;
  bullets?: ResumeLineModel[];
  details?: ResumeLineModel[];
  /** An address printed under the entry. */
  address?: ResumeLink;
  meta?: string;
  spacerAfter?: number;
  subtitle?: string;
  subtitleMode?: "inline" | "stacked";
  title: string;
  /** Where the title leads when clicked. */
  titleLink?: string;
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
