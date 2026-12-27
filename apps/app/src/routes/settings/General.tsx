import { Segmented } from "../../components/Segmented";
import { setTheme, theme } from "../../lib/theme";

const OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

export default function General() {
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
      </div>
    </>
  );
}
