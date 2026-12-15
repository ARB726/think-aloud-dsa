export type Session = {
  access_token: string;
  refresh_token: string;
  email: string;
};
export type Attempt = {
  id: string;
  revision: number;
  code: string;
  transcript: string;
  updated_at: string;
};
export type Problem = {
  title: string;
  topic: string;
  difficulty: string;
  description: string;
  starter: string;
  constraints: string[];
  samples: { readings: number[]; budget: number; expected: number }[];
};
export type Run = {
  revision: number;
  code: string;
  results: { passed: boolean; actual: unknown; expected: number }[];
  error: string | null;
};

export type GuestDraft = Pick<Attempt, "id" | "code" | "transcript">;
