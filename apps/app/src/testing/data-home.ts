/**
 * The environment that keeps a `tailory` process in `home`, away from the person's own data: Linux
 * reads the first, macOS the second and Windows the last. It is for that process only, as Playwright
 * finds its browsers in the real home folder.
 */
export const dataIn = (home: string) => ({
  XDG_DATA_HOME: home,
  HOME: home,
  LOCALAPPDATA: home,
});
