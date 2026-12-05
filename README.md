# DevOps Panel

A self-hosted deployment platform. Connect a GitHub repository and it builds the repo into a Docker container, starts it without downtime, gives it a URL, streams the build logs live, and lets you roll back to an earlier version in one click.

>
> **Showcase page:** https://rishhabhsingh.github.io/DEVOPS-PANEL/
>
> **Screenshots:** 
>
> Landing Page ![Landing Page](docs/screenshots/landing.png)
>
>Dashboard Page
>![Dashboard Page](docs/screenshots/dashboard.png)
>
>Setting Page
>![Setting Page](docs/screenshots/settings.png)
>
>Deployment Page
>![Deployment Page](docs/screenshots/deployment.png)
>
>Project Setting Page
>![Project Setting Page](docs/screenshots/projectsetting.png)


## What it does

- **Sign in with GitHub.** OAuth 2.0 flow; the access token never reaches the browser. An optional invite list limits who can sign in.
- **Vercel-style import.** Pick a repo, then choose the branch and root directory, review the auto-detected framework, edit the install, build and start commands and the port, and paste a whole `.env` file, all before the first deploy. Settings stay editable afterwards.
- **Builds anything with a recognisable shape.** Node servers, Next.js, Vite or React (served by nginx), static HTML, Python, or the repository's own `Dockerfile`.
- **Zero-downtime deploys.** Each project has two ports. The new version starts on the idle one and must answer HTTP before the proxy switches traffic. If it fails, the old version never stopped.
- **Live build logs.** Every line streams to the browser over WebSockets and is also saved, so a page refresh keeps the history.
- **Readiness check.** A deploy only counts as successful once the app answers over HTTP. If it crashes or never responds, the deploy fails and shows the app's own last output.
- **One-click rollback.** Every deploy is an immutable image, so going back means starting the old image through the same health check. No rebuild.
- **Auto-deploy on push.** A GitHub webhook deploys when you push to the project's branch. The signature is verified, and in a monorepo only pushes that touch the project's folder trigger it.
- **Project controls.** Stop and start a project, see its real running state read from Docker, view the logs of any version, delete old versions, and delete a whole project with its container and images.
- **Encrypted environment variables.** Encrypted at rest, masked in the UI, editable, and injected into the container at start.
- **Automatic image cleanup.** Only the newest versions keep a saved image (five by default, plus the live one). Older versions stay in history with their logs, marked "image removed".
- **Custom domain routing.** The proxy routes by hostname: per-project custom domains, an optional wildcard base domain, and `<project>.localhost` for local use.
- **AI failure analysis.** When a build fails, the logs are sent to an LLM (Groq) that explains what went wrong and how to fix it.
- **Public HTTPS** through Tailscale Funnel, with a built-in reverse proxy routing to each app.

## Architecture

```mermaid
flowchart LR
  Browser[React dashboard] -->|REST with cookie auth| API[Express API]
  Browser <-->|Socket.io log stream| API
  API -->|enqueue job| Queue[(Redis and BullMQ)]
  Queue --> Worker[Worker process]
  Worker -->|git clone| GitHub[GitHub]
  Worker -->|build, start, health check| Docker[Docker engine]
  Worker -->|publish log lines| Queue
  Queue -->|logs channel| API
  Worker --> DB[(MongoDB Atlas)]
  API --> DB
  Docker --> Blue[App container, slot A]
  Docker --> Green[App container, slot B]
  Visitor[Visitor] -->|HTTPS| Funnel[Tailscale Funnel]
  GitHub -->|push webhook| Funnel
  Funnel --> Proxy[Reverse proxy on 8080]
  Proxy -->|webhook path only| API
  Proxy --> Blue
  Proxy --> Green
```

The reverse proxy runs inside the API process and reads each project's active slot from MongoDB. Only the webhook path is forwarded from the public address to the API. The dashboard and the rest of the API are not exposed.

## How a deploy works

1. The Configure page saves the project's settings (branch, root directory, preset, commands, port, env vars).
2. The API creates a deployment record, subscribes to that deployment's Redis log channel, and queues a job. It responds immediately, so the API never blocks on a build.
3. The worker clones the repo, applies the root directory, and builds the image. It uses the repo's own `Dockerfile` if there is one, otherwise it generates one from the chosen preset. Images are tagged `devops-panel-<projectId>:<deploymentId>`.
4. The worker starts the new container on the idle slot, with CPU and memory limits, bound to `127.0.0.1`, while the current version keeps serving.
5. The readiness check polls the new container's port. On failure the new container is removed, the deploy is marked failed, and the app's last output is shown. The live version is untouched.
6. On success the worker flips the project's active slot. The proxy now routes to the new version.
7. The old container drains for a few seconds, then stops. Images beyond the retention limit are deleted.
8. A rollback re-runs a stored image through the same start, check and switch steps.

## Design decisions

