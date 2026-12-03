# DevOps Panel

A self-hosted deployment platform. Connect a GitHub repository and it builds the repo into a Docker container, runs it, gives it a URL, streams the build logs live, and lets you roll back to any earlier version in one click.

> **Demo video:** _add link here_
>
> **Screenshots:** _add 3 to 4 images to `docs/screenshots/` (import page, live logs, failed build with AI analysis, project dashboard) and link them here_

## What it does

- **Sign in with GitHub.** OAuth 2.0 flow; the access token never reaches the browser.
- **Vercel-style import.** Pick a repo, then choose the branch and root directory, review the auto-detected framework, edit the install, build and start commands and the port, and paste a whole `.env` file, all before the first deploy.
- **Builds anything with a recognisable shape.** Node servers, Next.js, Vite or React (served by nginx), static HTML, Python, or the repository's own `Dockerfile`.
- **Live build logs.** Every line streams to the browser over WebSockets and is also saved, so a page refresh keeps the history.
- **Readiness check.** A deploy only counts as successful once the app answers over HTTP. If it crashes or never responds, the deploy fails and shows the app's own last output.
- **Encrypted environment variables.** Encrypted at rest, masked in the UI, injected into the container at start.
- **One-click rollback.** Every deploy is an immutable image, so going back means starting the old image. No rebuild.
- **AI failure analysis.** When a build fails, the logs are sent to an LLM (Groq) that explains what went wrong and how to fix it.
- **Per-project URLs** through a built-in reverse proxy, publicly reachable over HTTPS via Tailscale Funnel.

## Architecture

```mermaid
flowchart LR
  Browser[React dashboard] -->|REST with cookie auth| API[Express API]
  Browser <-->|Socket.io log stream| API
  API -->|enqueue deploy job| Queue[(Redis and BullMQ)]
  Queue --> Worker[Worker process]
  Worker -->|git clone| GitHub[GitHub]
  Worker -->|build and run| Docker[Docker engine]
  Worker -->|publish log lines| Queue
  Queue -->|logs channel| API
  Worker --> DB[(MongoDB Atlas)]
  API --> DB
  Docker --> AppA[App container]
  Docker --> AppB[App container]
  Visitor[Visitor] -->|HTTPS| Funnel[Tailscale Funnel]
  Funnel --> Proxy[Reverse proxy on 8080]
  Proxy --> AppA
  Proxy --> AppB
```

The reverse proxy runs inside the API process and looks up each project's port in MongoDB.

## How a deploy works

1. The Configure page saves the project's settings (branch, root directory, preset, commands, port, env vars).
2. The API creates a deployment record, subscribes to that deployment's Redis log channel, and queues a job. It responds immediately, so the API never blocks on a build.
3. The worker clones the repo, applies the root directory, and builds the image. It uses the repo's own `Dockerfile` if there is one, otherwise it generates one from the chosen preset. Images are tagged `devops-panel-<projectId>:<deploymentId>`.
4. The worker stops the old container and starts the new one with CPU and memory limits, bound to `127.0.0.1` and with a restart policy.
5. The readiness check polls the app's port. On failure the deploy is marked failed and the app's last output is shown.
6. The deployment is marked `running` and the previous one becomes `superseded`.
7. A rollback re-runs a stored image through the same start and readiness steps.

## Design decisions

| Decision | Why |
|---|---|
| Job queue and a separate worker | A build takes minutes. Keeping it out of the API means the API stays responsive and jobs can be retried. |
| Redis pub/sub for live logs, MongoDB for history | Pub/sub is instant but fire-and-forget, so a browser that joins late would miss lines. The database is the source of truth for history. |
| One immutable image per deployment | Rollback becomes "start the old image", which is fast and cannot drift. |
| A custom reverse proxy instead of Nginx | Routing is a database lookup, so there is no config file to rewrite and reload per deploy. The trade-off is less battle-tested software and no caching or TLS termination. |
| Readiness check after start | A running container is not the same as a healthy app. Without the check, a crashing app shows a green status. |
| `/_p/<project>` entry link plus a cookie | A tunnel gives one hostname with no wildcard subdomains. The entry link stores the project in a cookie. Locally, `<project>.localhost:8080` works as a normal subdomain. |
| Secrets redacted from logs | Git echoes clone URLs in error messages. Tokens and ANSI colour codes are stripped before logs are saved or sent to the browser. |

