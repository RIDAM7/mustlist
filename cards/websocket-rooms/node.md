---
id: websocket-rooms/node
title: Authenticated realtime rooms over WebSockets on Node.js
topic: websocket-rooms
stack: [node, ws, redis, typescript]
summary: >-
  Attach the socket server to your HTTP server, check Origin and authenticate
  before a socket acts, authorize every room action, save then broadcast with
  numbers clients resume from, reap dead sockets with ping/pong, cap size and
  rate, and fan out via Redis.
status: verified
card_version: 1.0.0
last_verified: 2026-12-05
review_level: seed
authors: [RIDAM7]
reviewers: [RIDAM7]
lenses: [security, performance, ux, data, cost]
applies_when:
  app_types: [chat, multiplayer-lobby, live-dashboard, collaboration-app, saas]
  not_for: [one-way-server-push-only, serverless-functions-only]
related:
  - roles-permissions/express-postgres
  - rate-limiting/nextjs-postgres
  - graceful-shutdown/express
  - auth/nextjs-postgres

checklist:
  - id: attach-and-test-upgrade
    lens: ux
    level: must
    text: "Attach the socket server to the HTTP server that actually listens (`noServer` plus `server.on('upgrade')`) and test against the running app that a client gets 101 and can join a room."
    why: "With no 'upgrade' listener, Node passes the request to your normal handler, so clients get a 404 and the socket code is dead."
  - id: check-origin
    lens: security
    level: must
    text: Before authenticating, compare the upgrade's Origin header with an exact allowlist and answer 403 to anything else; never allow `*` or substring matches.
    why: CORS doesn't apply to WebSockets and browsers attach cookies to the handshake, so another site could open a socket as your user (CSWSH).
  - id: auth-before-acting
    lens: security
    level: must
    text: "Authenticate before a socket can act: on upgrade (session cookie or a single-use ticket valid for seconds) or by a first message, closing sockets not authenticated within a few seconds."
    why: Long-lived tokens in URLs end up in access logs, and idle unauthenticated sockets hold memory and file descriptors.
  - id: authorize-each-action
    lens: security
    level: must
    text: On every join and action, load the user's membership and role for that room from the database and check them; never trust a user id, role or seat sent by the client.
  - id: revalidate-long-lived
    lens: security
    level: must
    text: Close sockets with a 4000-range code when the session expires or the user is banned or removed, and publish revocations so every instance closes its sockets too.
    why: OWASP says to close connections when sessions expire; a socket authenticated once otherwise outlives a ban.
  - id: heartbeat
    lens: performance
    level: must
    text: "Ping every socket on one interval shorter than your proxy's idle timeout (often 60 s) and `terminate()` any that didn't pong since the previous ping."
    why: "A half-open TCP connection never emits 'close', so its seat and presence can stay taken for hours."
  - id: size-and-rate-limits
    lens: security
    level: must
    text: "Set `maxPayload` to what messages need (ws defaults to 100 MiB), cap text length after parsing, and rate-limit messages per socket and per user, closing with 1009 or 1008."
  - id: validate-messages
    lens: security
    level: must
    text: Parse each message as untrusted JSON and validate it against a schema (type, room id, lengths); answer invalid ones with an error event and log it, never by throwing.
    why: An exception or rejected promise in a 'message' handler is unhandled and, by default, crashes the Node process.
  - id: save-then-broadcast
    lens: data
    level: must
    text: Save each message first and broadcast only the saved row with its server sequence number; if the save fails, send the sender an error and broadcast nothing.
  - id: ids-and-resume
    lens: data
    level: must
    text: "Number messages per room; on join or reconnect the client sends its last number, the server replays newer rows from the database, and clients drop numbers they already have."
    why: "Redis pub/sub is at most once: anything published while a socket or instance was disconnected is gone."
  - id: cross-instance-fan-out
    lens: performance
    level: must
    text: Fan room events out through Redis pub/sub (or a Socket.IO adapter) so each instance delivers to its own sockets; never keep the only copy of rooms, seats or presence in process memory.
  - id: send-when-open
    lens: performance
    level: must
    text: "Send only when `readyState === OPEN`, and skip or close slow clients whose `bufferedAmount` passes a limit instead of buffering without bound."
    why: "ws throws on send while CONNECTING and silently drops sends after close; a stalled reader grows server memory with every broadcast."
  - id: cleanup-on-close
    lens: data
    level: must
    text: "Run one idempotent cleanup on 'close': leave rooms, free seats, update presence, broadcast a leave event and clear timers."
  - id: presence-ttl
    lens: data
    level: should
    text: Keep presence per user in Redis, counting connections, with a TTL the heartbeat refreshes, so one closed tab doesn't mark a user offline and a crashed instance's users expire.
  - id: client-backoff
    lens: ux
    level: must
    text: Reconnect clients with capped exponential backoff and full jitter, then re-authenticate and resume from the last number; stop on your auth-failure close code and show the state.

