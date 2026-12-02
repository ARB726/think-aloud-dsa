# Cloudflare frontend and AWS API

## Deployment shape

Cloudflare Workers serves the built React assets and forwards `/api/*` to an HTTPS Cloudflare Tunnel hostname. The tunnel connects outbound from a dedicated AWS EC2 instance to FastAPI bound on `127.0.0.1:8000`. The EC2 security group has no ingress. Sample code executes in restricted, credential-free Docker containers on that host. Supabase Auth and Postgres retain identity and durable relational state. This is a single-host starting point, not an availability or scale claim.

The Worker uses Cloudflare's [static assets binding](https://developers.cloudflare.com/workers/static-assets/binding/) and adds a secret shared with FastAPI. It forwards only authorization/content-type, refuses redirects, and disables API caching. The API independently validates the student and attempt owner. The gateway secret does not replace student authentication.

## Prerequisites and hold point

**Deploy only after required CI and account configuration are complete.** Account access, a Cloudflare-controlled domain for the tunnel, a Supabase project with two test users, a speech provider for live transcription, an AWS region/VPC/subnet, and a cloud budget must be chosen. No cloud resources have been created by this PR.

The checked-in AWS template creates an encrypted artifact bucket, a dedicated `t3.small` host, and an IAM role for SSM, artifact reads, and one specified Secrets Manager secret. Standard CPU credits avoid surprise unlimited-credit charging. The supplied subnet must have outbound Internet access. The host requires IMDSv2; metadata remains inaccessible to network-disabled code containers. EC2, EBS, S3, Secrets Manager, Supabase, and provider use may incur charges. Choose the account and budget before deployment.

## Supabase setup

1. Enable email/password sign-in and provision Alex and Sam as real test users (not demo credentials). Configure email confirmation according to the environment.
2. Use a server-side Postgres connection with TLS and database-owner privileges for bootstrap. With `DATABASE_URL` securely injected, run `uv run python -m server.bootstrap`. This creates tables and applies ownership policies in one transaction. Startup never creates exposed tables. Repeated bootstrap is idempotent; future schema changes need versioned migrations.
3. Run the disposable Postgres test suite before applying to a hosted project. Then verify with two real student sessions that direct Data API reads obey RLS and API mutations deny foreign IDs. Run Supabase security advisors in the actual project before release. Auth REST guidance: [password-based auth](https://supabase.com/docs/guides/auth/passwords).

## AWS host

1. Validate `infra/aws.yaml` with `uv run cfn-lint infra/aws.yaml`. Perform account-aware CloudFormation validation/change-set review after AWS login. cfn-guard and account-aware validation have not been run locally.
2. Create a Secrets Manager secret whose **plaintext value is a dotenv file**, with `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, TLS `DATABASE_URL`, `GATEWAY_SECRET`, and optional `SPEECH_URL`, `SPEECH_API_KEY`, `SPEECH_MODEL`. Omit `DEMO_MODE`. Keep the secret out of terminal history and Git; use the Secrets Manager console. Customer-managed KMS keys additionally require a scoped decrypt grant.
3. Deploy the template into the selected VPC/subnet, passing the secret ARN (not its value) as `RuntimeSecretArn`. Review IAM changes before executing the change set. Record the resolved AMI, stack ID, region, and verified commit. The EC2 boot script installs Docker and Python but does not publish the app.
4. Package the reviewed, verified commit with `git archive --format=tar.gz --output=<commit>.tar.gz <commit>`. Upload it to the stack's `ReleaseBucket` under `releases/<commit>.tar.gz`. Keep artifacts private; record their SHA-256. Never package `.env`, local databases, browser sessions, or `.local`.
5. Via SSM Session Manager, fetch that exact artifact using the host role and extract it to `/opt/think-aloud/releases/<commit>`. Create `.venv` with Python 3.12, install pinned `uv==0.13.8`, then `uv sync --locked --no-dev`. Build `think-aloud-runner:1` with Docker. Run the real runner smoke suite before exposing the service.
6. Retrieve the runtime secret into `/etc/think-aloud/runtime.env` using a root-owned file, mode `0640`, group `interview`. Do not print or shell-source it. Install `infra/think-aloud.service`, point `/opt/think-aloud/current` at the release, and use systemd's EnvironmentFile handling. Bootstrap the database through the same secured environment. Enable/start the service and check `/api/config` locally with the gateway header without logging its value.
7. Create a remotely managed Cloudflare Tunnel. Install an official, digest-pinned cloudflared build on the instance and provide its tunnel token separately from the API environment. Route a chosen HTTPS hostname to `http://127.0.0.1:8000`; default unmatched hostnames to 404. Keep tunnel credentials out of the student code container and artifacts. No inbound firewall opening is needed.

Rollback switches `current` to the prior verified artifact and restarts the API. The database is external and not rolled back with code. The artifact bucket is retained on stack deletion; removal needs a separate decision. A failed bootstrap or service smoke test means the frontend must not be promoted.

## Cloudflare

After cloud-account selection and passing CI:

```text
npx wrangler login
npm run build
npm run test:cloud
npm run cloud:check
```

Set `vars.API_ORIGIN` in `wrangler.jsonc` to the HTTPS tunnel origin. Store the same server gateway secret using `npx wrangler secret put GATEWAY_SECRET`; do not add it to vars or Git. Then run `npm run cloud:deploy`. Keep the first deployment restricted to the intended reviewers using Cloudflare Access, and verify using two real student sessions.

Run the full demo on the hosted HTTPS URL: login, refresh recovery, real sample runs, live transcription, denied microphone fallback, and a second account's rejected attempt access. Record the deployed URL, Worker version, AWS release commit, and actual results. Add edge rate limits for login and sample execution before broader public access. The initial concurrency limit is per API process, not a global quota.

## Later architecture milestones

PR 1 preserves attempt IDs, versioned problems/rubrics, topic snapshots, and revision-bound event envelopes. PR 2 replaces the private SQL event adapter with DynamoDB immutable events and conditional stable IDs, adds transcript segments and corrections, and introduces Gemini checkpoints. Submission, worker leases, grading, and progress projection remain later PRs. Do not grant the host broad DynamoDB or Gemini credentials in anticipation of those features; add scoped access when the implementation lands.
