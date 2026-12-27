import type { ResumeSchema } from "@tailory/core";

import type { ProfileState } from "../server/profile-page";
import { linkProblem } from "./link-site";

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

type Linked = { id: string; url?: string };

/**
 * `resume` as it can be stored: a link that isn't a web address yet stays the one `saved` has, which
 * storing what is typed would clear.
 */
export const withSavedLinks = (resume: ResumeSchema, saved: ResumeSchema): ResumeSchema => {
  const isWrong = ({ url }: { url?: string }) => linkProblem(url ?? "") !== undefined;
  const { basics, ...rest } = resume;
  const sections = Object.entries(rest).map(([key, items]) => {
    const was = saved[key as keyof typeof rest] as Linked[] | undefined;
    const kept = (items as Linked[] | undefined)?.map((item) =>
      isWrong(item) ? { ...item, url: was?.find(({ id }) => id === item.id)?.url ?? "" } : item
    );
    return [key, kept];
  });
  return {
    ...Object.fromEntries(sections),
    basics: {
      ...basics,
      url: isWrong(basics) ? saved.basics.url : basics.url,
      // A link's network is read from its address, so the two stay together.
      profiles: basics.profiles?.map((link) =>
        isWrong(link)
          ? (saved.basics.profiles?.find(({ id }) => id === link.id) ?? { ...link, url: "" })
          : link
      ),
    },
  };
};
