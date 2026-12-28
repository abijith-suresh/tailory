import {
  formatDisplayUrl,
  formatInterestsText,
  formatLanguagesText,
  formatSkillsText,
  joinDefined,
  toClickableHref,
} from "../export/template-helpers.ts";
import { formatDateRange } from "../resume/dates.ts";
import type { ResumeSectionKey } from "../types/application.ts";
import type { ResumeHighlight, ResumeSchema } from "../types/resume.ts";

import type { ResumeEntryModel, ResumeLineModel, ResumeSectionModel } from "./render-model.ts";

// What a resume prints, for every template: the sections, their order, and each field of each
// entry. A template only says how they look.

// Printed headings. A change here, or in a template's own titles, also reaches resumes already
// sent, which must stay as they were sent.
const TITLES: Record<ResumeSectionKey, string> = {
  summary: "Summary",
  work: "Experience",
  volunteer: "Volunteer",
  education: "Education",
  awards: "Awards",
  publications: "Publications",
  skills: "Skills",
  languages: "Languages",
  interests: "Interests",
  projects: "Projects",
  references: "References",
  certificates: "Certifications",
};

export interface SectionStyle {
  /** Headings that differ from the usual ones. */
  titles?: Partial<Record<ResumeSectionKey, string>>;
  subtitleMode: "inline" | "stacked";
  /** Space between the entries of a section. */
  spacerAfter?: Partial<Record<ResumeSectionKey, number>>;
  /** Rules off every section but the last. */
  dividers?: boolean;
}

type Printed = Omit<ResumeEntryModel, "address" | "itemId" | "titleLink"> & {
  url?: string;
  /** Prints the address too, for work whose address is worth having on paper. */
  showUrl?: boolean;
};

/**
 * The title leads to the entry's address. The address prints under the entry when the section asks
 * for it, or when it would otherwise be lost: no title to sit on, or nothing to click through to.
 */
function withLink({ url, showUrl, ...entry }: Printed): ResumeEntryModel {
  const link = toClickableHref(url);
  const text = formatDisplayUrl(url);
  const lost = !link || !entry.title;
  return {
    ...entry,
    ...(entry.title && link && { titleLink: link }),
    ...(text && (showUrl || lost) && { address: { text, ...(link && { link }) } }),
  };
}

const bullets = (highlights?: ResumeHighlight[]) =>
  highlights?.map(({ id, text }): ResumeLineModel => ({ text, ...(id && { lineId: id }) }));

/** A list that prints as one line, by the id `listLines` gives it. */
const listed = (entry: { id: string }, field: string, text: string): ResumeLineModel => ({
  text,
  ...(entry.id && { lineId: `${entry.id}:${field}` }),
});

/** A number, or one out of another, is a grade point average; anything else is a grade. */
const gradeLine = (score: string) =>
  `${/^\s*\d+([.,]\d+)?(\s*\/\s*\d+([.,]\d+)?)?\s*$/.test(score) ? "GPA" : "Grade"}: ${score}`;

export function buildSections(resume: ResumeSchema, style: SectionStyle): ResumeSectionModel[] {
  const { subtitleMode } = style;
  const heading = (id: ResumeSectionKey) => ({
    id,
    title: style.titles?.[id] ?? TITLES[id],
    dividerAfter: style.dividers && id !== "certificates",
  });

  const text = (id: ResumeSectionKey, value: string | undefined): ResumeSectionModel | null =>
    value ? { ...heading(id), kind: "text", text: value } : null;

  const entries = <T extends { id: string }>(
    id: ResumeSectionKey,
    list: T[] | undefined,
    print: (entry: T) => Printed
  ): ResumeSectionModel | null =>
    list?.length
      ? {
          ...heading(id),
          kind: "entries",
          entries: list.map((entry, index) => ({
            ...withLink({ ...print(entry), subtitleMode }),
            ...(index < list.length - 1 && { spacerAfter: style.spacerAfter?.[id] }),
            ...(entry.id && { itemId: entry.id }),
          })),
        }
      : null;

  return [
    text("summary", resume.basics.summary),
    entries("work", resume.work, (job) => ({
      title: job.name,
      url: job.url,
      subtitle: joinDefined([job.position, job.location], " · "),
      meta: formatDateRange(job.startDate, job.endDate),
      body: joinDefined([job.description, job.summary], "\n"),
      bullets: bullets(job.highlights),
    })),
    entries("volunteer", resume.volunteer, (role) => ({
      title: role.organization,
      url: role.url,
      subtitle: role.position,
      meta: formatDateRange(role.startDate, role.endDate),
      body: role.summary,
      bullets: bullets(role.highlights),
    })),
    entries("education", resume.education, (school) => ({
      title: school.institution,
      url: school.url,
      subtitle: joinDefined([school.studyType, school.area], ", "),
      meta: formatDateRange(school.startDate, school.endDate),
      details: [
        ...(school.score ? [{ text: gradeLine(school.score) }] : []),
        ...(school.courses?.length
          ? [listed(school, "courses", `Courses: ${school.courses.join(", ")}`)]
          : []),
      ],
    })),
    entries("awards", resume.awards, (award) => ({
      title: award.title,
      subtitle: award.awarder,
      meta: formatDateRange(award.date),
      body: award.summary,
    })),
    entries("publications", resume.publications, (publication) => ({
      title: publication.name,
      url: publication.url,
      showUrl: true,
      subtitle: publication.publisher,
      meta: formatDateRange(publication.releaseDate),
      body: publication.summary,
    })),
    text("skills", formatSkillsText(resume.skills)),
    text("languages", formatLanguagesText(resume.languages)),
    text("interests", formatInterestsText(resume.interests)),
    entries("projects", resume.projects, (project) => ({
      title: project.name,
      url: project.url,
      showUrl: true,
      subtitle: joinDefined([project.roles?.join(", "), project.entity, project.type], " · "),
      meta: formatDateRange(project.startDate, project.endDate),
      body: project.description,
      details: project.keywords?.length
        ? [listed(project, "keywords", project.keywords.join(", "))]
        : [],
      bullets: bullets(project.highlights),
    })),
    entries("references", resume.references, (reference) => ({
      title: reference.name,
      body: reference.reference,
    })),
    entries("certificates", resume.certificates, (certificate) => ({
      title: certificate.name,
      url: certificate.url,
      subtitle: certificate.issuer,
      meta: formatDateRange(certificate.date),
    })),
  ].filter((section) => section !== null);
}
