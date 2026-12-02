"use client";

import { useState } from "react";

type PracticeProblem = { url: string; notes: string };

function problemUrl(value: string) {
  try {
    const url = new URL(value.trim());
    const match =
      /^\/problems\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/description)?\/?$/.exec(
        url.pathname,
      );
    if (
      url.protocol === "https:" &&
      (url.host === "leetcode.com" || url.host === "www.leetcode.com") &&
      !url.username &&
      !url.password &&
      match
    ) {
      return `https://leetcode.com/problems/${match[1]}/`;
    }
  } catch {
    return null;
  }
  return null;
}

export function LeetCodePractice({ email }: { email: string }) {
  const key = `leetcode-practice:${email}`;
  const [problems, setProblems] = useState<PracticeProblem[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(saved)
        ? saved.filter(
            (item): item is PracticeProblem =>
              item &&
              typeof item.url === "string" &&
              problemUrl(item.url) === item.url &&
              typeof item.notes === "string",
          )
        : [];
    } catch {
      return [];
    }
  });
  const [input, setInput] = useState("");
  const [status, setStatus] = useState("");

  function save(next: PracticeProblem[]) {
    setProblems(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      return true;
    } catch {
      setStatus(
        "Browser storage is unavailable. Keep this tab open to keep your edits.",
      );
      return false;
    }
  }

  return (
    <details className="hint">
      <summary>Practice a LeetCode problem</summary>
      <p>
        Open the problem on LeetCode and keep your own practice notes in this
        browser.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const url = problemUrl(input);
          if (!url) {
            setStatus("Enter a LeetCode problem link.");
            return;
          }
          if (problems.some((problem) => problem.url === url)) {
            setStatus("That problem is already in your list.");
            return;
          }
          if (save([...problems, { url, notes: "" }]))
            setStatus("Problem added.");
          setInput("");
        }}
      >
        <label>
          LeetCode problem URL
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            maxLength={250}
            required
          />
        </label>
        <button type="submit">Add problem</button>
      </form>
      <p role="status">{status}</p>
      {problems.map((problem) => {
        const title = new URL(problem.url).pathname
          .split("/")[2]
          .replaceAll("-", " ");
        return (
          <details key={problem.url}>
            <summary>{title}</summary>
            <a href={problem.url} target="_blank" rel="noreferrer">
              Open on LeetCode
            </a>
            <label>
              Practice notes
              <textarea
                className="transcript-editor"
                value={problem.notes}
                maxLength={12000}
                onChange={(event) => {
                  const notes = event.target.value;
                  if (
                    save(
                      problems.map((item) =>
                        item.url === problem.url ? { ...item, notes } : item,
                      ),
                    )
                  ) {
                    setStatus("");
                  }
                }}
              />
            </label>
          </details>
        );
      })}
    </details>
  );
}
