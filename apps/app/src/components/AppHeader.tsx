import { For } from "solid-js";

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

export function AppHeader(props: { pathname: string }) {
  const current = (href: string) => (isCurrent(href, props.pathname) ? "page" : "false");
  return (
    <header class="app-header">
      <div class="app-header__bar">
        <Wordmark />
        <nav class="app-nav" aria-label="Main">
          <ul class="app-nav__list">
            <For each={TABS}>
              {(tab) => (
                <li>
                  <a class="app-nav__link" href={tab.href} aria-current={current(tab.href)}>
                    {tab.label}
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
          </a>
        </nav>
      </div>
    </header>
  );
}
