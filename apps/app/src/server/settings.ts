import { isUnstarted } from "../lib/profile";
import { type DataContext, listApplications } from "./data";
import { loadProfile } from "./profile-page";

/**
 * A fresh start: no applications, and nothing in the profile or waiting for review in it. The home
 * screen then shows the first-run screen instead of the board.
 */
export const isEmptyInstall = (ctx: Pick<DataContext, "db">) =>
  listApplications(ctx).length === 0 && isUnstarted(loadProfile(ctx));
