---
id: slash-commands/discordjs
title: Discord slash commands, buttons and modals with discord.js and your API
topic: slash-commands
stack: [discordjs, node, typescript]
summary: >-
  Deploy commands from a script, answer every interaction within 3 s (defer
  before slow calls), keep personal replies ephemeral, and have your API act as
  the Discord user who clicked, via a linked account, never as the bot's owner
  or through disabled buttons.
status: draft
card_version: 0.1.0
last_verified: null
review_level: null
authors: [RIDAM7]
reviewers: []
lenses: [security, performance, ux, data]
applies_when:
  app_types: [discord-bot, community-tool, saas-companion-bot, game-companion-bot]
  not_for: [user-account-automation, webhook-only-notifications]
related:
  - oauth-login/express
  - roles-permissions/express-postgres
  - outbound-http/node
  - graceful-shutdown/express
  - rate-limiting/nextjs-postgres

checklist:
  - id: deploy-from-script
    lens: performance
    level: must
    text: "Register commands from a deploy script or CI step that PUTs the full list when definitions change, never on `clientReady`; pick dev guild or global through configuration."
    why: Discord allows 200 command creates per day per guild, and a PUT in an async listener without try/catch adds 429s and unhandled rejections.
  - id: ack-within-3s
    lens: performance
    level: must
    text: "Acknowledge every interaction within 3 s: `deferReply()` (or `deferUpdate()` on buttons) before any API or database call, then `editReply()`. Follow-ups work for 15 minutes."
    why: After 3 s Discord invalidates the interaction token and the user sees an error.
  - id: one-reply-path
    lens: ux
    level: must
    text: "Send every response, including from error handlers, through one helper that calls `editReply` when `interaction.deferred || interaction.replied` and `reply` otherwise."
    why: "A second `reply()` throws (already replied or acknowledged), so the user never sees the error message."
  - id: ephemeral-private
    lens: security
    level: must
    text: "Defer with `flags: MessageFlags.Ephemeral` for anything about one user (balances, settings, errors); post publicly only results meant for the channel."
    why: A deferred reply's visibility is fixed when you defer; Discord ignores the ephemeral flag on the later edit.
  - id: bot-service-credential
    lens: security
    level: must
    text: Authenticate the bot to your API with its own service credential, scoped to bot endpoints and rotatable; never a token minted for an org member or the owner.
    why: A member's token makes every command act with that member's rights on that member's data, whoever ran it.
  - id: act-as-caller
    lens: security
    level: must
    text: "Send `interaction.user.id` and the guild id in headers the API trusts only alongside the bot credential, never from a request body; the API maps them to a linked user and acts as them."
  - id: api-authorizes
    lens: security
    level: must
    text: Authorize every action in the API against the mapped user (owns the team, may transfer or promote); hidden or disabled buttons and command permissions only shape the UI.
    why: Anyone who can see a public message can press its buttons, and server admins can change who may use a command.
  - id: validate-inputs
    lens: security
    level: must
    text: Validate command options and modal fields with a schema before calling the API, and validate API responses before rendering them.
  - id: custom-id-untrusted
    lens: security
    level: must
    text: Put only an action and ids in a customId (at most 100 characters), treat it as untrusted on click, look everything else up server-side, and expire old buttons.
  - id: api-timeouts
    lens: performance
    level: must
    text: "Give every API call a timeout of a few seconds (`AbortSignal.timeout`), retry only idempotent calls on 429 or 5xx, and send the interaction id as the idempotency key on writes."
  - id: friendly-errors
    lens: ux
    level: must
    text: Show short, specific, ephemeral errors ("Only the team owner can transfer it"); log the API's details with the interaction id, and never show raw API error text.
  - id: lifecycle
    lens: data
    level: must
    text: "Connect databases and API clients before `client.login()`, catch errors in every listener, and on SIGTERM stop taking interactions, finish in-flight ones, then `await client.destroy()`."
    why: A rejected promise from an async listener is an unhandled rejection, which ends the Node process by default.
  - id: minimal-intents
    lens: security
    level: should
    text: Use slash commands instead of prefix commands, and request no privileged intent (MessageContent, GuildMembers, GuildPresences) unless a feature needs it.
    why: Interactions need no privileged intent, and apps past 10,000 users must apply to keep using them.
  - id: hide-staff-commands
    lens: security
    level: should
    text: "Set `default_member_permissions` and guild-only `contexts` on staff commands so regular members don't see them."

