import { isEmptyProfile } from "../lib/profile";
import { type DataContext, getProfile, listApplications } from "./data";

/**
 * A fresh start: no applications, and a profile that was never saved or holds nothing. The home
 * screen then shows the first-run screen instead of the board.
 */
export const isEmptyInstall = (ctx: Pick<DataContext, "db">) => {
  if (listApplications(ctx).length > 0) return false;
  const profile = getProfile(ctx);
  return profile.updatedAt === null || isEmptyProfile(profile.resume);
};