decisions:
  - id: library
    question: Should rooms, heartbeats, acks and reconnects come from a library, or should clients speak plain WebSocket?
    options:
      - { id: plain-websocket, label: "Plain WebSocket: browser API, mobile or IoT clients, your own small protocol", points_to: ws-redis }
      - { id: socketio, label: "Socket.IO on both ends: rooms, acks, reconnects and adapters built in", points_to: socketio-redis }
  - id: auth-moment
    question: How does a socket authenticate?
    options:
      - { id: cookie-on-upgrade, label: "Same-site session cookie checked on upgrade, behind the Origin allowlist" }
      - { id: ticket-on-upgrade, label: "Single-use ticket from an authenticated HTTP call, redeemed on upgrade" }
      - { id: first-message, label: "Token in the first message, with a short auth timeout" }
  - id: instances
    question: Will more than one instance accept socket connections, including during rolling deploys?
    options:
      - { id: single-instance, label: "No, exactly one instance, so rooms in memory are acceptable" }
      - { id: redis-fan-out, label: "Yes, and Redis is available", points_to: ws-redis }
      - { id: postgres-only, label: "Yes, but only Postgres is available", points_to: ws-postgres-notify }
  - id: missed-messages
    question: What should a client get after missing messages while disconnected?
    options:
      - { id: replay-history, label: "Every missed message, replayed from the database (chat)" }
      - { id: latest-snapshot, label: "Only the latest state, sent as a snapshot on join (dashboards)" }
      - { id: ephemeral-only, label: "Nothing: events are ephemeral (typing, cursors)" }
  - id: presence-scope
    question: Is presence tracked per user or per connection?
    options:
      - { id: per-user, label: "Per user: online while any tab or device is connected" }
      - { id: per-connection, label: "Per connection: each device or seat is shown separately" }
    default: per-user
  - id: run-it
    question: Do you want to run and scale the socket servers yourself?
    options:
      - { id: self-hosted, label: "Yes, on our own Node instances" }
      - { id: managed, label: "No, use a managed realtime service", points_to: managed-realtime }
    default: self-hosted

options:
  - id: ws-redis
    name: ws on your HTTP server, Redis pub/sub fan-out, history in your database
    examples: [ws, node-redis, ioredis]
    best_fit_when:
      - Clients use the browser's WebSocket API or non-JavaScript clients
      - You want a small protocol that you control and test
    avoid_when:
      - You don't want to build heartbeats, rooms, resume and client reconnects yourself
    tradeoffs:
      - Heartbeats, room bookkeeping, resume and reconnect logic are your code
      - Redis pub/sub keeps nothing, so history and resume must come from the database
  - id: socketio-redis
    name: Socket.IO with the Redis or Redis Streams adapter
    examples: [socket.io, "@socket.io/redis-adapter", "@socket.io/redis-streams-adapter"]
    best_fit_when:
      - You control the client and can ship the Socket.IO client library
      - You want rooms, heartbeats, acks and jittered reconnects built in
    avoid_when:
      - Clients must speak plain WebSocket
    tradeoffs:
      - Needs sticky sessions unless HTTP long-polling is disabled
      - Connection state recovery needs the Streams adapter, not the pub/sub one
  - id: ws-postgres-notify
    name: ws with Postgres LISTEN/NOTIFY fan-out
    examples: [pg with a dedicated client, postgres.js listen]
    best_fit_when:
      - Several instances, modest message rates, Postgres but no Redis
    avoid_when:
      - High message rates, or a transaction-mode pooler is the only way to reach Postgres
    tradeoffs:
      - NOTIFY payloads must be under 8000 bytes, so send ids and read rows
      - LISTEN needs a dedicated session connection on every instance
  - id: managed-realtime
    name: Managed realtime service
    examples: [Ably, Pusher Channels, Supabase Realtime]
    best_fit_when:
      - You don't want to run long-lived connections or Redis
      - Your host can't hold WebSockets open (serverless functions)
    avoid_when:
      - Per-connection or per-message pricing hurts at your volume
    tradeoffs:
      - Your server still authorizes channel access by issuing tokens
      - History, limits and presence depend on the plan