| Decision | Why |
|---|---|
| Job queue and a separate worker | A build takes minutes. Keeping it out of the API means the API stays responsive and jobs can be retried. |
| Redis pub/sub for live logs, MongoDB for history | Pub/sub is instant but fire-and-forget, so a browser that joins late would miss lines. The database is the source of truth for history. |
| One immutable image per deployment | Rollback becomes "start the old image", which is fast and cannot drift. |
| Blue/green slots with a readiness gate | The new version proves itself before it receives traffic, so a bad deploy cannot take down a working one. |
| A custom reverse proxy instead of Nginx | Routing is a database lookup, so there is no config file to rewrite and reload per deploy. The trade-off is less battle-tested software and no caching or TLS termination. |
| Readiness check instead of "container started" | A running container is not the same as a healthy app. Without the check, a crashing app shows a green status. |
| `/_p/<project>` entry link plus a cookie | A free tunnel gives one hostname with no wildcard subdomains. The entry link stores the project in a cookie. Responses are marked `Vary: Cookie` so browsers never reuse one app's page for another. |
| Signed webhooks, one forwarded path | GitHub's HMAC signature is verified before anything runs, and the public address exposes only the webhook route. |
| Secrets redacted from logs | Git echoes clone URLs in error messages. Tokens and ANSI colour codes are stripped before logs are saved or sent to the browser. |
| Finished jobs removed from Redis | A job's payload holds a decrypted token and env vars, which should not sit in Redis after the job is done. |

## Problems I debugged

- **A non-root container crashed with a misleading "Cannot find module" error.** Building from Windows produced tar entries with no execute bit on directories, so a container running as a non-root user could not enter them. Fixed by normalising file modes in the build context.
- **A leaked credential.** Git printed the token-bearing clone URL in an error that was forwarded to the browser. Fixed with redaction on every log line.
- **Three apps showing the same website.** Over one shared hostname the browser cached one app's page and reused it for the others. Fixed with `Vary: Cookie` and no-cache on proxied responses.
- **A deploy that looked healthy but was crashing.** Fixed by adding the readiness check.
- **Missed early logs.** The browser joined the log stream after the build had started. Fixed by saving logs to the database and loading them when the page opens.
- **Git prompting for a password inside a worker process.** Fixed by running git with a clean environment and credential prompts disabled.

## Tech stack

React, Vite, Tailwind CSS, Node.js, Express, Socket.io, BullMQ, Redis, MongoDB (Atlas) with Mongoose, Docker (via dockerode), http-proxy, Tailscale Funnel, Groq API.

## Run it locally

**Prerequisites:** Node 20+, Docker Desktop, a MongoDB Atlas database, a [GitHub OAuth app](https://github.com/settings/developers) with the callback `http://localhost:4000/auth/github/callback`, and optionally a Groq API key.

Start Redis, bound to localhost only:

```bash
docker run -d --name redis-devops --restart always -p 127.0.0.1:6379:6379 redis:alpine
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

# optional
GROQ_API_KEY=...             # enables AI failure analysis
GROQ_MODEL=                  # pin a model; otherwise one is discovered automatically
ALLOWED_GITHUB_USERS=you,a_friend   # invite list; empty means anyone can sign in
PUBLIC_BASE_URL=             # your public address, needed for webhooks and shareable links
GITHUB_WEBHOOK_SECRET=       # needed for auto-deploy
BASE_DOMAIN=                 # a wildcard domain you own, for <project>.yourdomain.com
DOMAIN_CNAME_TARGET=         # shown to users as the CNAME target for custom domains
```

Create `worker/.env` containing at least `MONGO_URI`. Optional: `KEEP_VERSIONS=5` (images kept per project) and `DRAIN_SECONDS=10` (how long the old version keeps running after a switch).

Then, in three terminals:

```bash
cd backend  && npm install && node index.js
cd worker   && npm install && node src/worker.js
cd frontend && npm install && npm run dev
```

Open `http://localhost:5173`. Deployed apps are served at `http://<project>.localhost:8080`.

**Public access (optional):** install Tailscale, run `tailscale funnel --bg 8080`, and set `PUBLIC_BASE_URL` to the `.ts.net` address it prints. Expose only port 8080, never the dashboard ports. For auto-deploy, also set `GITHUB_WEBHOOK_SECRET` (for example `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), restart the backend, and turn it on in a project's settings.

**Custom domains:** the platform routes by hostname. Locally, add `shop.localhost` to a project and open `http://shop.localhost:8080`. For a real domain, put a tunnel or server you control in front of port 8080 and point the domain's DNS at it. Real-domain routing has been tested locally but not against a live public domain.

## Security notes and known limitations

- **It is not open to the public.** The worker controls the Docker daemon, which is root-equivalent on the host, and building strangers' code on a personal machine would be unsafe. A public launch would need rootless Docker or a sandbox such as gVisor, per-project networks, build resource limits, quotas, and the dashboard on a separate domain from the apps.
- **Hardening in place:** Redis and app containers listen on `127.0.0.1` only, the webhook signature is verified, the public address exposes only apps and one webhook route, and finished jobs are removed from Redis.
- **Decrypted environment variables pass through Redis** inside the job payload, and failed jobs are kept for an hour for debugging. In production the worker should fetch and decrypt secrets itself so plaintext never sits in the queue.
- **Encryption uses `crypto-js` with a passphrase.** A production system should use authenticated encryption (AES-GCM) with keys held in a KMS.
- **The GitHub OAuth `repo` scope is broad.** A GitHub App with per-repository permissions would be safer.
- **Apps share one hostname over the free tunnel**, so they share browser cookies and storage, and only one project works per browser session at a time. A wildcard domain gives each app its own origin.
- **Single host, no autoscaling.** One machine runs everything, and public links only work while it is online.

## Roadmap

- A wildcard domain with Caddy or Traefik, so every app gets its own origin
- Per-project Docker networks and build resource limits
- Worker-side secret fetching and authenticated encryption
- A configurable health-check path per project
- Usage quotas and abuse controls, as the prerequisite for opening it to other users