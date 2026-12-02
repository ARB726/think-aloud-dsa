export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  API_ORIGIN: string;
  GATEWAY_SECRET: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    if (!env.API_ORIGIN || !env.GATEWAY_SECRET)
      return Response.json(
        { detail: "Interview service is not configured." },
        { status: 503 },
      );
    const origin = new URL(env.API_ORIGIN);
    if (
      origin.protocol !== "https:" ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash
    ) {
      return Response.json(
        { detail: "Invalid API origin configuration." },
        { status: 503 },
      );
    }
    const headers = new Headers();
    for (const name of ["authorization", "content-type"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    headers.set("x-gateway-secret", env.GATEWAY_SECRET);
    try {
      const result = await fetch(new URL(url.pathname + url.search, origin), {
        method: request.method,
        headers,
        body: ["GET", "HEAD"].includes(request.method)
          ? undefined
          : request.body,
        redirect: "error",
        signal: AbortSignal.timeout(40000),
      });
      return new Response(result.body, {
        status: result.status,
        headers: {
          "Content-Type":
            result.headers.get("content-type") || "application/json",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      return Response.json(
        {
          detail:
            "Interview service temporarily unavailable. Your local text is preserved.",
        },
        { status: 503 },
      );
    }
  },
};