recommended: ws-redis

versions:
  - package: ws
    range: ">=8.0.0 <9.0.0"
    notes:
      - "Use 8.23.0 or later: it fixes a remote memory-exhaustion DoS from ping floods and adds `maxPendingAutoPongs` (default 60)."
      - "`maxPayload` defaults to 100 MiB; set it to what your messages need."
      - "Authenticate in `server.on('upgrade')` with `noServer: true` and `handleUpgrade()`; the docs discourage `verifyClient`."
      - "'message' passes `(data, isBinary)` with `data` as a Buffer by default; decode before `JSON.parse`. `send()` throws while CONNECTING."
    docs: https://github.com/websockets/ws/blob/master/doc/ws.md
  - package: socket.io
    range: ">=4.6.0 <5.0.0"
    notes:
      - "`cors` covers only HTTP long-polling; check Origin for WebSocket connections in `allowRequest`."
      - "`io.use()` middleware runs once per connection, not per event: authorize joins and events in their handlers."
      - "Several nodes need sticky sessions or `transports: ['websocket']`, or polling requests fail with HTTP 400."
      - "Connection state recovery works with the in-memory and Redis Streams adapters, not the Redis pub/sub adapter, and can still fail: resync from the database."
    docs: https://socket.io/docs/v4/server-options/
  - package: redis
    range: ">=5.0.0 <7.0.0"
    notes:
      - "Subscribe on a `duplicate()` client, publish from another; on RESP2 a subscriber runs no other commands."
      - "It reconnects and re-subscribes by itself but never replays messages published meanwhile."
    docs: https://redis.io/docs/latest/develop/use-cases/pub-sub/nodejs/
  - package: node
    range: ">=22.0.0"
    notes:
      - "Without an 'upgrade' listener, upgrade requests reach the normal request handler (Express answers 404), so an unattached socket server fails quietly."
      - "The global `WebSocket` client (stable since 22.4) lets integration tests open real sockets against the running server."
    docs: https://nodejs.org/api/http.html#event-upgrade-1

verify:
  - id: upgrade-end-to-end
    lens: ux
    type: e2e
    check: Against the running app, not a socket server started alone in the test, a client gets 101, authenticates, joins a room and receives a second client's message.
  - id: foreign-origin-refused
    lens: security
    type: integration
    check: An upgrade from an Origin not on the allowlist gets 403 and no socket, before any session or ticket lookup.
  - id: unauthenticated-closed
    lens: security
    type: integration
    check: A socket that never sends valid credentials is closed within the auth timeout, and messages it sent before authenticating have no effect.
  - id: cross-room-denied
    lens: security
    type: integration
    check: A non-member who sends another room's id can't join it, read its history or post to it; a removed user's open socket is closed within seconds.
  - id: half-open-reaped
    lens: performance
    type: integration
    check: A client that stops answering pings is terminated within two heartbeat intervals and disappears from presence and its seat.
  - id: limits-enforced
    lens: security
    type: integration
    check: A frame over maxPayload closes that socket with 1009, and a message burst over the rate limit is throttled or closed with 1008 without affecting other sockets.
  - id: failed-save-not-broadcast
    lens: data
    type: integration
    check: When the database write fails, the sender gets an error event and no other client receives the message.
  - id: resume-no-gaps
    lens: data
    type: integration
    check: A client that disconnects, misses five messages and reconnects with its last number receives exactly those five in order, with no duplicates shown.
  - id: cross-instance-delivery
    lens: performance
    type: integration
    check: Two clients in one room but on different instances receive each other's messages and presence changes.
  - id: one-seat-per-slot
    lens: data
    type: integration
    check: Two users claiming the same seat at once, through different instances, leave exactly one occupant and one clear error.
  - id: reconnect-jitter
    lens: ux
    type: unit
    check: With a seeded random source, reconnect delays spread between 0 and the capped exponential value, and the auth-failure close code stops reconnecting.

