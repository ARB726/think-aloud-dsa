import { expect, test, Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
mkdirSync(".local", { recursive: true });

async function signIn(page: Page, email = "alex@example.test") {
  await page.goto("/?problem=quiet-window");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill("practice-local");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Python code")).toBeVisible();
}

test("opens a catalog exercise and reloads its own draft", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("Practice problem").selectOption("repeat-parcels");
  await page.getByRole("button", { name: "Open problem" }).click();
  await expect(
    page.getByRole("heading", { name: "Repeat parcels" }),
  ).toBeVisible();
  await expect(page.getByLabel("Python code")).toHaveValue(
    /def solve\(parcels\)/,
  );
  await page.getByLabel("Python code").fill("# my parcel draft");
  await expect(
    page.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Repeat parcels" }),
  ).toBeVisible();
  await expect(page.getByLabel("Python code")).toHaveValue("# my parcel draft");
});

test("keeps separate Python and JavaScript drafts for an exercise", async ({
  page,
}) => {
  await signIn(page);
  await page.getByLabel("Practice problem").selectOption("repeat-parcels");
  await page
    .getByRole("combobox", { name: "Language", exact: true })
    .selectOption("javascript");
  await page.getByRole("button", { name: "Open problem" }).click();
  await expect(page.getByLabel("JavaScript code")).toHaveValue(
    /function solve/,
  );
  await page.getByLabel("JavaScript code").fill("// JavaScript parcel notes");
  await expect(
    page.getByText("All changes saved", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("combobox", { name: "Language", exact: true })
    .selectOption("python3");
  await page.getByRole("button", { name: "Open problem" }).click();
  await expect(page.getByLabel("Python code")).not.toHaveValue(
    "// JavaScript parcel notes",
  );
  await page
    .getByRole("combobox", { name: "Language", exact: true })
    .selectOption("javascript");
  await page.getByRole("button", { name: "Open problem" }).click();
  await expect(page.getByLabel("JavaScript code")).toHaveValue(
    "// JavaScript parcel notes",
  );
});

test("guest text stays local until it is saved as a new draft after sign-in", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().endsWith("/api/attempts")
    ) {
      writes.push(request.url());
    }
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Try a practice problem" }).click();
  await expect(
    page.getByRole("heading", { name: "A quiet window" }),
  ).toBeVisible();
  await page.getByLabel("Python code").fill("# Code from the guest preview");
  await page.getByLabel("Your explanation").fill("Maintain a sliding window.");
  await expect(page.getByRole("button", { name: "Run samples" })).toHaveCount(
    0,
  );
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: "Continue to sign in" }).click();
  await page.reload();
  await page.getByLabel("Email", { exact: true }).fill("alex@example.test");
  await page.getByLabel("Password", { exact: true }).fill("practice-local");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Python code")).toHaveValue(
    "# Code from the guest preview",
  );
  await expect(page.getByLabel("Editable transcript")).toHaveValue(
    "Maintain a sliding window.",
  );
  expect(writes).toHaveLength(1);
  await page.reload();
  await expect(page.getByLabel("Editable transcript")).toHaveValue(
    "Maintain a sliding window.",
  );
  expect(writes).toHaveLength(1);
});

test("landing preview tilts under the pointer and respects reduced motion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const preview = page.getByLabel("Example interview workspace");
  const particles = page.locator(".story-particles");
  await expect(preview).toBeVisible();
  await expect(particles).toHaveCSS("animation-name", "drift-particles");
  await preview.hover({ position: { x: 30, y: 30 } });
  await expect(preview).toHaveCSS("transform", /^matrix3d/);
  await page.screenshot({ path: "test-results/landing-effects.png" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(preview).toHaveCSS("transform", "none");
  await expect(particles).toHaveCSS("animation-name", "none");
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
  await page.goto("/?problem=quiet-window");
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
  const tabs = page.getByRole("navigation", { name: "Workspace panels" });
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect(tabs).toBeInViewport();

  await page.getByRole("button", { name: "Focus editor", exact: true }).click();
  const editor = page.getByLabel("Python code");
  const beforeResize = await editor.boundingBox();
  await page.setViewportSize({ width: 390, height: 430 });
  await expect
    .poll(async () => (await editor.boundingBox())?.height)
    .toBeLessThan(beforeResize!.height);
  await page.setViewportSize({ width: 390, height: 844 });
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
    class FakeAudioContext {
      async resume() {}
      async close() {}
      createAnalyser() {
        return {
          disconnect() {},
          getByteTimeDomainData(samples: Uint8Array) {
            samples.fill(160);
          },
        };
      }
      createMediaStreamSource() {
        return { connect() {}, disconnect() {} };
      }
    }
    Object.assign(window, { AudioContext: FakeAudioContext });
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
  const meter = page.locator(".microphone-waveform i").first();
  await expect(meter).toHaveAttribute("style", /scaleY\(1\)/);
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect(meter).not.toHaveAttribute("style", /scaleY/);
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
