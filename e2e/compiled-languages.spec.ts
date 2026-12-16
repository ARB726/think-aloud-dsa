import { expect, test } from "@playwright/test";

test("opens a catalog problem with a compiled-language starter", async ({
  page,
}) => {
  await page.goto("/?problem=quiet-window");
  await page.getByLabel("Email", { exact: true }).fill("alex@example.test");
  await page.getByLabel("Password", { exact: true }).fill("practice-local");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  const language = page.getByRole("combobox", {
    name: "Language",
    exact: true,
  });
  await expect(language.locator("option")).toHaveText([
    "Python",
    "JavaScript",
    "C",
    "C++",
    "Java",
    "Rust",
  ]);
  await page.getByLabel("Practice problem").selectOption("repeat-parcels");
  await language.selectOption("rust");
  await page.getByRole("button", { name: "Open problem" }).click();
  await expect(
    page.getByRole("heading", { name: "solution.rs" }),
  ).toBeVisible();
  await expect(page.getByLabel("Rust code")).toHaveValue(
    /fn solve\(parcels: Vec<String>\) -> i64/,
  );
});
