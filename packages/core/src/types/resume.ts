// JSON Resume schema — https://jsonresume.org/schema/
// Extended with additional fields for Tailory

import type { ResumeSectionKey } from "./application.ts";

export type { TemplateId } from "./template.ts";

export interface ResumeLocation {
  address?: string;
  postalCode?: string;
  city?: string;
  countryCode?: string;
  region?: string;
}

/** A link to the person elsewhere. The id lets an application leave one link out. */
export interface ResumeProfile {
  id: string;
  network: string;
  username: string;
  url: string;
}

export interface ResumeBasics {
  name: string;
  label?: string;
  image?: string;
  email?: string;
  phone?: string;
  url?: string;
  summary?: string;
  location?: ResumeLocation;
  profiles?: ResumeProfile[];
}

/** One bullet under a work, volunteer, or project entry. The id lets applications refer to it. */
export interface ResumeHighlight {
  id: string;
  text: string;
}

export interface ResumeWork {
  id: string;
  name: string;
  position: string;
  location?: string;
  /** What the company is, such as "Series B fintech". `summary` is the person's part in it. */
  description?: string;
  url?: string;
  startDate?: string;
  endDate?: string;
  summary?: string;
  highlights?: ResumeHighlight[];
}

export interface ResumeVolunteer {
  id: string;
  organization: string;
  position: string;
  url?: string;
  startDate?: string;
  endDate?: string;
  summary?: string;
  highlights?: ResumeHighlight[];
}

export interface ResumeEducation {
  id: string;
  institution: string;
  url?: string;
  area?: string;
  studyType?: string;
  startDate?: string;
  endDate?: string;
  score?: string;
  courses?: string[];
}

export interface ResumeAward {
  id: string;
  title: string;
  date?: string;
  awarder?: string;
  summary?: string;
}

export interface ResumeCertificate {
  id: string;
  name: string;
  date?: string;
  issuer?: string;
  url?: string;
}

export interface ResumePublication {
  id: string;
  name: string;
  publisher?: string;
  releaseDate?: string;
  url?: string;
  summary?: string;
}

export interface ResumeSkill {
  id: string;
  name: string;
  level?: string;
  keywords?: string[];
}

export interface ResumeLanguage {
  id: string;
  language: string;
  fluency?: string;
}

export interface ResumeInterest {
  id: string;
  name: string;
  keywords?: string[];
}

export interface ResumeReference {
  id: string;
  name: string;
  reference?: string;
}

export interface ResumeProject {
  id: string;
  name: string;
  description?: string;
  highlights?: ResumeHighlight[];
  keywords?: string[];
  startDate?: string;
  endDate?: string;
  url?: string;
  roles?: string[];
  entity?: string;
  type?: string;
}

export interface ResumeSchema {
  basics: ResumeBasics;
  work?: ResumeWork[];
  volunteer?: ResumeVolunteer[];
  education?: ResumeEducation[];
  awards?: ResumeAward[];
  certificates?: ResumeCertificate[];
  publications?: ResumePublication[];
  skills?: ResumeSkill[];
  languages?: ResumeLanguage[];
  interests?: ResumeInterest[];
  references?: ResumeReference[];
  projects?: ResumeProject[];
  /**
   * Tailory's own: the order the profile prints its sections in, which new applications start
   * from. Not part of JSON Resume; the export leaves it out.
   */
  sectionOrder?: ResumeSectionKey[];
}

export type SectionId =
  | "basics"
  | "summary"
  | "work"
  | "education"
  | "skills"
  | "languages"
  | "interests"
  | "references"
  | "projects"
  | "certs"
  | "volunteer"
  | "awards"
  | "publications";

export const EMPTY_RESUME: ResumeSchema = {
  basics: {
    name: "",
    label: "",
    email: "",
    phone: "",
    url: "",
    summary: "",
    location: {
      city: "",
      region: "",
      countryCode: "",
    },
    profiles: [],
  },
  work: [],
  volunteer: [],
  education: [],
  awards: [],
  certificates: [],
  publications: [],
  skills: [],
  languages: [],
  interests: [],
  references: [],
  projects: [],
};
