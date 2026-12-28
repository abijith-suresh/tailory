import { createMemo, Show } from "solid-js";

import { Segmented } from "../../components/Segmented";
import { stopped } from "../../lib/live";
import { setTheme, theme } from "../../lib/theme";
import { getVersion } from "../../server/settings-functions";

const OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

export default function General() {
  // Asked again once a stopped Tailory is back. Until then the rest of the page stays as it is.
  const version = createMemo((last?: string) => {
    stopped();
    return getVersion().catch(() => last ?? "");
  });
  return (
    <section class="settings__group" aria-labelledby="settings-general">
      <h2 class="settings__heading" id="settings-general">
        General
      </h2>
      <div class="settings-rows">
        <div class="settings-row">
          <div class="settings-row__text">
            <span class="settings-row__name" id="theme-label">
              Theme
            </span>
          </div>
          <Segmented label="Theme" options={OPTIONS} value={theme()} onChange={setTheme} />
        </div>
        <Show when={version()}>
          <div class="settings-row">
            <div class="settings-row__text">
              <span class="settings-row__name">Version</span>
            </div>
            <span class="settings-version" translate="no">
              {version()}
            </span>
          </div>
        </Show>
      </div>
    </section>
  );
}
