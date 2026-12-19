# CLAUDE.md — telemach-bot

Personal Telegram bot that forwards messages and voice transcripts to email. Single Node.js 26 / TypeScript process, long-polling against Telegram, SQLite for state, Resend for email, and OpenRouter for transcription, subjects, cleanup and events. Runs in one Docker container with a bind-mounted `/data` volume.

## Where things live

```
src/
├── index.ts                # entry: load config, init db, start bot
├── config.ts               # zod-validated env parsing
├── lib/{errors,logger}.ts  # TransientError/FatalError + withRetry; pino
├── db/                     # SQLite (better-sqlite3); schema bootstrapped on connect
├── bot/
│   ├── index.ts            # grammy wiring (commands, callback queries, message handler)
│   ├── auth.ts             # decideAction(user, input) → typed Action union
│   ├── reactions.ts        # markReceived/Working/Done/Failed (👀 ✍ 👍 💩)
│   ├── media-group.ts      # in-memory debounce buffer keyed by media_group_id
│   ├── message-links.ts    # separate Telegram text, note and web destinations
│   ├── email-composer.ts   # pure: builds the Resend payload
│   ├── subject-prompt.ts   # pure: prompt + sanitize + fallback
│   ├── onboarding.ts       # /start, /register, plain-message gate
│   ├── admin.ts            # approve/reject DM + callback handlers
│   └── forward.ts          # main orchestration: classify → download → (transcribe|attach) → subject → send
└── services/
    ├── telegram-files.ts   # getFile + CDN download, 20MB cap
    ├── transcription.ts    # OpenRouter /audio/transcriptions (base64 JSON body)
    ├── openrouter-chat.ts  # shared chat requests for subjects, cleanup and events
    ├── link-preview.ts     # bounded HTTP(S) requests to public DNS destinations
    ├── page-metadata.ts    # title and excerpt extraction with htmlparser2
    └── resend.ts           # Resend email send
tests/                      # mirrors src/, plus tests/helpers/{temp-db,fake-ctx}.ts
docs/superpowers/
├── specs/2026-05-18-telegram-email-bot-design.md   # original forwarding design
└── plans/2026-05-18-telegram-email-bot.md          # how it was built
```

Read the spec before changing behavior. Read the plan if you need to understand *why* a thing is split the way it is.

## Conventions

- **TDD by default.** Pure modules and service wrappers should have failing tests first, then implementation.
- **Conventional commit messages** with scope: `feat(bot):`, `feat(services):`, `feat(db):`, `feat(lib):`, `chore:`, `build:`, `docs:`.
- **GPG signing is on.** Commits prompt for a YubiKey tap. If a commit hangs at `gpg failed: Operation cancelled`, the user needs to tap the key — don't `--no-gpg-sign` without explicit permission.
- **ES modules.** TypeScript uses NodeNext. Use `.js` extensions for relative imports.
- **Strict TypeScript.** `noUncheckedIndexedAccess` is on. Tests pass `ctx as any` to handlers but production code should not.

## Error model (important)

Two error classes in `src/lib/errors.ts`:

- `TransientError` — `withRetry(fn, { delaysMs })` retries these (5xx, network blips, Telegram 429).
- `FatalError` — `withRetry` rethrows immediately (4xx, file-too-large, empty transcript, invalid email).

The forward handler retries file downloads, transcription and delivery with `withRetry`. A final failure produces a 💩 reaction and an audit row.

Subject generation, expansion, calendar extraction and link previews are optional. Each gets one attempt and returns `null` on failure. They run in parallel. Chat requests have a ten-second timeout. Each preview has a three-second deadline across all hops. Keep raw URLs, page data and chat responses out of logs.

## Known type-safety compromises

- **`tests/**` uses `ctx as any`** to satisfy minimal-ctx interfaces. Production code does not need this — grammy's `Context` is structurally assignable to `MinimalCtx` (onboarding), `AdminCallbackCtx` (admin), and `ReactCtx` (reactions, after we narrowed it to the 4 emojis we use).
- **`src/bot/forward.ts` `safeApiReact`** casts the emoji to `any` because grammy's reaction emoji union is narrower than our 4-emoji set. Behaviorally safe since we only ever pass one of those 4.

## Running

```bash
npm ci
npm test           # external services mocked at provider boundaries
npm run typecheck
npm run lint       # biome check, fails on warnings
npm run lint:fix   # auto-fix lint + format issues
npm run build      # tsc + cp schema.sql to dist/db/
npm run dev        # tsx watch
```

**Style is enforced by Biome** (`biome.json`). Auto-formats on `lint:fix`. CI fails on warnings, so don't merge a PR with new ones.

CI runs without provider credentials. Use the compiled preview service to smoke-test public HTML without polling Telegram or sending email.

## Docker

`Dockerfile` is two-stage, non-root (`USER node`, UID 1000). The bind-mounted host `./data` directory needs UID 1000 ownership — see README quick start.

## Auth state machine

```
(no row)         ─ /start ──────────► PENDING_EMAIL
PENDING_EMAIL    ─ /register email ─► PENDING_APPROVAL
PENDING_APPROVAL ─ admin approves ──► APPROVED
PENDING_APPROVAL ─ admin rejects ───► REJECTED
```

The admin can use `/revoke` to reject an approved user or `/reset` to return a user to `PENDING_EMAIL`. Albums persist in `media_group_pending` including caption link entities. Older rows still replay using plain text.

## Things deliberately not implemented (v1)

- Files larger than 20 MB
- Edited-message re-send
- Email threading
- Inbound email replies
- Web admin UI
- Per-user provider/model preferences
- I18n

If a task touches one of these, check the spec — it might explicitly be out of scope.

## v1.1 features (shipped after initial v1)

- **Calendar attachment** (`src/bot/ics-builder.ts`, `src/bot/event-prompt.ts`, `src/services/event-extraction.ts`): when a message contains a date, an `.ics` file is attached to the email. Controlled by `EVENT_MODEL` env var (defaults to `OPENROUTER_MODEL`).
- **Per-user timezone** (`/timezone` command in `src/bot/timezone-cmd.ts`, wired in `src/bot/index.ts`): approved users can run `/timezone Europe/London` to change their IANA timezone (default `Europe/Warsaw`). Affects calendar invite times.

## Notes and links

- Preserve short, single-line subjects (≤ 80 characters) and the original message body. Append a cleaned rendition only if it differs from the note. `EXPANSION_MODEL` defaults to `OPENROUTER_MODEL`.
- `prepareMessage` separates link targets from prose before any chat model calls. Link-only messages skip chat entirely. Use the first page title or hostname when a bare URL exceeds the subject limit.
- Only links from Telegram text or captions can trigger a request. Validate each redirect and DNS result inside the socket lookup path. Keep fetched content out of model inputs and calendar extraction. See [Link previews](README.md#link-previews) for limits and controls.
