import "./styles/index.css";

import { Link, Meta, Title } from "@solidjs/meta";
import { createRouter, useLocation } from "@solidjs/router";
import type { JSX } from "@solidjs/web";
import { createEffect, lazy, onSettled } from "solid-js";

import { AppHeader } from "./components/AppHeader";
import { Toaster } from "./components/Toaster";
import { keepPresence } from "./lib/presence";
import { syncThemeColor, themeColor } from "./lib/theme";
import { clearToasts } from "./lib/toast";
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
 * The frame around every page. Pages swap at once, with no transition between them: a toast or
 * an open menu belongs to the page it came from and goes with it.
 */
function Shell(props: { children?: JSX.Element }) {
  const location = useLocation();

  // Runs in the browser only: the server can't know the pinned theme.
  onSettled(() => {
    syncThemeColor();
    return keepPresence();
  });

  createEffect(
    () => location.pathname,
    (_pathname, previous) => {
      if (previous !== undefined) clearToasts();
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
      <AppHeader pathname={location.pathname} />
      <main id="main" class="app-main page-x" tabindex="-1">
        {props.children}
      </main>
      <Toaster />
    </>
  );
}

export default function App() {
  return <Router>{(props) => <Shell>{props.children}</Shell>}</Router>;
}
