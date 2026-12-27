import { expect, test, type Page } from "@playwright/test";

async function prepare(
  page: Page,
  scenario: "normal" | "deny-microphone" | "drop-on-finish" = "normal",
) {
  await page.route("**/api/config", (route) =>
    route.fulfill({
      json: { demo: true, transcription: false, live_interview: true },
    }),
  );
  await page.route("**/api/attempts/*/interviews", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ body: "null", contentType: "application/json" })
      : route.fulfill({
          status: 201,
          json: {
            id: "live-fixture",
            token: "ephemeral",
            setup: { model: "models/gemini-4-live" },
            expires_at: Date.now() / 1000 + 60,
          },
        }),
  );
  await page.route("**/api/attempts/*/interviews/live-fixture", (route) =>
    route.fulfill({ status: 204 }),
  );
  await page.addInitScript((scenario) => {
    const fixture = {
      stopped: 0,
      closed: 0,
      played: 0,
      sent: [] as string[],
      disconnect: () => {},
    };
    Object.assign(window, { interviewFixture: fixture });
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        if (scenario === "deny-microphone")
          throw new DOMException("Denied", "NotAllowedError");
        return {
          getTracks: () => [
            {
              stop() {
                fixture.stopped++;
              },
            },
          ],
        };
      },
    });
    class MockAudio {
      state = "running";
      currentTime = 1;
      destination = {};
      audioWorklet = { addModule: async () => {} };
      async resume() {}
      async close() {
        this.state = "closed";
      }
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
      createBuffer() {
        return { getChannelData: () => new Float32Array(1), duration: 0.02 };
      }
      createBufferSource() {
        return {
          connect() {},
          start() {
            fixture.played++;
          },
          stop() {},
        };
      }
    }
    class MockWorklet {
      port: { onmessage?: (event: { data: Uint8Array }) => void } = {};
      connect() {}
      disconnect() {}
    }
    class MockSocket {
      static OPEN = 1;
      readyState = 1;
      bufferedAmount = 0;
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
      onclose?: () => void;
      constructor() {
        fixture.disconnect = () => {
          this.readyState = 3;
          this.onclose?.();
        };
        setTimeout(() => this.onopen?.());
      }
      receive(data: object) {
        this.onmessage?.({ data: JSON.stringify(data) });
      }
      send(raw: string) {
        fixture.sent.push(raw);
        const data = JSON.parse(raw);
        if (data.setup) setTimeout(() => this.receive({ setupComplete: {} }));
        if (data.realtimeInput?.text) {
          setTimeout(() => {
            const inlineData = {
              mimeType: "audio/pcm;rate=24000",
              data: "AAA=",
            };
            this.receive({
              serverContent: {
                outputTranscription: { text: "Explain the window." },
                modelTurn: { parts: [{ inlineData }] },
                turnComplete: true,
              },
            });
            this.receive({
              serverContent: {
                inputTranscription: { text: "Use two pointers." },
              },
            });
            this.receive({
              serverContent: {
                outputTranscription: { text: "Why is it linear?" },
                modelTurn: { parts: [{ inlineData }] },
                turnComplete: true,
              },
            });
          });
        }
        if (data.realtimeInput?.audioStreamEnd) {
          if (scenario === "drop-on-finish") {
            this.readyState = 3;
            throw new DOMException("Disconnected", "InvalidStateError");
          }
          setTimeout(() =>
            this.receive({
              serverContent: {
                inputTranscription: { text: "Each pointer moves once." },
                turnComplete: true,
              },
            }),
          );
        }
      }
      close() {
        this.readyState = 3;
        fixture.closed++;
      }
    }
    Object.assign(window, {
      AudioContext: MockAudio,
      AudioWorkletNode: MockWorklet,
      WebSocket: MockSocket,
    });
  }, scenario);
  await page.goto("/?problem=quiet-window");
  await page.getByLabel("Email", { exact: true }).fill("alex@example.test");
  await page.getByLabel("Password", { exact: true }).fill("practice-local");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Live AI interview" }),
  ).toBeVisible();
}