sources:
  - { title: "OWASP WebSocket Security Cheat Sheet", url: "https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html" }
  - { title: "RFC 6455: The WebSocket Protocol (7.4 status codes, 10.2 Origin considerations)", url: "https://www.rfc-editor.org/rfc/rfc6455" }
  - { title: "ws README: How to detect and close broken connections", url: "https://github.com/websockets/ws#how-to-detect-and-close-broken-connections" }
  - { title: "ws API documentation (maxPayload, noServer, send, bufferedAmount)", url: "https://github.com/websockets/ws/blob/master/doc/ws.md" }
  - { title: "ws 8.23.0 release notes (ping-flood DoS fix)", url: "https://github.com/websockets/ws/releases/tag/8.23.0" }
  - { title: "ws 8.23.0 API docs (maxPendingAutoPongs defaults to 60)", url: "https://github.com/websockets/ws/blob/8.23.0/doc/ws.md" }
  - { title: "Node.js http: Event 'upgrade'", url: "https://nodejs.org/api/http.html#event-upgrade-1" }
  - { title: "Node.js globals: WebSocket", url: "https://nodejs.org/api/globals.html#class-websocket" }
  - { title: "MDN WebSocket() constructor", url: "https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/WebSocket" }
  - { title: "Heroku Dev Center: WebSocket Security (ticket-based authentication)", url: "https://devcenter.heroku.com/articles/websocket-security" }
  - { title: "Socket.IO: Handling CORS", url: "https://socket.io/docs/v4/handling-cors/" }
  - { title: "Socket.IO: Middlewares", url: "https://socket.io/docs/v4/middlewares/" }
  - { title: "Socket.IO: Delivery guarantees", url: "https://socket.io/docs/v4/delivery-guarantees" }
  - { title: "Socket.IO: Connection state recovery", url: "https://socket.io/docs/v4/connection-state-recovery" }
  - { title: "Socket.IO: Redis adapter", url: "https://socket.io/docs/v4/redis-adapter/" }
  - { title: "Socket.IO: Using multiple nodes", url: "https://socket.io/docs/v4/using-multiple-nodes/" }
  - { title: "Redis Pub/Sub (delivery semantics, sharded pub/sub)", url: "https://redis.io/docs/latest/develop/pubsub/" }
  - { title: "Redis pub/sub with node-redis", url: "https://redis.io/docs/latest/develop/use-cases/pub-sub/nodejs/" }
  - { title: "node-redis 6.0.0 source: resubscribe on reconnect", url: "https://github.com/redis/node-redis/blob/redis@6.0.0/packages/client/lib/client/index.ts" }
  - { title: "node-redis 6.0.0 Pub/Sub guide (RESP2 subscriber connections)", url: "https://github.com/redis/node-redis/blob/redis@6.0.0/docs/pub-sub.md" }
  - { title: "PostgreSQL: Sequence functions (nextval is non-transactional)", url: "https://www.postgresql.org/docs/current/functions-sequence.html" }
  - { title: "PostgreSQL: NOTIFY", url: "https://www.postgresql.org/docs/current/sql-notify.html" }
  - { title: "PgBouncer features (LISTEN in transaction pooling)", url: "https://www.pgbouncer.org/features.html" }
  - { title: "NGINX: WebSocket proxying (60 s default timeout)", url: "https://nginx.org/en/docs/http/websocket.html" }
  - { title: "AWS Application Load Balancer: connection idle timeout", url: "https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-load-balancer-attributes.html#connection-idle-timeout" }
  - { title: "AWS Architecture Blog: Exponential Backoff And Jitter", url: "https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/" }
---

## Why this approach

Most realtime bugs hide in what a one-instance demo never exercises: a socket server that was never attached, sockets that died without a close, users removed while still connected, and a second instance that can't see the first one's rooms. ws keeps the protocol plain, so any WebSocket client works, and Redis pub/sub lets every instance deliver to its own sockets. The database stays the source of truth for history, so a dropped pub/sub message costs a replay, not data. Choose Socket.IO when you control the client and want rooms, acks, heartbeats and jittered reconnects built in. Use Postgres LISTEN/NOTIFY only without Redis and at modest rates, and a managed service when you'd rather not run long-lived connections.

## Lenses

### Security