decisions:
  - id: delivery
    question: How should the app receive interactions?
    options:
      - { id: gateway, label: "Gateway: a long-running discord.js process (also needed for message, member or voice events)", points_to: gateway-bot-api }
      - { id: http-endpoint, label: "HTTP interactions endpoint: interactions only, works on serverless", points_to: http-interactions }
    default: gateway
  - id: backend-link
    question: How does the bot reach your backend?
    options:
      - { id: http-api, label: "Over your HTTP API with a bot service credential", points_to: gateway-bot-api }
      - { id: same-process, label: "Inside the backend process, calling its services directly", points_to: in-process-bot }
  - id: user-identity
    question: How does your backend know which of its users clicked?
    options:
      - { id: linked-accounts, label: "Users link Discord through OAuth2 (identify scope); the API maps Discord ids to users" }
      - { id: discord-only, label: "Discord is the only identity; rows are keyed by Discord user id" }
    default: linked-accounts
  - id: command-scope
    question: Where should commands be registered?
    options:
      - { id: dev-guild-then-global, label: "A development guild while building, global in production" }
      - { id: one-guild, label: "One server only: guild commands everywhere" }
    default: dev-guild-then-global
  - id: staff-commands
    question: Are some commands meant for server staff only?
    options:
      - { id: staff-only, label: "Yes: hide them with default_member_permissions and still check rights in the API" }
      - { id: everyone, label: "No: every member may run every command" }
    default: everyone
  - id: component-state
    question: Where does button and modal state live?
    options:
      - { id: ids-in-custom-id, label: "Action and entity ids in the customId (100 characters max)" }
      - { id: state-row, label: "A short key in the customId pointing to a database row with an expiry" }
    default: ids-in-custom-id

options:
  - id: gateway-bot-api
    name: discord.js Gateway bot calling your HTTP API with a service credential
    examples: [discord.js]
    best_fit_when:
      - The bot is a separate service in front of an existing API
      - You also need Gateway events such as messages, member joins or voice
    avoid_when:
      - You can't keep a long-running process up
    tradeoffs:
      - Run exactly one bot process per shard, separate from API replicas
      - Adds a network hop and a service credential to protect and rotate
  - id: http-interactions
    name: HTTP interactions endpoint in your backend
    examples: [discord-interactions, discord-api-types]
    best_fit_when:
      - Commands, buttons and modals only, on serverless or inside an existing API
    avoid_when:
      - You need Gateway events, which an HTTP endpoint never receives
    tradeoffs:
      - Verify the Ed25519 signature on every request and answer 401 on failure; Discord sends bad signatures to test
      - Deferred work must finish after the HTTP response, which some serverless hosts cut off
  - id: in-process-bot
    name: Bot inside the backend process, calling services directly
    examples: [discord.js started by the API server]
    best_fit_when:
      - A small app with exactly one backend instance
    avoid_when:
      - The backend runs several replicas, each of which would connect to the Gateway
    tradeoffs:
      - No service credential, but the bot and API deploy and fail together
      - Still authorize as the linked user, never as an all-powerful service
recommended: gateway-bot-api

versions:
  - package: discord.js
    range: ">=14.0.0 <15.0.0"
    notes:
      - "Reply options `ephemeral` and `fetchReply` are deprecated: use `flags: MessageFlags.Ephemeral` and `withResponse: true`."
      - "Listen for `Events.ClientReady` ('clientReady'); `ready` is deprecated since 14.22 and removed in v15."
      - "In modals, wrap each text input in a `LabelBuilder` (`addLabelComponents`); action rows of text inputs are deprecated."
      - "`client.destroy()` returns a promise; await it on shutdown."
    docs: https://discord.js.org/docs/packages/discord.js/14.28.1/CommandInteraction:Class
  - package: node
    range: ">=22.0.0"
    notes:
      - "Global `fetch` has no overall timeout; pass `signal: AbortSignal.timeout(ms)` on every API call."
      - "Unhandled promise rejections end the process by default (`--unhandled-rejections=throw`), so wrap async listener bodies in try/catch."
    docs: https://nodejs.org/api/cli.html#--unhandled-rejectionsmode

