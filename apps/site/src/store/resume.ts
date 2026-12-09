import {
  DEFAULT_RESUME_ACCENT_COLOR,
  DEFAULT_TEMPLATE_ID,
  EMPTY_RESUME,
  normalizeResume,
  type ResumeSchema,
  type SectionId,
  type TemplateId,
} from "@tailory/core";
import { createSignal, createStore } from "solid-js";
import type { ImportFeedback } from "@/lib/upload/import-resume";

// Deep clone to avoid sharing the same reference
const defaultResume: ResumeSchema = JSON.parse(JSON.stringify(EMPTY_RESUME));

export const [resume, setResume] = createStore<ResumeSchema>(defaultResume);

export const [selectedTemplate, setSelectedTemplate] =
  createSignal<TemplateId>(DEFAULT_TEMPLATE_ID);

export const [selectedAccentColor] = createSignal(DEFAULT_RESUME_ACCENT_COLOR);

export const [activeSection, setActiveSection] = createSignal<SectionId>("basics");

export const [exportError, setExportError] = createSignal("");

export const [importError, setImportError] = createSignal("");

export const [importFeedback, setImportFeedback] = createSignal<ImportFeedback | null>(null);

export const [draftStorageError, setDraftStorageError] = createSignal("");

export function loadResume(data: ResumeSchema) {
  setResume(() => normalizeResume(data));
}

/** Set while another tab is autosaving; holds the action that makes this tab save again. */
// The editor clears this when it unmounts, so it may be written from a cleanup.
export const [otherTabActive, setOtherTabActive] = createSignal<{ takeOver: () => void } | null>(
  null,
  { ownedWrite: true }
);
