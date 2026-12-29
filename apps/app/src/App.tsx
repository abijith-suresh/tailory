import "./styles/index.css";

import { Link, Meta, Title } from "@solidjs/meta";
import { createRouter, useBeforeLeave, useLocation } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { createEffect, Errored, Loading, latest, lazy, onSettled, untrack } from "solid-js";

import { AppHeader } from "./components/AppHeader";
import { PageProblem } from "./components/PageProblem";
import { PageSkeleton } from "./components/Skeleton";
import { Toaster } from "./components/Toaster";
import { keepUp, outdated } from "./lib/live";
import { leavingPage } from "./lib/motion";
import { leaves } from "./lib/place";
import { followTheme, themeColor } from "./lib/theme";
import { clearToasts, toast } from "./lib/toast";
import { refusal, saveAll, unsaved } from "./lib/unsaved";
import Application from "./routes/Application";
import Home from "./routes/Home";
import NotFound from "./routes/NotFound";
import Profile from "./routes/Profile";
import Settings from "./routes/Settings";
import Tailor from "./routes/Tailor";

const Router = createRouter({
  routes: [
    { path: "/", component: Home },
    { path: "/applications/:id", component: Application },
    { path: "/applications/:id/tailor", component: Tailor },
    { path: "/profile", component: Profile },
    {
      // `page` is an old address: Settings had three pages.
      path: "/settings/:page?",
      component: Settings,
      matchFilters: { page: ["general", "agents", "data"] },
    },
    // Design review page for the shared components; left out of production builds.
    ...(import.meta.env.DEV
      ? [{ path: "/dev/components", component: lazy(() => import("./routes/Components")) }]
      : []),
    { path: "*404", component: NotFound },
  ],
});

/**
 * What is around every page: the header, and the region under it. The old page stays until the new
 * one has its data, which then fades in (see `arrive`); nothing waits for an animation. That takes
 * one `Loading` for them all: a page with its own would show a skeleton first, which is an empty
 * page for a moment. A toast or an open menu belongs to the page it came from and goes with it.
 */
function Shell(props: { children?: JSX.Element }) {
  const location = useLocation();

  // Runs in the browser only: the server can't know the pinned theme.
  onSettled(() => {
    const stops = [followTheme(), keepUp()];
    const onUnload = (event: BeforeUnloadEvent) => {
      if (unsaved()) event.preventDefault();
    };
    const onHidden = () => {
      if (document.hidden) void saveAll();
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("visibilitychange", onHidden);
      for (const stop of stops) stop();
    };
  });

  // The next page waits until this one is saved. When it can't be, this one stays, and has said so.
  // What Tailory refuses can never be saved, so then the person may leave without it.
  useBeforeLeave((leave) => {
    leavingPage();
    leaves(leave.from.pathname, typeof leave.to === "number");
    // On Back and Forward the address has changed already, and `to` is only how far.
    const { pathname } =
      typeof leave.to === "number" ? window.location : new URL(leave.to, window.location.href);
    if (pathname === leave.from.pathname || !unsaved()) return;
    leave.preventDefault();
    void saveAll().then(() => {
      if (!unsaved()) return leave.retry(true);
      const reason = refusal();
      if (reason === null) return;
      toast(reason, {
        tone: "error",
        action: { label: "Leave without saving", run: () => leave.retry(true) },
      });
    });
  });

  createEffect(
    () => location.pathname,
    (_pathname, previous) => {
      if (previous === undefined) return;
      if (untrack(outdated)) window.location.reload();
      clearToasts();
    }
  );

  return (
    <>
      <Title>Tailory</Title>
      {/* Both follow a pinned theme, so the browser bar matches the page. */}
      <Meta
        name="theme-color"
        media="(prefers-color-scheme: light)"
        content={themeColor("light")}
      />
      <Meta name="theme-color" media="(prefers-color-scheme: dark)" content={themeColor("dark")} />
      <Link rel="icon" type="image/svg+xml" href="/favicon.svg" />
      {/* The router takes in-page links over, so the skip link moves focus itself. */}
      {/* biome-ignore lint/a11y/useValidAnchor: a real in-page link; the click only adds focus */}
      <a
        class="skip-link"
        href="#main"
        aria-current="false"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main")?.focus();
        }}
      >
        Skip to content
      </a>
      {/* Where the person is going, so its mark moves on the click. */}
      <AppHeader pathname={latest(() => location.pathname)} />
      <main id="main" class="app-main" tabindex="-1">
        <Errored fallback={(error, retry) => <PageProblem error={error()} retry={retry} />}>
          <Loading fallback={<PageSkeleton pathname={location.pathname} />}>
            {props.children}
          </Loading>
        </Errored>
      </main>
      <Toaster />
    </>
  );
}

export default function App() {
  return <Router>{(props) => <Shell>{props.children}</Shell>}</Router>;
}
