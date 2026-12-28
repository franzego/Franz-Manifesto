---
title: "Building a Mini PaaS"
date: 2026-12-27
thesis: "How a stripped-down Railway clone in Go turns a public GitHub URL into a zero-downtime blue-green deployment using Railpack, Docker, Caddy, SQLite state machines, and SSE."
---

Using Railway and subsequently Brimble made me curious about how deployments work. How is a GitHub repo transformed from a directory of code files to a fully deployed web application? I decided to scratch the itch. Safe to say it was worth it. It took me down a rabbit hole of Linux primitives, Docker, containers, reverse proxies, concurrency, Git, and various articles and libraries.

I wanted to make a stripped-down version of Railway or Brimble from scratch in Go ([`franzego/pAAs`](https://github.com/franzego/pAAs)). The idea was simple: it accepts a public GitHub URL (`main` branch), clones it, auto-detects the language and builds an image with Railpack, runs the container via Docker, routes traffic to `repo.localhost` via Caddy (just wanted to play with Caddy), and streams live deploy logs to the browser via SSE (SSE tech is so awesome). I also wanted it to have zero-downtime blue-green deployments, graceful draining, and automatic rollback. Sounds crazy.

What started out as a simple question turned into hours of research and reading and dealing with scoped-down versions of real systems-engineering problems: DB-enforced state machines, reverse-proxy drain semantics, container networking across host/bridge boundaries, and a real-time log fan-out.

## 1. Starting with `git clone`

The flow starts by accepting a typical repo URL (`https://github.com/owner/repo`) at a `POST /deploy` endpoint. I kept the endpoint strictly asynchronous. A container build can take up to two minutes. Holding an HTTP request open while Git and BuildKit do their magic is fragile (it breaks down completely if a GitHub webhook is used, as it enforces a hard 10-second timeout).

What the endpoint does is simple: it validates the URL, enqueues a deployment row in SQLite, and wakes a background worker. It immediately returns `202 Accepted` with a `deploymentID`.

To Go-specific engineers: do not pass `r.Context()` into a background goroutine (the worker). Go cancels `r.Context()` the exact moment the handler writes out its HTTP response. If you do not heed this advice, `exec.CommandContext` (go through the repo in [`internal/git.go`](https://github.com/franzego/pAAs/blob/main/internal/git.go)) kills `git clone` before it even completes a TLS handshake. You need a detached context.

## 2. Railpack

What happens if a repo ships without a `Dockerfile`? Images will not be created, hence no containers. Railpack solves this. It was built by Railway. Point any repo that contains source code at Railpack, and watch how it inspects the manifests (`go.mod`, `package.json`, etc.), installs runtimes via Mise, compiles a BuildKit LLB graph directly, runs it against a BuildKit daemon, and loads the finished OCI image straight into the local Docker daemon (for building the containers).

If you plan on doing this yourself, there are two paths: import the Railpack Go library or shell out to the `railpack` CLI. The CLI was what I used and is always recommended. The Railpack library exists to serve its own CLI and BuildKit frontend, not necessarily as a public SDK.

## 3. Rapid Pushes, Blue-Green Cutovers, and Rollbacks

After the endpoint receives the repo URL, clones it, and builds an image, questions that needed answering started to arrive:

What happens if someone pushes, and five seconds later pushes again? How do we switch Caddy to v2 without dropping requests currently inside v1? And what if v2 passes its initial health check, takes traffic, and crashes thirty seconds later?

### Putting the State Machine Inside SQLite

My first instinct was to reject overlapping deployments with a `409 Conflict` code. It is a simple solution, but not very practical. The reason is if you push twice in a short amount of time for whatever reason (five seconds), you want the second push queued until the first finishes and passes its health check. Also, if you push five times in ten seconds while v1 is still compiling, building pushes 2, 3, and 4 is just pure wasted effort because we are only cloning the tip of `main`.

Discarding that idea, I settled on latest-win coalescing (yes, got the idea from DBs). What it means is that each service gets at most one actively deploying slot (either `building` or `starting`) and at most one `queued` slot. If a new push arrives while something is already queued, the older push (which is represented in the DB as an unstarted row) is marked as `superseded` and that new push takes its place.

SQLite was used to enforce this instead of application code (didn’t want to take on that technical debt). You can check [the code](https://github.com/franzego/pAAs/blob/main/internal/db/schema.sql) to see the unique indexes that were used. Pair that with WAL mode and `conn.SetMaxOpenConns(1)` — it eliminates write contention between goroutines. It is structurally impossible for a service to end up with two live containers, two concurrent builds, or leaked standby containers. With that, we have a rock-solid state machine in SQLite, eliminating the need for the big Postgres.

### Networking and Fail-Fast Health Checks

Starting v2 immediately introduced a subtle networking split: in my setup, Caddy runs inside Docker on a network `paas-net`, so it dials containers by Docker DNS name (`paas-gin-ytieoiteut:8080`). My Go backend runs on the host, where Docker bridge DNS names don't resolve.

The cleanest solution was giving each container two paths:

- Attach it to `paas-net` with `PORT=8080` so Caddy can route to `<containerName>:8080`.
- Bind `8080/tcp` to `127.0.0.1:0` (an ephemeral loopback-only host port), inspect the container right after `ContainerStart` to read the OS-assigned port, and run host-side HTTP health checks against `http://127.0.0.1:<hostPort>/`.

During the 30-second health-check window, v1 stays completely untouched and continues serving 100% of live traffic. Every 500ms, the health loop first calls `ContainerInspect` to verify `State.Running`. Because containers start with `RestartPolicyDisabled`, if v2 crashes on boot we fail fast in milliseconds instead of burning 30 seconds pinging a dead port. If v2 times out or exits, we stop and remove v2, mark it `failed`, and never touch Caddy or v1.

This is just specific to my setup.

### Caddy Cutover, Draining, and Soak Window

When v2 passes its health check, we flip traffic using Caddy’s HTTP admin API. Every service route carries an explicit `@id` (`route-gin.localhost`), so updating an existing service is a single atomic `PATCH` with the new upstream.

Caddy’s HTTP app is initialized with a `grace_period` of `"15s"`, so reloading a route doesn't sever active connections — new requests simply go to v2 while in-flight requests inside v1 get up to 15 seconds to finish draining cleanly.

Once Caddy accepts the route, a single SQLite transaction promotes v2 from `starting` to `live` and moves v1 from `live` to `standby`, ensuring that v1 does not stop immediately. Then a background "soak watcher" starts for the soak period (two minutes by default). Every five seconds it checks that v2 is still alive and running (status codes `< 500`).

If v2 crashes or fails 3 consecutive pings during the soak, the watcher acquires a lock, patches Caddy back to v1's container name, atomically updates SQLite, and sends `SIGTERM` to v2. Because v1 was kept warm, rollback takes milliseconds.

If v2 stays healthy for the entire soak period, the watcher ensures at least the 15-second drain floor has elapsed, calls a guarded update (`WHERE status = 'standby'`), and only if that has completed does it send `SIGTERM` via Docker (`ContainerStop` is the function name in the Moby repo if it interests you) and remove v1.

<figure class="diagram">
  <svg viewBox="0 0 660 256" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Deployment state machine enforced by SQLite partial unique indexes">
    <defs>
      <marker id="arr-paas" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--ink)"/>
      </marker>
      <marker id="arr-paas-soft" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--soft)"/>
      </marker>
    </defs>
    <text x="56" y="44" text-anchor="middle" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">1 QUEUED</text>
    <rect x="14" y="56" width="84" height="38" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="56" y="79" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11.5" fill="var(--ink)">queued</text>
    <rect x="122" y="22" width="232" height="86" fill="var(--surface)" stroke="var(--ink)" stroke-dasharray="4 3" stroke-width="1"/>
    <text x="238" y="39" text-anchor="middle" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">AT MOST ONE ACTIVE</text>
    <rect x="134" y="56" width="86" height="38" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="177" y="79" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11.5" fill="var(--ink)">building</text>
    <rect x="256" y="56" width="86" height="38" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="299" y="79" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11.5" fill="var(--ink)">starting</text>
    <text x="456" y="44" text-anchor="middle" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">1 LIVE</text>
    <rect x="416" y="56" width="80" height="38" fill="var(--surface)" stroke="var(--ink)" stroke-width="1.5"/>
    <text x="456" y="79" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11.5" fill="var(--ink)">live</text>
    <rect x="14" y="184" width="84" height="38" fill="var(--bg)" stroke="var(--soft)" stroke-dasharray="3 3" stroke-width="1.1"/>
    <text x="56" y="207" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11" fill="var(--soft)">superseded</text>
    <rect x="192" y="184" width="92" height="38" fill="var(--bg)" stroke="var(--soft)" stroke-dasharray="3 3" stroke-width="1.1"/>
    <text x="238" y="207" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11" fill="var(--soft)">failed</text>
    <rect x="416" y="184" width="80" height="38" fill="var(--surface)" stroke="var(--ink)" stroke-width="1.2"/>
    <text x="456" y="207" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11.5" fill="var(--ink)">standby</text>
    <text x="456" y="238" text-anchor="middle" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">1 STANDBY</text>
    <rect x="576" y="184" width="70" height="38" fill="var(--bg)" stroke="var(--soft)" stroke-dasharray="3 3" stroke-width="1.1"/>
    <text x="611" y="207" text-anchor="middle" font-family="Geist Mono, monospace" font-size="11" fill="var(--soft)">stopped</text>
    <line x1="98" y1="75" x2="130" y2="75" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-paas)"/>
    <line x1="220" y1="75" x2="252" y2="75" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-paas)"/>
    <line x1="342" y1="75" x2="412" y2="75" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-paas)"/>
    <text x="377" y="66" text-anchor="middle" font-family="Geist Mono, monospace" font-size="10" fill="var(--soft)">cutover</text>
    <line x1="56" y1="94" x2="56" y2="180" stroke="var(--soft)" stroke-width="1.1" stroke-dasharray="4 3" marker-end="url(#arr-paas-soft)"/>
    <text x="64" y="138" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">newer push</text>
    <text x="64" y="151" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">arrives</text>
    <path d="M 177 94 L 177 146 L 299 146 L 299 94" fill="none" stroke="var(--soft)" stroke-width="1.1" stroke-dasharray="4 3"/>
    <line x1="238" y1="146" x2="238" y2="180" stroke="var(--soft)" stroke-width="1.1" stroke-dasharray="4 3" marker-end="url(#arr-paas-soft)"/>
    <text x="238" y="125" text-anchor="middle" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">error / crash</text>
    <text x="238" y="137" text-anchor="middle" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">or timeout</text>
    <path d="M 416 88 L 364 88 L 364 203 L 288 203" fill="none" stroke="var(--soft)" stroke-width="1.1" stroke-dasharray="4 3" marker-end="url(#arr-paas-soft)"/>
    <text x="326" y="218" text-anchor="middle" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">soak fail</text>
    <line x1="476" y1="94" x2="476" y2="180" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-paas)"/>
    <text x="484" y="136" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">replaced by v2</text>
    <text x="484" y="149" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">(kept warm)</text>
    <line x1="436" y1="184" x2="436" y2="98" stroke="var(--ink)" stroke-width="1.1" stroke-dasharray="4 3" marker-end="url(#arr-paas)"/>
    <text x="430" y="143" text-anchor="end" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">rollback</text>
    <line x1="496" y1="203" x2="572" y2="203" stroke="var(--ink)" stroke-width="1.1" marker-end="url(#arr-paas)"/>
    <text x="536" y="194" text-anchor="middle" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">soak ok</text>
    <text x="536" y="217" text-anchor="middle" font-family="Geist Mono, monospace" font-size="9.5" fill="var(--soft)">+ 15s drain</text>
  </svg>
  <figcaption>Fig 1. Deployment lifecycle enforced structurally by SQLite partial unique indexes—at most one queued, one active, one live, and one warm standby deployment per service.</figcaption>
</figure>

## 4. Streaming Live Logs via SSE

I had never built an SSE streamer before this project, and I was pleasantly surprised by how lightweight it is. There's no protocol upgrade like WebSockets — it's just a plain HTTP `GET` response with `Content-Type: text/event-stream` that stays open while the server writes framed text blocks and calls `Flush()` via Go's `http.ResponseController`. I used Gemini exclusively for the frontend. I cannot write frontend code to save my life.

Some problems include:

- **The late-joiner race:** `POST /deploy` returns a deployment ID, and the browser opens `EventSource('/deployments/<id>/logs')` 150ms later after `git clone` has already produced lines. If you read history and register your subscriber channel under separate locks, you either drop lines in the gap or send duplicates. Holding the stream's mutex across both makes the handoff atomic.
- **Slow clients must never stall builds:** Fan-out uses a buffered channel per viewer with a non-blocking send (`select { case ch <- ev: default: }`). If someone pauses their browser tab in DevTools, `railpack build` never blocks.

## 5. Improvements to Make Next

Improvements to make on top of this:

- GitHub webhooks with HMAC verification
- Startup crash recovery
- Per-service env vars
- Runtime container logs over the same SSE machinery
- Container hardening
