import type { ResumeSchema } from "@tailory/core";

import type { ProfileState } from "../server/profile-page";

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

/** Whether there is no profile to lose. One an agent emptied is still the person's to put back. */
export const isUnstarted = ({ resume, review }: Pick<ProfileState, "resume" | "review">) =>
  isEmptyProfile(resume) && review.length === 0;
