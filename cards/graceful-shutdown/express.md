---
id: graceful-shutdown/express
title: Graceful shutdown and health checks for an Express API in containers
topic: graceful-shutdown
stack: [express, node, typescript]
summary: >-
  Run node as the container's main process and handle SIGTERM and SIGINT once:
  fail readiness, stop accepting connections, finish in-flight requests and jobs,
  close Redis and the pg pool last, and force an exit before the grace period
  ends. Keep /livez free of dependency checks.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data]
applies_when:
  app_types: [api, web-app, saas, worker]
  not_for: [serverless-functions, static-site-without-backend]
related:
  - scheduled-jobs/node-postgres
  - background-jobs/nextjs-postgres
  - connection-pooling/nextjs-postgres
  - db-migrations/node-postgres
  - outbound-http/node

checklist:
  - id: node-gets-signals
    lens: performance
    level: must
    text: "Make node the process that receives the stop signal: an exec-form (JSON array) CMD that starts node directly, or an init such as tini; never `npm start`, `sh -c` or an entry script without `exec`."
    why: Docker says shell form doesn't pass signals, and npm can swallow them, so node is SIGKILLed when the grace period ends.
  - id: migrations-outside-cmd
    lens: data
    level: should
    text: Run migrations as a release or pre-deploy step, not chained before node in the container command.
    why: Chaining needs a shell, which then owns the signal; a failing migration also crash-loops every replica.
  - id: one-shutdown-function
    lens: performance
    level: must
    text: Handle SIGTERM and SIGINT with one shutdown function that runs once; a repeated signal must not close resources twice.
    why: Fly.io sends SIGINT by default, Docker and Kubernetes send SIGTERM, and a second `pool.end()` call rejects.
  - id: forced-exit-deadline
    lens: performance
    level: must
    text: "Arm an unref'd timer that calls `server.closeAllConnections()` and exits non-zero a few seconds before the platform's grace period ends."
    why: SIGKILL follows after 30 s on Kubernetes and Render, 10 s on Cloud Run and Docker, 5 s on Fly.io, and 0 s on Railway unless configured.
  - id: readiness-fails-first
    lens: performance
    level: must
    text: On shutdown, make /readyz return 503 at once and, where traffic follows readiness, keep serving a few seconds before `server.close()`.
    why: Kubernetes starts removing the Pod from endpoints at the same time as it sends SIGTERM, so requests still arrive briefly.
  - id: close-keep-alive
    lens: performance
    level: must
    text: "While draining, send `Connection: close` on every response so keep-alive clients reconnect to another instance."
    why: server.close() drops only sockets idle at that moment; a socket busy then stays open for keepAliveTimeout after its response.
  - id: stop-intake-first
    lens: data
    level: must
    text: "Stop schedulers and job intake before closing what they use: stop cron timers, then `await worker.close()` (BullMQ), `boss.stop({ timeout })` (pg-boss) or `runner.stop()` (Graphile Worker)."
  - id: bounded-job-wait
    lens: data
    level: must
    text: Bound how long workers may finish active jobs to fit the drain budget, and make jobs idempotent so one cut off at the deadline can run again.
    why: BullMQ close() waits with no timeout, pg-boss waits 30 s by default, and a cut-off job is delivered again.
  - id: close-shared-last
    lens: data
    level: must
    text: "Close shared clients last and await each: queue connections, Redis `quit()`, then `await pool.end()`, then exit 0."
    why: Ending the pool first fails in-flight queries with 'Cannot use a pool after calling end on the pool'.
  - id: split-probes
    lens: performance
    level: must
    text: Serve /livez with no I/O and /readyz that checks required dependencies; point anything that restarts the container at /livez.
    why: Kubernetes warns that wrong liveness probes cause cascading failures; a database blip would restart every instance.
  - id: bounded-checks
    lens: performance
    level: must
    text: "Time-box each readiness check below the probe timeout (Kubernetes 1 s, Render 5 s): `SELECT 1` and Redis `PING` at about 500 ms, with pg `connectionTimeoutMillis` set."
    why: pg waits for a free pool connection forever by default, so a full pool or a dead network hangs the probe.
  - id: health-never-throws
    lens: security
    level: must
    text: Catch every error in health handlers and answer 200 or 503 with a short body; never include stack traces, host names or connection strings.
  - id: listen-port-host
    lens: performance
    level: must
    text: "Listen on `process.env.PORT` on all interfaces (omit the host or use `0.0.0.0`), never on `127.0.0.1` or `localhost`."
    why: Cloud Run requires 0.0.0.0 and its injected PORT; Railway health checks fail when the app ignores PORT.
  - id: fatal-error-exit
    lens: data
    level: should
    text: On an uncaught exception or unhandled rejection, log it, run the same shutdown with a short deadline and exit non-zero instead of serving on.

