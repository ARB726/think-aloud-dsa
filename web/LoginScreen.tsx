import { Tilt, TiltContent } from "@animate-ui/react/primitives/effects/tilt";
import type React from "react";
import { Brand, Icon } from "./Icon";

type Props = {
  email: string;
  password: string;
  busy: boolean;
  demo: boolean;
  error: string;
  onTryPractice: () => void;
  onEmail: (value: string) => void;
  onPassword: (value: string) => void;
  onLogin: (event: React.FormEvent) => Promise<void>;
};

export function LoginScreen({
  email,
  password,
  busy,
  demo,
  error,
  onTryPractice,
  onEmail,
  onPassword,
  onLogin,
}: Props) {
  function selectDemo(name: "alex" | "sam") {
    onEmail(`${name}@example.test`);
    onPassword("practice-local");
  }
  return (
    <main className="login-shell">
      <section className="login-story" aria-label="About your practice studio">
        <div className="story-particles" aria-hidden="true" />
        <Brand />
        <div className="login-story-content">
          <h1>
            Practice coding interviews <span>out loud.</span>
          </h1>
          <p>
            Solve a problem, run your code, and explain your reasoning by voice
            or in writing.
          </p>
          <Tilt className="story-preview-stage" maxTilt={4} perspective={850}>
            <TiltContent
              className="story-preview"
              aria-label="Example interview workspace"
            >
              <div className="preview-top">
                <span className="preview-dots">
                  <i />
                  <i />
                  <i />
                </span>
                <span>quiet_window.py</span>
                <Icon name="code" />
              </div>
              <div className="preview-code">
                <span className="syntax-keyword">def</span>{" "}
                <span className="syntax-function">quiet_window</span>(readings,
                budget):
                <br />
                <span className="syntax-comment">
                  &nbsp;&nbsp;# First, let’s think this through.
                </span>
              </div>
              <div className="preview-thought">
                <span className="preview-avatar">You</span>
                <p>“What stays true as my window grows?”</p>
                <div className="preview-wave" aria-hidden="true">
                  {[10, 20, 13, 28, 18, 34, 12, 22, 15].map((h, i) => (
                    <i key={i} style={{ height: h }} />
                  ))}
                </div>
              </div>
            </TiltContent>
          </Tilt>
        </div>
      </section>
      <section className="login-side">
        <div className="login-card">
          <h2>Sign in</h2>
          <p>Pick up where you left off in your practice studio.</p>
          <form onSubmit={onLogin}>
            <label>
              Email
              <input
                autoComplete="username"
                type="email"
                placeholder="you@example.com"
                required
                value={email}
                onChange={(e) => onEmail(e.target.value)}
              />
            </label>
            <label>
              Password
              <input
                autoComplete="current-password"
                type="password"
                placeholder="Your password"
                required
                value={password}
                onChange={(e) => onPassword(e.target.value)}
              />
            </label>
            <button className="primary login-submit" disabled={busy}>
              {busy ? (
                <>
                  <span className="spinner" />
                  Signing in…
                </>
              ) : (
                <>
                  Sign in
                  <Icon name="code" />
                </>
              )}
            </button>
          </form>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {demo && (
            <aside className="demo">
              <strong>Try a demo account</strong>
              <p>Choose an account, then sign in.</p>
              <div className="demo-accounts">
                <button type="button" onClick={() => selectDemo("alex")}>
                  <span className="avatar">A</span>Use Alex demo
                </button>
                <button type="button" onClick={() => selectDemo("sam")}>
                  <span className="avatar lavender">S</span>Use Sam demo
                </button>
              </div>
              <small>
                alex@example.test · sam@example.test
                <br />
                Password: <code>practice-local</code>. Demo accounts only.
              </small>
            </aside>
          )}
          <button
            className="guest-preview-link"
            type="button"
            onClick={onTryPractice}
          >
            Try a practice problem
          </button>
          <p className="login-footnote">
            <Icon name="save" />
            Your code and explanation are saved as you work.
          </p>
        </div>
      </section>
    </main>
  );
}