verify:
  - id: slow-api-deferred
    lens: performance
    type: integration
    check: With the API stub delaying 5 s, the command defers within 3 s and the result arrives through editReply; no 10062 (Unknown interaction) errors are logged.
  - id: error-after-defer
    lens: ux
    type: unit
    check: An error thrown after deferReply ends in one editReply with a friendly message, not a second reply that throws.
  - id: acts-as-caller
    lens: security
    type: integration
    check: A command run by member A changes only A's data, and the API's audit log records A, not the bot or the org owner, as the actor.
  - id: non-owner-refused
    lens: security
    type: integration
    check: A non-owner pressing remove, transfer or promote on a public message gets an ephemeral refusal, the API returns 403, and nothing changes.
  - id: identity-not-from-body
    lens: security
    type: integration
    check: A request without the bot credential, or with a Discord id only in the body, cannot act as that Discord user.
  - id: personal-replies-ephemeral
    lens: security
    type: unit
    check: Replies about one user's balance, settings or errors carry the Ephemeral flag (64) from the defer onward.
  - id: no-deploy-on-start
    lens: performance
    type: integration
    check: Starting the bot sends no command-registration request, and running the deploy script twice leaves exactly one copy of each command.
  - id: api-down-message
    lens: ux
    type: integration
    check: When the API hangs or returns 503, the user gets a short retry message within the timeout plus a second, and raw API error text never reaches Discord.
  - id: tampered-custom-id
    lens: security
    type: unit
    check: A button whose customId names another team is refused by the API when the clicker has no rights there.
  - id: double-click-once
    lens: data
    type: integration
    check: Two quick presses of the same confirm button apply the change once; the second gets an "already done" reply.
  - id: clean-shutdown
    lens: data
    type: integration
    check: SIGTERM stops new interactions, lets in-flight ones finish within a deadline, awaits client.destroy() and exits 0.

sources:
  - { title: "Discord: Receiving and responding to interactions", url: "https://docs.discord.com/developers/interactions/receiving-and-responding" }
  - { title: "Discord: Interactions overview (Gateway or HTTP, signature checks)", url: "https://docs.discord.com/developers/interactions/overview" }
  - { title: "Discord: Application commands (limits, permissions, contexts)", url: "https://docs.discord.com/developers/interactions/application-commands" }
  - { title: "Discord: Message components (custom_id, labels in modals)", url: "https://docs.discord.com/developers/interactions/message-components" }
  - { title: "Discord: Rate limits", url: "https://docs.discord.com/developers/topics/rate-limits" }
  - { title: "Discord: JSON error codes", url: "https://docs.discord.com/developers/topics/opcodes-and-status-codes" }
  - { title: "Discord: You might not need a privileged intent", url: "https://docs.discord.com/developers/gateway/you-might-not-need-a-privileged-intent" }
  - { title: "Discord: OAuth2 (identify scope, state)", url: "https://docs.discord.com/developers/topics/oauth2" }
  - { title: "Discord API reference: Snowflakes", url: "https://docs.discord.com/developers/reference#snowflakes" }
  - { title: "discord.js guide: Registering commands", url: "https://discordjs.guide/legacy/app-creation/deploying-commands" }
  - { title: "discord.js guide: Slash command permissions", url: "https://discordjs.guide/slash-commands/permissions" }
  - { title: "discord.js guide: Modals", url: "https://discordjs.guide/guide/interactions/modals" }
  - { title: "discord.js docs: InteractionReplyOptions", url: "https://discord.js.org/docs/packages/discord.js/14.28.1/InteractionReplyOptions:Interface" }
  - { title: "discord.js docs: Client (clientReady, destroy)", url: "https://discord.js.org/docs/packages/discord.js/14.28.1/Client:Class" }
  - { title: "discord.js 14.22.0 release notes", url: "https://github.com/discordjs/discord.js/releases/tag/14.22.0" }
  - { title: "OWASP API Security Top 10 2023, API1: Broken Object Level Authorization", url: "https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/" }
  - { title: "OWASP Authorization Cheat Sheet", url: "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html" }
  - { title: "Node.js CLI: --unhandled-rejections", url: "https://nodejs.org/api/cli.html#--unhandled-rejectionsmode" }
---

## Why this approach

A Discord bot is a second front end to your API, so it needs the same rules: authenticate the caller, authorize on the server, and fail clearly. Discord authenticates the person who clicked; the bot's job is to carry that identity to your API over a channel only the bot can use, and the API's job is to act as that person, never as whoever the bot's credential belongs to. A long-running discord.js process calling your API is the default because it keeps Gateway events available and the API's authorization in one place. Use an HTTP interactions endpoint when you only need commands and run on serverless, and put the bot inside the backend only when there is exactly one backend instance.

## Lenses

