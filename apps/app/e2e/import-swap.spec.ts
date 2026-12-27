import { PROFILE, runCommand } from "./agent";
import { expect, test } from "./test";

// The other specs share this profile and only write it when it has no work.
test.beforeAll(() => runCommand("Claude", "profile update", { replace: PROFILE }));
test.afterAll(() => runCommand("Claude", "profile update", { replace: PROFILE }));

test("a file that doesn't say which name is the company lets you swap them", async ({ page }) => {
  // No title, no headline and no place: "Vega" may be either.
  await page.setContent(`<h1>Maya Fernandes</h1><p>maya@example.com</p><h2>Experience</h2>
    <p>Lumen</p><p>Vega</p><p>2021 – 2023</p><p>Orla</p><p>Tamsin</p><p>2018 – 2021</p>
    <p>Analyst at Northwind</p><p>2016 – 2018</p>`);
  const file = { name: "cv.pdf", mimeType: "application/pdf", buffer: await page.pdf() };

  await page.goto("/profile");
  await page.getByRole("button", { name: "Import a resume" }).click();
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
      // This one says it all, so it was neither asked about nor swapped.
      { position: "Analyst", name: "Northwind" },
    ],
  });
});

test("a file without jobs says so, and names the section it had no field for", async ({ page }) => {
  await page.setContent(`<h1>Maya Fernandes</h1><p>maya@example.com</p>
    <h2>Education</h2><p>University of Porto</p><p>BSc Physics</p><p>2014 – 2017</p>
    <h2>Skills</h2><p>Go, SQL</p><h2>Tickets</h2><p>Forklift licence</p>`);
  const file = { name: "cv.pdf", mimeType: "application/pdf", buffer: await page.pdf() };

  await page.goto("/profile");
  await page.getByRole("button", { name: "Import a resume" }).click();
  const dialog = page.getByRole("dialog", { name: "Import a resume" });
  await dialog.locator('input[type="file"]').setInputFiles(file);
  await expect(dialog.getByText("Not found: any work experience.")).toBeVisible();
  await expect(
    dialog.getByText("Added to your summary, as no section fits: Tickets.")
  ).toBeVisible();
});