test("live controls play two spoken questions, capture final captions, and show the scorecard", async ({
  page,
}) => {
  await prepare(page);
  await page.route("**/api/attempts/*/interviews/live-fixture", (route) =>
    route.fulfill({
      json: {
        status: "complete",
        scorecard: {
          revision: 1,
          total: 85,
          sample: { passed: 3, total: 3 },
          rubric: [
            {
              category: "reasoning",
              score: 4,
              evidence: [{ ordinal: 2, text: "Use two pointers." }],
              feedback: "Explain the invariant.",
            },
          ],
        },
      },
    }),
  );
  await page.route(
    "**/api/attempts/*/interviews/live-fixture/finish",
    (route) => {
      expect(
        route
          .request()
          .postDataJSON()
          .turns.map((turn: { text: string }) => turn.text),
      ).toEqual([
        "Explain the window.",
        "Use two pointers.",
        "Why is it linear?",
        "Each pointer moves once.",
      ]);
      return route.fulfill({ status: 202, json: { status: "finishing" } });
    },
  );
  const start = page.getByRole("button", { name: "Start live interview" });
  await start.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Why is it linear?")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /record clip|start recording/i }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "End interview and get score" })
    .click();
  await expect(page.getByText("Overall score 85 out of 100")).toBeVisible({
    timeout: 8000,
  });
  await expect(page.getByText("Explain the invariant.")).toBeVisible();
  const resources = await page.evaluate(
    () =>
      (
        window as unknown as {
          interviewFixture: { stopped: number; closed: number; played: number };
        }
      ).interviewFixture,
  );
  expect(resources.stopped).toBeGreaterThan(0);
  expect(resources.closed).toBe(1);
  expect(resources.played).toBe(2);
});

test("a slow score request stays single-flight and stops on exhaustion", async ({
  page,
}) => {
  await prepare(page);
  await page.clock.install();
  const base = "**/api/attempts/*/interviews";
  let checks = 0;
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(base, (route) =>
    route.fulfill({
      json: { id: "pinned", status: "finishing", scorecard: null },
    }),
  );
  await page.route(base + "/pinned", async (route) => {
    checks++;
    await delayed;
    await route.fulfill({
      json: {
        id: "pinned",
        status: "retryable",
        scorecard: { revision: 3, total: null, sample: null, rubric: null },
      },
    });
  });
  await page.reload();
  await expect(page.getByText(/Scoring in progress/)).toBeVisible();
  await page.clock.fastForward(3100);
  await expect.poll(() => checks).toBe(1);
  await page.clock.fastForward(9000);
  expect(checks).toBe(1);
  release();
  await expect(
    page.getByRole("button", { name: "Retry missing assessment" }),
  ).toBeVisible();
  await page.clock.fastForward(9000);
  expect(checks).toBe(1);
});

test("leaving a pending interview cancels future status checks", async ({
  page,
}) => {
  await prepare(page);
  let reads = 0;
  await page.route("**/api/attempts/*/interviews", (route) => {
    reads++;
    return route.fulfill({ json: { status: "finishing", scorecard: null } });
  });
  await page.reload();
  await expect(page.getByText(/Scoring in progress/)).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toBeVisible();
  const afterExit = reads;
  await page.waitForTimeout(3300);
  expect(reads).toBe(afterExit);
});

test("refresh recovers a pending scorecard even with voice disabled", async ({
  page,
}) => {
  await prepare(page);
  await page.route("**/api/config", (route) =>
    route.fulfill({
      json: { demo: true, transcription: false, live_interview: false },
    }),
  );
  let reads = 0;
  await page.route("**/api/attempts/*/interviews", (route) =>
    route.fulfill({
      json:
        ++reads === 1
          ? { status: "finishing", scorecard: null }
          : {
              status: "complete",
              scorecard: { revision: 1, total: 85, sample: null, rubric: null },
            },
    }),
  );
  await page.reload();
  await expect(
    page.getByText("Scoring in progress. This page updates automatically."),
  ).toBeVisible();
  await expect(page.getByText("Overall score 85 out of 100")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Start live interview" }),
  ).toHaveCount(0);
});

