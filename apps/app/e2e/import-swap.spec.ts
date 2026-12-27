import { PROFILE, runCommand } from "./agent";
import { expect, test } from "./test";

// The other specs share this profile and only write it when it has no work.
test.afterAll(() => runCommand("Claude", "profile update", { replace: PROFILE }));

test("a file that doesn't say which name is the company lets you swap them", async ({ page }) => {
  // No title, no headline and no place: "Vega" may be either.
  await page.setContent(`<h1>Maya Fernandes</h1><p>maya@example.com</p><h2>Experience</h2>
    <p>Lumen</p><p>Vega</p><p>2021 – 2023</p><p>Orla</p><p>Tamsin</p><p>2018 – 2021</p>`);
  const file = { name: "cv.pdf", mimeType: "application/pdf", buffer: await page.pdf() };

  await page.goto("/profile?import");
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog.locator('input[type="file"]').setInputFiles(file);
  const rows = dialog.getByRole("row");
  await expect(rows).toHaveText(["RoleCompany", "VegaLumen", "TamsinOrla"]);

  const swap = dialog.getByRole("button", { name: "Swap roles and companies" });
  await swap.focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveText(["RoleCompany", "LumenVega", "OrlaTamsin"]);
  await expect(swap).toBeFocused();
  await expect(dialog.getByRole("status")).toHaveText("Swapped. First job: Lumen at Vega");

  await dialog.getByRole("button", { name: "Replace my profile" }).click();
  await expect(dialog).toBeHidden();
  const { profile } = (await runCommand("Claude", "profile get")) as { profile: object };
  expect(profile).toMatchObject({
    work: [
      { position: "Lumen", name: "Vega" },
      { position: "Orla", name: "Tamsin" },
    ],
  });
});