decisions:
  - id: platform
    question: Where does the API run?
    options:
      - { id: kubernetes, label: "Kubernetes (separate readiness, liveness and startup probes)" }
      - { id: render, label: "Render (one health check that stops traffic after 15 s and restarts after 60 s)" }
      - { id: other-paas, label: "Railway, Fly.io or Cloud Run" }
      - { id: docker-host, label: "Docker or Compose on a VM" }
  - id: longest-request
    question: What is the longest request or job that must finish during a deploy?
    options:
      - { id: seconds, label: "A few seconds" }
      - { id: minutes, label: "Minutes (uploads, exports, streaming responses)" }
    default: seconds
  - id: in-process-work
    question: Does the API process also run queue workers or schedulers?
    options:
      - { id: api-only, label: "No, workers run as their own service" }
      - { id: shared-process, label: "Yes, workers or schedulers share the process" }
    default: api-only
  - id: readiness-deps
    question: Which dependencies should /readyz check?
    options:
      - { id: required-only, label: "Only what every request needs (usually Postgres)" }
      - { id: postgres-and-redis, label: "Postgres and Redis (sessions, rate limits or the queue need it)" }
      - { id: none-shared, label: "None; the app returns fast 503s during shared outages" }
    default: required-only
  - id: signal-owner
    question: What receives the stop signal?
    options:
      - { id: node-direct, label: "node itself, started in exec form", points_to: in-app-handler }
      - { id: needs-init, label: "An init, because the app spawns child processes or needs an entry script", points_to: init-wrapper }
      - { id: shared-library, label: "A shutdown library shared by many services", points_to: shutdown-library }
    default: node-direct

options:
  - id: in-app-handler
    name: Node as the main process with an in-app shutdown handler
    best_fit_when:
      - One Node process per container
      - You want to control the order in which HTTP, workers and pools close
    avoid_when:
      - The app spawns child processes that must be signalled and reaped
    tradeoffs:
      - About 30 lines of shutdown code that need their own tests
      - Node as PID 1 doesn't reap orphaned child processes
  - id: init-wrapper
    name: Init process in front of node
    examples: [tini, "Docker's --init flag", dumb-init]
    best_fit_when:
      - The app spawns child processes (image tools, headless browsers)
      - The image must start from an entry script
    avoid_when:
      - Node is the only process; the init adds nothing then
    tradeoffs:
      - Forwards signals and reaps zombies, but the in-app handler is still needed
  - id: shutdown-library
    name: Shutdown and health-check library
    examples: ["@godaddy/terminus", lightship]
    best_fit_when:
      - Many services should share one tested shutdown and probe behaviour
    avoid_when:
      - You can't confirm it drains keep-alive sockets, fails readiness first and closes your queue clients
    tradeoffs:
      - Its delays, timeouts and signals must be matched to each platform
recommended: in-app-handler

versions:
  - package: express
    range: ">=5.0.0 <6.0.0"
    notes:
      - "`app.listen(port, host, cb)` passes listen errors such as EADDRINUSE to the callback instead of throwing; exit non-zero when it gets one."
      - "A rejected promise in an async handler goes to the error handler, so a failing check in /readyz becomes a 500 unless you catch it and send 503."
    docs: https://expressjs.com/en/guide/migrating-5.html
  - package: node
    range: ">=22.0.0"
    notes:
      - "A SIGTERM or SIGINT listener removes Node's default exit, so the handler must end the process."
      - "`server.close()` drops idle keep-alive sockets (since 19.0) but waits for busy ones; `server.closeAllConnections()` (18.2+) ends them."
      - "`server.keepAliveTimeout` is 5 s through Node 26 and 65 s in Node 27, which keeps a drained socket open that long."
    docs: https://nodejs.org/api/http.html#serverclosecallback
  - package: pg
    range: ">=8.0.0 <9.0.0"
    notes:
      - "`pool.end()` resolves only after every checked-out client is released; a second call rejects and later queries throw."
      - "`connectionTimeoutMillis` defaults to 0 (wait forever); set it so a readiness `SELECT 1` fails fast."
    docs: https://node-postgres.com/apis/pool
  - package: bullmq
    range: ">=6.0.0 <7.0.0"
    notes:
      - "`worker.close()` waits for active jobs with no timeout. A job cut off goes back to wait after its 30 s lock expires and a stalled check runs; a second stall fails it (`maxStalledCount` 1)."
    docs: https://docs.bullmq.io/guide/workers/graceful-shutdown
  - package: pg-boss
    range: ">=12.0.0 <13.0.0"
    notes:
      - "`stop()` waits up to a 30 s `timeout` by default, more than Cloud Run or Fly.io allow; pass a smaller one. It closes its own pool unless `close: false`."
    docs: https://pgboss.io/api/ops
  - package: graphile-worker
    range: ">=0.18.0 <0.19.0"
    notes:
      - "By default it installs SIGTERM/SIGINT handlers that run their own shutdown and re-send the signal when the pool stops; set `noHandleSignals: true` and call `runner.stop()` from yours."
    docs: https://worker.graphile.org/docs/library/run

