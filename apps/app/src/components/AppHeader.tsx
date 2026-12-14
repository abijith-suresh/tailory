import { For } from "solid-js";

import { isCurrent, NAV_ITEMS } from "./nav";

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
  return (
    <header class="app-header">
      <div class="app-header__bar page-x">
        <Wordmark />
        <nav class="app-nav" aria-label="Main">
          <ul class="app-nav__list">
            <For each={NAV_ITEMS}>
              {(item) => (
                <li>
                  <a
                    class="app-nav__link"
                    href={item.href}
                    aria-current={isCurrent(item.href, props.pathname) ? "page" : "false"}
                  >
                    <span class="app-nav__long">{item.label}</span>
                    {/* Only one of the two shows, so the name is always the visible word. */}
                    <span class="app-nav__short">{item.short}</span>
                  </a>
                </li>
              )}
            </For>
          </ul>
        </nav>
      </div>
    </header>
  );
}
