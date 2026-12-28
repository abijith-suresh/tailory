import { For } from "solid-js";

import { createGlide } from "../lib/motion";
import { Icon } from "./Icon";
import { isCurrent, SETTINGS, TABS } from "./nav";

// Links here always set aria-current. The router marks any link it finds unmarked whose address
// matches the page, which would make the wordmark "current" on the home screen.

function Wordmark() {
  return (
    <a class="app-header__brand" href="/" aria-label="Tailory, applications" aria-current="false">
      <svg viewBox="-1 0 22 22" aria-hidden="true">
        <path d="M1 2h18v5h-6v13H7V7H1z" />
      </svg>
      <span class="app-header__wordmark" translate="no">
        Tailory
      </span>
    </a>
  );
}

/** The gear's mark stands apart from the tabs', at the other end of the header. */
const atGear = (mark: Element) => mark.closest(".app-nav__settings") !== null;

export function AppHeader(props: { pathname: string }) {
  const current = (href: string) => (isCurrent(href, props.pathname) ? "page" : "false");
  let nav: HTMLElement | undefined;
  // The line slides between the tabs. It doesn't cross the window to the gear: that way it would
  // streak past the whole header, so there it fades across.
  createGlide(
    () => props.pathname,
    () => nav?.querySelector('[aria-current="page"] > .here'),
    (from, to) => !atGear(from) && !atGear(to)
  );
  return (
    <header class="app-header">
      <div class="app-header__bar">
        <Wordmark />
        <nav
          ref={(element) => {
            nav = element;
          }}
          class="app-nav"
          aria-label="Main"
        >
          <ul class="app-nav__list">
            <For each={TABS}>
              {(tab) => (
                <li>
                  <a class="app-nav__link" href={tab.href} aria-current={current(tab.href)}>
                    {tab.label}
                    <i class="here" />
                  </a>
                </li>
              )}
            </For>
          </ul>
          <a
            class="app-nav__link app-nav__settings"
            href={SETTINGS.href}
            aria-label={SETTINGS.label}
            title={SETTINGS.label}
            aria-current={current(SETTINGS.href)}
          >
            <Icon name="gear" />
            <i class="here" />
          </a>
        </nav>
      </div>
    </header>
  );
}
