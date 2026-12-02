import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../.local/cloud/worker.js";

const env = {
  API_ORIGIN: "https://api.example.com",
  GATEWAY_SECRET: "server-secret",
  ASSETS: { fetch: async () => new Response("app shell") },
};
test("static assets stay on Cloudflare", async () => {
  assert.equal(
    await (
      await worker.fetch(new Request("https://studio.example.com/"), env)
    ).text(),
    "app shell",
  );
});
test("API proxy forwards identity and injects server secret, prevents caching and strips cookies", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    assert.equal(url.href, "https://api.example.com/api/attempts?limit=10");
    assert.equal(options.headers.get("authorization"), "Bearer student-token");
    assert.equal(options.headers.get("x-gateway-secret"), "server-secret");
    assert.equal(options.headers.get("cookie"), null);
    assert.equal(options.redirect, "error");
    return Response.json(
      { id: "attempt" },
      {
        headers: { "Set-Cookie": "private-cookie", "Cache-Control": "public" },
      },
    );
  };
  try {
    const result = await worker.fetch(
      new Request("https://studio.example.com/api/attempts?limit=10", {
        headers: {
          authorization: "Bearer student-token",
          cookie: "browser-cookie",
          "x-gateway-secret": "forged",
        },
      }),
      env,
    );
    assert.equal(result.headers.get("cache-control"), "no-store");
    assert.equal(result.headers.get("set-cookie"), null);
    assert.deepEqual(await result.json(), { id: "attempt" });
  } finally {
    globalThis.fetch = original;
  }
});
test("unconfigured and non-TLS origins fail closed", async () => {
  for (const change of [
    { GATEWAY_SECRET: "" },
    { API_ORIGIN: "http://api.example.com" },
    { API_ORIGIN: "https://api.example.com/unsafe" },
  ]) {
    const result = await worker.fetch(
      new Request("https://studio.example.com/api/config"),
      { ...env, ...change },
    );
    assert.equal(result.status, 503);
  }
});
test("origin outages are recoverable without exposing secrets", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("server-secret");
  };
  try {
    const result = await worker.fetch(
      new Request("https://studio.example.com/api/config"),
      env,
    );
    assert.equal(result.status, 503);
    assert.doesNotMatch(await result.text(), /server-secret/);
  } finally {
    globalThis.fetch = original;
  }
});