Treat the upgrade like a login endpoint. Check Origin first: browsers always send it, non-browser clients can fake it, so it stops cross-site use, not attackers. Native apps may send no Origin; accept that only with credentials a browser can't attach by itself, such as tickets or first-message tokens. Then authenticate with a same-site session cookie, a single-use ticket fetched over HTTPS and redeemed on upgrade, or a token in the first message over `wss://`. Keep long-lived tokens out of query strings, which reach access logs. Refuse with 401 or 403 before `handleUpgrade()`, so no socket exists. After that, every join and event is an authorization decision: reload membership and role from the database, rate-limit per socket and per user, and cap connections per user. Re-check on token expiry and on ban or removal events, closing with a 4000-range code the client reads as "sign in again". Handle 'error' on the server and every socket, and log user, room and close code, never tokens or message bodies.

### Performance & latency

```ts
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
const alive = new WeakMap<WebSocket, boolean>();
server.on('upgrade', async (req, socket, head) => {
  if (!ALLOWED_ORIGINS.has(req.headers.origin ?? '')) return refuse(socket, 403);
  const user = await authenticate(req).catch(() => null); // cookie or one-time ticket
  if (!user) return refuse(socket, 401);
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req, user));
});
wss.on('connection', (ws) => ws.on('error', () => ws.terminate())); // or one bad frame ends the process
wss.on('connection', (ws) => { alive.set(ws, true); ws.on('pong', () => alive.set(ws, true)); });
const beat = setInterval(() => wss.clients.forEach((ws) => {
  if (!alive.get(ws)) return ws.terminate(); // 'close' runs the cleanup
  alive.set(ws, false); ws.ping();
}), 25_000); // below a 60 s proxy idle timeout
wss.on('close', () => clearInterval(beat));
```

`refuse()` writes a status line and destroys the socket; give the raw socket an 'error' listener while authenticating. nginx and AWS load balancers close idle connections after 60 s by default. Each instance subscribes only to channels for rooms it has sockets in, and unsubscribes when the last one leaves. Keep permessage-deflate off (the server default) unless measured: it costs memory per socket.

### UX flows

Show the connection state (connecting, live, reconnecting, offline). Render the sender's message at once with a client id, then replace it with the saved row when the broadcast arrives; that broadcast is the ack, and unconfirmed messages are resent after reconnect with the same client id. On join, send recent history before live events so there is no gap. Treat close codes as instructions: 1001 or 1006 means reconnect with backoff, your auth code means sign in again, a ban means stop. Throttle typing events and expire them after a few seconds. Announce new messages through a polite `aria-live` region and keep focus on the composer.

### Data model

```sql
CREATE TABLE room_messages (
  room_id       uuid        NOT NULL REFERENCES rooms(id),
  seq           bigint      NOT NULL,  -- from rooms.last_seq in the same transaction
  sender_id     uuid        NOT NULL REFERENCES users(id),
  client_msg_id uuid        NOT NULL,  -- makes a resend after reconnect idempotent
  body          text        NOT NULL CHECK (char_length(body) <= 4000),
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, seq),
  UNIQUE (room_id, client_msg_id)
);
CREATE TABLE room_seats (room_id uuid, seat text, user_id uuid NOT NULL,
  PRIMARY KEY (room_id, seat), UNIQUE (room_id, user_id));
```

Take `seq` with `UPDATE rooms SET last_seq = last_seq + 1 ... RETURNING last_seq` inside the insert's transaction. It serializes writers per room, so `seq > $last` never skips a row that commits late, which an identity column can: its sequence is non-transactional. The seat keys give one occupant per slot across instances.

### Cost

Open sockets cost memory and a file descriptor each, so size instances by concurrent connections, not requests. One heartbeat interval is cheap; a timer per socket is not. Redis pub/sub stores nothing, but each message reaches every instance subscribed to its channel, so use per-room channels. Managed services bill by connections and messages: chatty typing and presence events add up, so throttle them. Hosts that bill by request duration are a poor fit for long-lived sockets.

## Common mistakes

- Broadcasting to `wss.clients` (every socket on the instance) instead of the room's sockets, leaking messages between rooms.
- Handling one socket's messages concurrently, so a slow save lets a later message overtake it.
- Sending whole messages through `NOTIFY` (payloads must be under 8000 bytes), or listening through a transaction-mode pooler, which never delivers.
- Treating the Socket.IO Redis pub/sub adapter as durable: when Redis blips, other instances' clients miss events.
- Empty `catch {}` blocks around send, save and auth, so failures look like silence to users and logs.
- Dropping every socket without a code on deploy; on SIGTERM close with 1001 so clients reconnect elsewhere.
