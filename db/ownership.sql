-- Run after `python -m server.bootstrap` using a database administrator.
-- The API uses a server-only DB owner connection and checks ownership on every route.
ALTER TABLE public.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.draft_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_interviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interview_scoring_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.interview_scoring_jobs FROM PUBLIC, anon, authenticated;
INSERT INTO public.interview_scoring_jobs (interview_id, available_at)
SELECT id, expires_at FROM public.live_interviews
WHERE status = 'finishing' AND snapshot IS NOT NULL AND scorecard IS NULL
ON CONFLICT (interview_id) DO NOTHING;
REVOKE ALL ON public.attempts, public.draft_events, public.live_interviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.attempts TO authenticated;
DROP POLICY IF EXISTS student_reads_own_attempts ON public.attempts;
CREATE POLICY student_reads_own_attempts ON public.attempts FOR SELECT TO authenticated
USING ((SELECT auth.uid())::text = owner_id);
-- Timeline is API-only. No student role gets direct access or mutation rights.
