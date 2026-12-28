/** The app's main navigation, in order: the two tabs, and Settings behind the gear. */
export const TABS = [
  { href: "/", label: "Applications" },
  { href: "/profile", label: "Profile" },
] as const;

export const SETTINGS = { href: "/settings", label: "Settings" } as const;

/**
 * Whether a nav item is the current section. Applications is the home screen, so it also owns the
 * pages under /applications.
 */
export const isCurrent = (href: string, pathname: string) => {
  if (href === "/") return pathname === "/" || pathname.startsWith("/applications/");
  return pathname === href || pathname.startsWith(`${href}/`);
};