## Problems I debugged

- **A non-root container crashed with a misleading "Cannot find module" error.** Building from Windows produced tar entries with no execute bit on directories, so a container running as a non-root user could not enter them. Fixed by normalising file modes in the build context.
- **A leaked credential.** Git printed the token-bearing clone URL in an error that was forwarded to the browser. Fixed with redaction on every log line.
- **Missed early logs.** The browser joined the log stream after the build had started. Fixed by saving logs to the database and loading them when the page opens.
- **Git prompting for a password inside a worker process.** Fixed by running git with a clean environment and credential prompts disabled.
- **A deploy that looked healthy but was crashing.** Fixed by adding the readiness check.

## Tech stack

React, Vite, Tailwind CSS, Node.js, Express, Socket.io, BullMQ, Redis, MongoDB (Atlas) with Mongoose, Docker (via dockerode), http-proxy, Tailscale Funnel, Groq API.

## Run it locally

**Prerequisites:** Node 20+, Docker Desktop, a MongoDB Atlas database, a [GitHub OAuth app](https://github.com/settings/developers) with the callback `http://localhost:4000/auth/github/callback`, and optionally a Groq API key.

Start Redis:

```bash
docker run -d --name redis-devops --restart always -p 6379:6379 redis:alpine
```

Create `backend/.env`:

```
PORT=4000
MONGO_URI=your_atlas_connection_string
FRONTEND_URL=http://localhost:5173
JWT_SECRET=a_long_random_string
ENCRYPTION_KEY=another_long_random_string
GITHUB_CLIENT_ID=...
GITHUB_CLIENT_SECRET=...
GROQ_API_KEY=...            # optional, enables AI failure analysis
PUBLIC_BASE_URL=            # optional, set when exposing the proxy publicly
```

Create `worker/.env` containing at least `MONGO_URI`. Then, in three terminals:

```bash
cd backend  && npm install && node index.js
cd worker   && npm install && node src/worker.js
cd frontend && npm install && npm run dev
```

Open `http://localhost:5173`. Deployed apps are served at `http://<project>.localhost:8080`.

**Public access (optional):** install Tailscale, run `tailscale funnel --bg 8080`, and set `PUBLIC_BASE_URL` to the `.ts.net` address it prints. Expose only port 8080 (the deployed apps), never the dashboard ports.

## Security notes and known limitations

- **The worker controls the Docker daemon**, which is root-equivalent on the host. That is acceptable for a single-user demo. A multi-tenant platform needs rootless Docker, user namespaces, or a sandbox such as gVisor.
- **Decrypted environment variables pass through Redis** inside the job payload. In production the worker should fetch and decrypt secrets itself so plaintext never sits in the queue.
- **Encryption uses `crypto-js` with a passphrase.** A production system should use authenticated encryption (AES-GCM) with keys held in a KMS.
- **The GitHub OAuth `repo` scope is broad.** A GitHub App with per-repository permissions would be safer.
- **Deploys are not zero-downtime.** The old container is stopped before the new one starts.
- **Single host, no autoscaling.** One machine runs everything, and public links only work while it is online.
- **Path-based routing over a tunnel** means one project per browser session at a time.

## Roadmap

- Auto-deploy on `git push` via GitHub webhooks
- Zero-downtime swap: start the new container, check it, then switch the proxy
- Configurable health-check path per project
- Wildcard domain with Traefik or Caddy instead of path-based routing over the tunnel
- Worker-side secret fetching and authenticated encryption