verify:
  - id: inflight-completes
    lens: performance
    type: integration
    check: A 3-second request in flight when SIGTERM arrives completes with 200, a new connection after the close is refused, and the process exits 0 before the forced deadline.
  - id: container-gets-signal
    lens: performance
    type: e2e
    check: Stopping the built container (docker stop, or deleting the Pod) runs the shutdown handler and exits 0, not 137, well inside the grace period.
  - id: keep-alive-closed
    lens: performance
    type: integration
    check: "A client on a keep-alive connection gets `Connection: close` on its response during the drain, and no socket stays open past the drain budget."
  - id: forced-exit
    lens: performance
    type: integration
    check: With a request that never ends, the process closes all connections and exits non-zero at the forced deadline, before the platform's grace period.
  - id: readiness-drains
    lens: performance
    type: integration
    check: After SIGTERM, /readyz returns 503 while /livez still returns 200 until the server closes.
  - id: dependency-down
    lens: performance
    type: integration
    check: With Postgres unreachable or silently dropping packets, /readyz returns 503 within its time box, /livez stays 200, and no handler throws.
  - id: job-finishes-or-returns
    lens: data
    type: integration
    check: SIGTERM during a job lets it finish within the budget, or past the deadline the job runs again later with its side effect applied once; no job starts after SIGTERM.
  - id: no-queries-after-end
    lens: data
    type: integration
    check: Shutting down under load logs no "Cannot use a pool after calling end on the pool" errors and no failed in-flight requests.
  - id: double-signal
    lens: performance
    type: unit
    check: SIGTERM followed by SIGINT runs the shutdown sequence once and raises no error.
  - id: health-body-safe
    lens: security
    type: integration
    check: Health responses during a dependency failure contain only a short status, with no stack trace, host name or connection string.
  - id: reachable-on-port
    lens: performance
    type: e2e
    check: The container answers /livez on the PORT it was given, from outside the container.

sources:
  - { title: "Node.js: http server.close, closeAllConnections, keepAliveTimeout", url: "https://nodejs.org/api/http.html#serverclosecallback" }
  - { title: "Node.js: Signal events", url: "https://nodejs.org/api/process.html#signal-events" }
  - { title: "Node.js: net server.listen (default host)", url: "https://nodejs.org/api/net.html#serverlistenport-host-backlog-callback" }
  - { title: "Express: Health checks and graceful shutdown", url: "https://expressjs.com/en/advanced/healthcheck-graceful-shutdown.html" }
  - { title: "Express: Migrating to Express 5", url: "https://expressjs.com/en/guide/migrating-5.html" }
  - { title: "Kubernetes: Termination of Pods", url: "https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/" }
  - { title: "Kubernetes: Liveness, readiness and startup probes", url: "https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/" }
  - { title: "Kubernetes: Configure liveness, readiness and startup probes", url: "https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/" }
  - { title: "Kubernetes: Container lifecycle hooks (preStop)", url: "https://kubernetes.io/docs/concepts/containers/container-lifecycle-hooks/" }
  - { title: "Docker: Dockerfile reference (shell and exec form)", url: "https://docs.docker.com/reference/dockerfile/" }
  - { title: "Docker: docker container stop", url: "https://docs.docker.com/reference/cli/docker/container/stop/" }
  - { title: "Docker and Node.js best practices (signals, PID 1, CMD)", url: "https://github.com/nodejs/docker-node/blob/main/docs/BestPractices.md" }
  - { title: "Render: Deploys (shutdown delay)", url: "https://render.com/docs/deploys" }
  - { title: "Render: Health checks", url: "https://render.com/docs/health-checks" }
  - { title: "Railway: Deployments (draining seconds)", url: "https://docs.railway.com/reference/deployments" }
  - { title: "Railway: Healthchecks", url: "https://docs.railway.com/reference/healthchecks" }
  - { title: "Fly.io: App configuration (kill_signal, kill_timeout)", url: "https://docs.fly.io/reference/configuration" }
  - { title: "Cloud Run: Container runtime contract", url: "https://docs.cloud.google.com/run/docs/container-contract" }
  - { title: "node-postgres: Pool", url: "https://node-postgres.com/apis/pool" }
  - { title: "BullMQ: Graceful shutdown", url: "https://docs.bullmq.io/guide/workers/graceful-shutdown" }
  - { title: "BullMQ: Stalled jobs", url: "https://docs.bullmq.io/guide/workers/stalled-jobs" }
  - { title: "pg-boss: Ops (start and stop)", url: "https://pgboss.io/api/ops" }
  - { title: "Graphile Worker: Library run (noHandleSignals)", url: "https://worker.graphile.org/docs/library/run" }
