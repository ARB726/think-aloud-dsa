"use client";

import dynamic from "next/dynamic";

const InterviewStudio = dynamic(() => import("../web/InterviewStudio"), {
  ssr: false,
  loading: () => (
    <main className="boot-screen" role="status">
      <span className="boot-mark" aria-hidden="true">
        ◒
      </span>
      <p>Opening your interview studio…</p>
    </main>
  ),
});

export default function Studio() {
  return <InterviewStudio />;
}