test("live microphone meter follows mute and reduced motion", async ({
  page,
}) => {
  await prepare(page);
  await page.getByRole("button", { name: "Start live interview" }).click();
  const meter = page.locator(".live-microphone .microphone-waveform i").first();
  await expect(meter).toHaveAttribute("style", /scaleY\(1\)/);
  await page.getByRole("button", { name: "Mute microphone" }).click();
  await expect(page.getByText("Microphone muted")).toBeVisible();
  await expect(meter).not.toHaveAttribute("style", /scaleY/);
  await page.getByRole("button", { name: "Unmute microphone" }).click();
  await expect(meter).toHaveAttribute("style", /scaleY\(1\)/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(meter).not.toHaveAttribute("style", /scaleY/);
});

test("microphone denial leaves typed practice available", async ({ page }) => {
  await prepare(page, "deny-microphone");
  await page.getByRole("button", { name: "Start live interview" }).click();
  await expect(
    page.getByText("Microphone permission was denied.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByLabel("Editable transcript")).toBeEditable();
});

test("a connection lost while ending still scores the captured captions", async ({
  page,
}) => {
  await prepare(page, "drop-on-finish");
  await page.route(
    "**/api/attempts/*/interviews/live-fixture/finish",
    (route) => {
      expect(route.request().postDataJSON().turns).toContainEqual({
        speaker: "learner",
        text: "Use two pointers.",
      });
      return route.fulfill({
        json: { revision: 1, total: 85, sample: null, rubric: null },
      });
    },
  );
  await page.getByRole("button", { name: "Start live interview" }).click();
  await expect(page.getByText("Why is it linear?")).toBeVisible();
  await page
    .getByRole("button", { name: "End interview and get score" })
    .click();
  await expect(page.getByText("Overall score 85 out of 100")).toBeVisible();
  const closed = await page.evaluate(
    () =>
      (window as unknown as { interviewFixture: { closed: number } })
        .interviewFixture.closed,
  );
  expect(closed).toBe(1);
});

test("a dropped live connection releases the microphone and retains captions", async ({
  page,
}) => {
  await prepare(page);
  await page.getByRole("button", { name: "Start live interview" }).click();
  await expect(page.getByText("Why is it linear?")).toBeVisible();
  await page.evaluate(() =>
    (
      window as unknown as { interviewFixture: { disconnect: () => void } }
    ).interviewFixture.disconnect(),
  );
  await expect(
    page.getByText("Live voice disconnected.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByText("Use two pointers.")).toBeVisible();
  await expect(page.getByLabel("Editable transcript")).toBeEditable();
  await page.getByRole("button", { name: "Close without a score" }).click();
  await expect(
    page.getByRole("button", { name: "Start live interview" }),
  ).toBeVisible();
  const stopped = await page.evaluate(
    () =>
      (window as unknown as { interviewFixture: { stopped: number } })
        .interviewFixture.stopped,
  );
  expect(stopped).toBeGreaterThan(0);
});

test("retry keeps successful samples visible and targets only the failed interview", async ({
  page,
}) => {
  await prepare(page);
  const base = "**/api/attempts/*/interviews";
  let retries = 0;
  const card = {
    revision: 1,
    sample: { passed: 2, total: 3 },
    rubric: null,
    total: null,
  };
  await page.route(base, (route) =>
    route.fulfill({
      json:
        retries === 0
          ? { id: "partial", status: "retryable", scorecard: card }
          : { status: "finishing", scorecard: card },
    }),
  );
  await page.route(base + "/partial", (route) =>
    route.fulfill({ json: { status: "finishing", scorecard: card } }),
  );
  await page.route(base + "/partial/retry", (route) => {
    expect(route.request().method()).toBe("POST");
    retries++;
    return route.fulfill({ status: 202, json: { status: "finishing" } });
  });
  await page.reload();
  const samples = page.getByText("Correctness: 2 of 3 samples passed");
  await expect(samples).toBeVisible();
  const retry = page.getByRole("button", { name: "Retry missing assessment" });
  await retry.click();
  await expect.poll(() => retries).toBe(1);
  await expect(retry).toHaveCount(0);
  await expect(samples).toBeVisible();
});

test("completed interviews without applicable feedback have no retry", async ({
  page,
}) => {
  await prepare(page);
  await page.route("**/api/attempts/*/interviews", (route) =>
    route.fulfill({
      json: {
        status: "complete",
        scorecard: { revision: 2, sample: null, rubric: null, total: null },
      },
    }),
  );
  await page.reload();
  await expect(page.getByText("Overall score unavailable")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Retry missing assessment" }),
  ).toHaveCount(0);
});