---

## Why this approach

A platform stops a container by sending SIGTERM (SIGINT on Fly.io) to its main process and SIGKILL when the grace period ends, so a graceful shutdown works only if node itself gets the signal and finishes inside that window. An in-app handler controls the order that matters: stop receiving traffic, stop accepting connections, finish in-flight requests and jobs, then close the clients they use. Probes belong to the same design: readiness means "send me traffic" and fails first while draining, while liveness means "don't restart me" and must not fail because a shared database blipped. Add an init such as tini when the app spawns child processes, and consider a shared library once many services need the same behaviour.

## Lenses

### Security

Probe endpoints are usually reachable without authentication, so their responses must reveal nothing: a status word, never error messages, versions, host names or connection strings. Serve detailed dependency diagnostics on an internal port or behind authentication. Exempt probe paths from rate limits and auth redirects, or a throttled probe can take healthy instances out of service. On a forced exit, log the signal and how many connections and jobs were cut off, never request bodies or headers.

### Performance & latency

```ts
import { setTimeout as sleep } from 'node:timers/promises';
let draining = false; // /readyz answers 503 while true
app.use((_req, res, next) => { if (draining) res.set('Connection', 'close'); next(); });
async function shutdown() {
  if (draining) return;
  draining = true;
  setTimeout(() => { server.closeAllConnections(); process.exit(1); }, 25_000).unref();
  await sleep(5_000); // only where traffic follows readiness (Kubernetes)
  scheduler.stop();
  await Promise.all([new Promise((done) => server.close(done)), worker.close()]);
  await Promise.all([redis.quit(), pool.end()]);
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
```

Register the middleware before your routes. Take the deadline from the platform: Kubernetes and Render wait 30 s (Render up to 300 s), Cloud Run and Docker 10 s, Fly.io 5 s (`kill_timeout`, up to 300 s), and Railway 0 s unless `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` is set. Kubernetes marks a terminating endpoint not ready by itself; the short delay only covers the time load balancers take to notice. Set `keepAliveTimeout` above your load balancer's idle timeout.

### UX flows

A good drain is invisible: no 502s or reset connections during a deploy. Requests that can outlive the budget need a plan: move exports to a background job, end server-sent event streams with a final event that tells the client to reconnect, and let clients retry idempotent requests after a reset. Show a maintenance message only when every instance is down, never during a rolling deploy. If /readyz checks a shared database, an outage makes every instance unready at once, so decide whether users get a fast 503 from the app or an error from the load balancer.

### Data model

Order protects data. Stop schedulers first so no run starts on a closing pool, let open transactions commit or roll back, and end the pool last: `pool.end()` waits for checked-out clients, and queries after it throw. Never call `process.exit()` in the middle of a write. Queues deliver at least once, so a job cut off at the deadline runs again (BullMQ after its lock expires; pg-boss fails it and spends an attempt), and its side effects need idempotency keys. Keep migrations out of the start command so a slow migration never eats the grace period.

## Common mistakes

- Calling `process.exit()` right after `server.close()` instead of after its callback, cutting off every in-flight request.
- Not awaiting `pool.end()` or `redis.quit()`, so the process exits while connections are still closing.
- A static /health that returns 200 without checking anything, used as the deploy gate, so a release that can't reach the database goes live.
- Pointing Render's health check, which restarts after 60 s of failures, at a database check, so a database outage restarts every instance.
- Testing shutdown only with Ctrl+C in a terminal, which signals node directly even under npm, so a container that never delivers SIGTERM to node goes unnoticed.
- Waiting for the event loop to empty instead of exiting explicitly, while a cron timer or open handle keeps it alive until SIGKILL.

## Notes for reviewers

- The 65 s `keepAliveTimeout` default comes from the main-branch Node docs (v27 pre-releases); confirm when Node 27 ships.
- That a busy keep-alive socket stays open after `server.close()` was read from Node 22's `lib/_http_server.js`, not the docs.
- The 5 s readiness delay is common practice; Kubernetes documents only that endpoint removal and SIGTERM happen at the same time.
- Whether /readyz should check shared dependencies is a judgement call; Kubernetes' probe guide suggests readiness checks required back-end services.
- Fly.io docs don't say how quickly its proxy stops routing to a Machine that received SIGINT.