### Security

The trust chain is Discord, then bot, then API. Inside the bot, `interaction.user.id` is trustworthy because Discord sent it (over HTTP, only after the Ed25519 signature check). The API can't see Discord, so it accepts that id only on requests carrying the bot's own service credential, limits that credential to bot endpoints, maps the id to a linked user, and runs the same authorization as the web app. Unlinked users get a link prompt, not a fallback identity. Anyone who can see a public message can press its buttons, so check ownership on every press. Pass `allowedMentions: { parse: [] }` when echoing user text so it can't ping everyone. Rate-limit per Discord user in the API. Keep the bot token and service credential in a secret store, out of logs, and rotate them if they leak.

### Performance & latency

```ts
async function respond(i: RepliableInteraction, content: string) {
  const body = { content, allowedMentions: { parse: [] } };
  if (i.deferred || i.replied) return i.editReply(body);
  return i.reply({ ...body, flags: MessageFlags.Ephemeral });
}
client.on(Events.InteractionCreate, async (i) => {
  if (!i.isChatInputCommand()) return;
  try {
    await i.deferReply({ flags: MessageFlags.Ephemeral }); // first, before any I/O
    await respond(i, render(await api.getTeam(i.options.getString('team', true), i.user.id)));
  } catch (err) {
    log.error({ err, interactionId: i.id });
    await respond(i, 'Something went wrong. Try again in a minute.').catch(() => {});
  }
});
```

`api.getTeam` sends the service credential, the caller's id and a timeout. Autocomplete can't be deferred, so answer it from a cache or with an empty list. Interaction responses aren't bound by the 50 requests-per-second global limit, but 10,000 requests answered with 401, 403 or 429 within 10 minutes get the IP temporarily banned.

### UX flows

Choose ephemeral or public when you defer; the later edit can't change it. A modal must be the first response, so show it before deferring and defer the submit instead. Put each text input in a label with limits (`setMaxLength`), validate on submit, and name the failing field. For remove, transfer or promote, reply with Confirm and Cancel buttons that expire, then edit the message to show the result without buttons. Errors should say what to do next: link the account, ask the owner, or try again later. When a command needs a linked account, reply with a link button to your site.

### Data model

```sql
CREATE TABLE discord_links (
  discord_user_id text        PRIMARY KEY,   -- snowflake kept as text
  user_id         uuid        NOT NULL UNIQUE REFERENCES users(id),
  linked_at       timestamptz NOT NULL DEFAULT now()
);
-- audit_log gets: actor_id (the linked user), via = 'discord', source_ref = interaction id
```

Link accounts through Discord OAuth2 with the `identify` scope and a `state` value bound to the signed-in web session. Discord sends ids as strings because they are 64-bit; JavaScript numbers lose precision past 2^53. Make button actions conditional on current state (`UPDATE teams SET owner_id = $3 WHERE id = $1 AND owner_id = $2`), so a double press or a stale message changes nothing the second time. Record every bot action with the real actor and the interaction id.

## Common mistakes

- Calling `showModal()` after `deferReply()`: a modal must be the first response.
- Reading `interaction.member` in DMs, where only `interaction.user` is set.
- Keying users by username or display name instead of the snowflake id.
- Sharing one Discord application between development and production, so a development deploy can replace production's global commands.
- Running two copies of the bot on one token (an extra replica or overlapping deploys), so both handle each interaction and one fails with 40060.
- Logging raw interaction payloads, which include a token that can post follow-ups for 15 minutes.
- Leaving component collectors without a `time` limit, so listeners outlive their buttons.

## Notes for reviewers

- Two processes on one token both receiving each interaction comes from community reports, not Discord's docs.
- "Autocomplete can't be deferred" comes from the discord.js guide; Discord's docs list no deferred autocomplete response.
- The discord.js release that added `LabelBuilder` and deprecated text-input action rows wasn't pinned down (around 14.22 to 14.24, with @discordjs/builders 1.12 or later); `ephemeral` was deprecated in 14.17.0 and `fetchReply` at an unconfirmed later release.
- The discord.js permissions guide tells bots not to re-implement Discord's command permissions; this card's server-side checks cover the app's own data (team ownership), which Discord doesn't know about.
- Discord doesn't document whether it checks a returned custom_id against the original message, so the card treats it as untrusted.
- `allowedMentions` on interaction replies wasn't tested here.
- Discord's developer docs now live on docs.discord.com (301 from discord.com/developers/docs).
