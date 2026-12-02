import { expect, test, Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
mkdirSync(".local", { recursive: true });

async function signIn(page: Page, email = "alex@example.test") {
  await page.goto("/");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("practice-local");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Python code")).toBeVisible();
}

test("system design prompts guide a saved explanation", async ({ page }) => {
  await signIn(page);
  await page.getByText("System design follow-up", { exact: true }).click();
  await expect(page.getByText("API contract", { exact: true })).toBeVisible();
  await expect(page.getByText("Retries and idempotency")).toBeVisible();
  await page
    .getByLabel("Editable transcript")
    .fill("Use a per-sensor event ID.");
  await expect(
    page.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Editable transcript")).toHaveValue(
    "Use a per-sensor event ID.",
  );
});

test("LeetCode practice validates links and preserves notes on refresh", async ({
  page,
}) => {
  await signIn(page);
  await page.getByText("Practice a LeetCode problem", { exact: true }).click();
  const url = page.getByLabel("LeetCode problem URL");
  await url.fill("https://example.com/problems/two-sum/");
  await page.getByRole("button", { name: "Add problem" }).click();
  await expect(page.getByText("Enter a LeetCode problem link.")).toBeVisible();
  await url.fill(
    "https://leetcode.com/problems/two-sum/description/?envType=study-plan",
  );
  await page.getByRole("button", { name: "Add problem" }).click();
  await page.getByText("two sum", { exact: true }).click();
  await expect(
    page.getByRole("link", { name: "Open on LeetCode" }),
  ).toHaveAttribute("href", "https://leetcode.com/problems/two-sum/");
  await page.getByLabel("Practice notes").fill("Look up the complement.");
  await page.reload();
  await page.getByText("Practice a LeetCode problem", { exact: true }).click();
  await page.getByText("two sum", { exact: true }).click();
  await expect(page.getByLabel("Practice notes")).toHaveValue(
    "Look up the complement.",
  );
});

test("draft survives refresh, sample fixture is revision-bound, denied mic permits typing", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        throw new DOMException("Denied", "NotAllowedError");
      },
    });
  });
  // Deterministic browser fixture; real Docker execution has its own CI suite.
  await page.route("**/api/attempts/*/runs", async (route) => {
    const data = route.request().postDataJSON();
    await route.fulfill({
      json: {
        revision: data.revision,
        results: [3, 2, 0].map((n) => ({
          passed: true,
          actual: n,
          expected: n,
        })),
        error: null,
      },
    });
  });
  await signIn(page);
  const code =
    "# browser recovery fixture\ndef quiet_window(readings, budget):\n    return 0\n";
  await page.getByLabel("Python code").fill(code);
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(
    page.getByText("Microphone denied. You can type your explanation below."),
  ).toBeVisible();
  await page
    .getByLabel("Editable transcript")
    .fill("I can explain the window invariant without a microphone.");
  await expect(
    page.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
  const url = page.url();
  await page.reload();
  await expect(page.getByLabel("Python code")).toHaveValue(code);
  await expect(page.getByLabel("Editable transcript")).toHaveValue(
    "I can explain the window invariant without a microphone.",
  );
  expect(page.url()).toBe(url);
  await page.getByRole("button", { name: "Run samples" }).click();
  await expect(page.getByText("Sample 1 · Passed")).toBeVisible();
  await page.getByLabel("Python code").fill(code + "# changed");
  await expect(page.getByText(/code has changed/)).toBeVisible();
  await expect(
    page.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "test-results/workspace-desktop.png",
    fullPage: true,
  });
});

test("second student cannot open the first student attempt", async ({
  browser,
}) => {
  const first = await browser.newContext();
  const alex = await first.newPage();
  await signIn(alex);
  const attemptUrl = alex.url();
  const second = await browser.newContext();
  const sam = await second.newPage();
  await signIn(sam, "sam@example.test");
  await sam.goto(attemptUrl);
  await expect(
    sam.getByRole("alert").filter({ hasText: "Attempt not found" }),
  ).toBeVisible();
  await expect(sam.getByLabel("Python code")).toHaveCount(0);
  await first.close();
  await second.close();
});

test("narrow layout has keyboard-accessible tabs and no horizontal overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Email", { exact: true }).fill("sam@example.test");
  await page.getByLabel("Password", { exact: true }).fill("practice-local");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "A quiet window" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Python editor", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Python code")).toBeVisible();
  await page.getByLabel("Python code").focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Run samples" })).toBeFocused();
  await page.getByRole("button", { name: "Explanation", exact: true }).click();
  await expect(page.getByLabel("Editable transcript")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: "test-results/workspace-mobile.png",
    fullPage: true,
  });
});

test("recording fixture appends transcription, preserves edits, and releases microphone", async ({
  page,
}) => {
  await page.route("**/api/config", (route) =>
    route.fulfill({ json: { demo: true, transcription: true } }),
  );
  await page.addInitScript(() => {
    (window as any).tracksStopped = 0;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => ({
        getTracks: () => [{ stop: () => (window as any).tracksStopped++ }],
      }),
    });
    class FakeRecorder {
      static isTypeSupported() {
        return true;
      }
      state = "inactive";
      ondataavailable: any;
      onstop: any;
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable({ data: new Blob(["fixture audio"]) });
        this.onstop();
      }
    }
    (window as any).MediaRecorder = FakeRecorder;
  });
  await page.route("**/api/attempts/*/transcribe", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 250));
    await route.fulfill({
      json: { text: "Move the left boundary until valid." },
    });
  });
  await signIn(page);
  await page.getByLabel("Editable transcript").fill("My typed introduction.");
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(
    page.getByRole("button", { name: "Stop recording" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(page.getByLabel("Editable transcript")).toHaveValue(
    "My typed introduction.\nMove the left boundary until valid.",
  );
  expect(
    await page.evaluate(() => (window as any).tracksStopped),
  ).toBeGreaterThan(0);
});

test("conflicting tab preserves local text and does not overwrite the server", async ({
  page,
  context,
}) => {
  await signIn(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.getByLabel("Python code")).toBeVisible();
  await page.getByLabel("Python code").fill("# first tab wins");
  await expect(
    page.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
  await other.getByLabel("Python code").fill("# second tab local edit");
  await expect(
    other
      .getByRole("alert")
      .filter({ hasText: "Draft changed in another tab" }),
  ).toBeVisible();
  await expect(other.getByLabel("Python code")).toHaveValue(
    "# second tab local edit",
  );
  await expect(
    other.getByRole("button", { name: "Download local text" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Python code")).toHaveValue("# first tab wins");
});

test("offline edits recover across refresh and save when service returns", async ({
  page,
}) => {
  await signIn(page);
  await page.route("**/api/attempts/*", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  await page.getByLabel("Python code").fill("# offline recovery");
  await expect(
    page.getByText("Offline · local text preserved", { exact: true }),
  ).toBeVisible();
  await page.unroute("**/api/attempts/*");
  page.on("dialog", (dialog) => dialog.accept());
  await page.reload();
  await expect(page.getByLabel("Python code")).toHaveValue(
    "# offline recovery",
  );
  await expect(
    page.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
});
