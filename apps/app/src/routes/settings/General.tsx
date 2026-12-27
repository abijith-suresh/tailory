import { createMemo, Loading } from "solid-js";

import { Segmented } from "../../components/Segmented";
import { setTheme, theme } from "../../lib/theme";
import { getVersion } from "../../server/settings-functions";

const OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

export default function General() {
  const version = createMemo(() => getVersion());
  return (
    <>
      <h2 class="settings__title">General</h2>
      <div class="settings-rows">
        <div class="settings-row">
          <div class="settings-row__text">
            <span class="settings-row__name" id="theme-label">
              Theme
            </span>
          </div>
          <Segmented label="Theme" options={OPTIONS} value={theme()} onChange={setTheme} />
        </div>
        <div class="settings-row">
          <div class="settings-row__text">
            <span class="settings-row__name">Version</span>
          </div>
          <code class="settings-version" translate="no">
            <Loading>{version()}</Loading>
          </code>
        </div>
      </div>
    </>
  );
}
