import type { ResumeSchema } from "@tailory/core";

const filled = (value: unknown) => typeof value === "string" && value.trim() !== "";

/** Whether nothing is written in a profile: no field in the basics, and no entry in any section. */
export const isEmptyProfile = (resume: ResumeSchema) => {
  const { location, profiles, ...basics } = resume.basics;
  const { basics: _, sectionOrder: __, ...sections } = resume;
  return (
    !Object.values(basics).some(filled) &&
    !Object.values(location ?? {}).some(filled) &&
    !profiles?.length &&
    Object.values(sections).every((entries) => !Array.isArray(entries) || entries.length === 0)
  );
};
