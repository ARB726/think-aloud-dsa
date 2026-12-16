export type Session = {
  access_token: string;
  refresh_token: string;
  email: string;
};
export type Attempt = {
  id: string;
  revision: number;
  problem_id: string;
  language: string;
  code: string;
  transcript: string;
  updated_at: string;
};
export type ProblemSummary = { id: string; title: string; topic: string };
export type Problem = ProblemSummary & {
  title: string;
  topic: string;
  difficulty: string;
  description: string;
  starter: string;
  constraints: string[];
  signature?: string;
  samples: (
    | { readings: number[]; budget: number; expected: number }
    | { args: unknown[]; expected: number }
  )[];
};
export type Run = {
  revision: number;
  code: string;
  results: { passed: boolean; actual: unknown; expected: number }[];
  error: string | null;
};

export type GuestDraft = Pick<Attempt, "id" | "code" | "transcript">;
