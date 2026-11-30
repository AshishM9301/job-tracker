# Job Tracker

Read-only Gmail → local LLM extraction → Postgres → Next.js dashboard for tracking job
applications.

A Python worker polls Gmail (read-only), filters job-related mail, extracts structured job
records with a **local** Ollama model, and stores them in Postgres. A Next.js + tRPC
dashboard shows the jobs, a kanban board and application history.

Nothing leaves your machine: email content goes only to Ollama on the host. No cloud LLM,
no email sending.

## Status

Planning skeleton. The schema, contracts and folder layout exist; the pipeline and UI are
not implemented yet. See `SPEC.md` and `NOTES.md`.

## Prerequisites

- Docker Engine / Docker Desktop with Compose v2
- [Ollama](https://ollama.com) installed on the **host** (not in Docker) with the model
  pulled: `ollama pull qwen2.5:7b`
- Node.js LTS (only for host-side `drizzle-kit` / web development)
- Python 3.11 (only for the one-time Gmail auth script)
- A Google Cloud project with the Gmail API enabled and an OAuth client of type
  **Desktop app**; download its JSON as `secrets/credentials.json`

## Setup

```bash
cp .env.example .env          # then edit POSTGRES_PASSWORD and DATABASE_URL to match
mkdir -p secrets
# put credentials.json in secrets/
python -m venv .venv && . .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install google-auth-oauthlib google-api-python-client
python scripts/gmail_auth.py  # opens a browser once, writes secrets/token.json
docker compose up -d --build
```

Open <http://127.0.0.1:3000>.

The `migrate` service runs Drizzle migrations once and exits; `web` and `worker` wait for
it. The database is never published to the host. To inspect it:

```bash
docker compose exec db psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"
```

Redis is optional and unused by the scheduled worker; it only starts with
`docker compose --profile queue up redis`.

### Manual sync (optional)

Start Redis and the queue consumer explicitly:

```bash
docker compose --profile queue up -d redis queue-worker
```

The **Sync now** button on <http://127.0.0.1:3000/emails> enqueues one batch. A second click
while the request is pending is ignored; the page polls run state, times and counts. If Redis is
down the button reports "Queue unavailable — the scheduled sync still runs", and the scheduled
worker keeps working. Without the `queue` profile, behaviour is the same v1 stack.

### Gmail drafts (opt-in)

Draft creation is off by default and never sends email. On the host, once, run the
separate OAuth helper (it opens a browser and writes only `secrets/token.compose.json`):

```bash
python scripts/gmail_compose_auth.py
```

Then opt in for the `web` service only:

```bash
docker compose -f docker-compose.yml -f docker-compose.drafts.yml up -d web
```

On a job detail page, **Create draft** shows an exact, server-built preview; **Create in
Gmail** stores the draft and its id in `jobs.draft_id`, and a human sends it manually in
Gmail. Without the override the panel reports "Draft creation is not configured on this
machine." and the rest of the app is unchanged. The compose token is mounted read-only
into `web` alone: the worker and the images never see it, and `secrets/token.json` and
`secrets/credentials.json` stay read-only-only for the worker. There is no send path.

## Ollama on Linux (important)

`host.docker.internal` is provided by the compose `extra_hosts` mapping, but Ollama must
listen on an address the Docker bridge can reach. By default it binds to `127.0.0.1`,
which containers cannot see. Either:

- run Ollama with `OLLAMA_HOST=0.0.0.0:11434`, **and firewall port 11434** so only the
  Docker bridge subnet (for example `172.16.0.0/12`) can reach it, or
- bind it to the bridge gateway (`OLLAMA_HOST=172.17.0.1:11434`).

> **Warning:** never expose port 11434 to the internet or your LAN. Ollama has no auth.

On macOS and Windows, Docker Desktop already routes `host.docker.internal` to the host.

## Layout

```
SPEC.md              full design, schema, LLM contract, decisions
NOTES.md             build order and conventions
docker-compose.yml   db, migrate, web, worker (+ redis behind a profile)
web/                 Next.js + tRPC + Drizzle (owns schema and migrations)
worker/              Python pipeline, scheduler, tests, fake samples
scripts/             one-time host-side Gmail OAuth helper
secrets/             credentials.json + token.json (gitignored, never committed)
```
