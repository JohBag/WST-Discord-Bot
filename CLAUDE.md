# CLAUDE.md

Discord bot for the WoW guild Warseeker Tribe: AI chat (Claude or Gemini), slash commands, and Warcraft Logs report embeds. TypeScript (ESM, NodeNext), compiled to `dist/` with `tsc`.

**Mode: hands-on.** The repo is public and deploys are live, so discuss changes before
making them (overrides the AI-driven default in `C:\Home\Projects\CLAUDE.md`).

## This repository is public

- Never commit secrets. API keys live only in `.env` (see `.env.example`), loaded with `node --env-file=.env`.
- Do not read `.env`, `config/secrets.json` or any other credential file, locally or on the VM. Check that a variable is set without printing its value.
- `config/config.json` and `config/prompt.txt` are committed on purpose and must stay free of secrets.
- `eval/` is git-ignored because it holds real guild conversations exported for model comparisons. Never commit or publish anything from it.
- Never commit anything personal: Johan's own words, chat excerpts, guild members' messages (2026-11-11). `docs/issues.md` quotes Johan's notes, so it is git-ignored and stays local. Commit messages and committed docs describe what changed, not what was said.
- Keep machine-specific details (IP addresses, usernames) out of committed files. The VM is reached through the SSH alias `wst-vm`, defined only in the local `~/.ssh/config`.

## Docs

`docs/roadmap.md`: what's built, what's parked (memory among them) and what was deliberately left out. Read it before working on chat features, and update it in the same commit when a decision changes.

## Commands

```bash
npm run build     # Wipe dist/ and compile
npm test          # Build, then run every *.test.ts (compiled into dist/)
npm start         # Run the bot locally (needs .env)
npm run deploy-commands / delete-commands   # Register or remove slash commands with Discord
npm run compare   # Reply to the conversations in eval/conversations/ with each variant in eval/variants.json, write a blind comparison page to eval/results/
```

## Layout

All source is in `src/` and compiles to `dist/` with the same structure (`src/bot.ts` becomes `dist/bot.js`, which pm2 runs). Tests sit next to the code they cover as `*.test.ts`.

- `bot.ts`: creates the client, wires events through `safeHandler` and loads commands. `core/clear-log.js` must stay its first import.
- `commands/`, `events/`: slash commands and right-click commands on a member (`data` builder plus `execute`, typed by `BotCommand`) and Discord event handlers (`BotEvent`). Each folder's `index.ts` lists what gets loaded, so a new command or event must be exported there.
- `core/`: shared plumbing. `config.ts` loads config and secrets, `log.ts` writes to the console and `log.txt`, `storage.ts` reads and writes JSON files in `config/` (a missing file reads as empty, one that won't parse throws, and writes go through a temporary file), `message.ts` builds and sends messages, `user-error.ts` marks errors whose message should be shown to the user.
- `ai/`: AI providers behind one interface. `chat.ts` picks Claude or Gemini from the model name (`claude-*` or `gemini-*`), `conversation.ts` has the shared types and message formatting, `tools.ts` the tools the model can call as JSON Schema. Both providers can also search the web on their side when `chat.webSearch` is on. Images always use Gemini.
- `tools/`: developer scripts, not loaded by the bot. `compare.ts` and `export-chats.ts` are the model and prompt comparison. `channel-stats.ts` reads every channel's history for the channel activity report, and `channel-stats-report.ts` does its counting and writes its page.
- `features/`: one folder per feature. `chat/` decides when and why to reply (`should-respond.ts`: asked directly or joining in at random, which adds a line to the prompt in `situation.ts`. In channels where it answers everything it stays out of messages that reply to or ping someone else), builds the conversation (the channel back to the last long pause, within the limits in `chat.history`. A direct reply keeps at least `minMessages` across a pause, a random one doesn't, and the model sees each kept pause as a line like "(14 hours later)". `describe.ts` turns mentions, replies, pictures and link previews into text, shared with the chat export, and the newest 3 pictures are sent as images), and writes one reply per channel at a time (`reply-queue.ts`: it waits while anyone in the channel shows "is typing", up to 10 seconds, and pings that arrive while it writes get a single follow-up, which sees the earlier reply right after the last message that reply had read), `votes/` handles button votes, `ranks/` promotes or demotes a member one rank for officers (`config.roles`: the Officer role and the ranks Visitor, Probationer, Member, lowest first. New members get the first), `warcraft-logs/` talks to the Warcraft Logs GraphQL API (`raids.ts` finds raid nights across guild and uploader reports and merges duplicates, `auto-post.ts` polls for new raids and edits its posts while they are live-logged, remembering them in the git-ignored `config/warcraft-logs-posts.json`), `reminders/` is `/remind` and the chat's reminder tools (`store.ts` the git-ignored `config/reminders.json` and who may set, see and cancel what, `time.ts` reading durations and server times, `deliver.ts` the 30-second timer that posts due ones reworded by the model, `format.ts` their text), `music/` plays files from the git-ignored `music/` folder in voice channels by piping them through ffmpeg as Ogg Opus. Each subfolder is a playlist, and the panel's mode decides what happens when a song ends (continue, repeat or stop). `loudness.ts` measures each song once in the background (cached in the git-ignored `config/music-loudness.json`) and turns it up or down to the same loudness, then the volume scales them all. A song not measured yet is normalized while it plays instead. The volume starts at `music.volume` and the panel's volume menu sets it from 1 to 20% (`volume.ts`, saved per guild in the git-ignored `config/music-volumes.json`). Since ffmpeg sets the volume, a change restarts the song from where it was. ffmpeg comes from the `ffmpeg-static` npm package, since the VM's Debian 11 can no longer install packages reliably. `events/` is raid and event sign-ups (`docs/events.md`): `games.ts` has both games' classes, specs and the role each signs up as, `characters.ts` the characters members save (git-ignored `config/characters.json`, one main per game), `eu-realms.ts` the EU realms a retail character can be on (rebuilt from the addon's LibRealmInfo with `scripts/eu-realms.mjs`), `character-panel.ts` the private `/characters` panel, `store.ts` events and the sign-up rules (git-ignored `config/events.json`), `post.ts` the sign-up post, `post-queue.ts` the order its redraws land in (a click redraws through its own reply, which message edit rate limits do not slow), `event-actions.ts` creating events (`/event create`, a form), answering, the officers' Manage panel and closing sign-ups at the start, `calendar.ts` each post's entry in the server's Events tab, `interest.ts` signing up members who click Interested on it (direct message with a link to the post), `export.ts` the roster as JSON for the Raid-Helper Helper addon, `series.ts` weekly raids (git-ignored `config/event-series.json`), `reminders.ts` the ping an hour before, `logs.ts` linking a raid's post to its Warcraft Logs report (called from the auto-post), `when.ts` reading start times in EU server time, and `emoji.ts` the spec, role and ready check icons, uploaded once to the bot's own Discord application (spec icons from Blizzard's icon server, the ready check marks from the game's textures fetched from wago.tools and decoded by `texture.ts`, the role icons our own PNGs in `assets/role-icons/`, drawn by `scripts/role-icons.py`, which needs Python with Pillow).

Commands can return text or message content (embeds, components) to keep as their private reply, or throw `UserError` to show a message. Buttons and menus with IDs starting with `music-panel:` go to the music panel, buttons, menus and forms starting with `characters:` to the character panel, those starting with `event:` to event sign-ups, and menus starting with `reminders:` to the reminder list; all other buttons are treated as votes. A command with `defer: false` answers by itself (to open a form, which has to be the first reply) instead of getting a private reply started for it.
- `config/config.json`: the production config (guild/channel IDs, model names, per-channel settings), typed by `Config` in `src/types.ts`. A git-ignored `config/config.local.json` is deep-merged over it when present, for running a local test bot. Never put test values in `config.json`.

## Production

The bot runs on a Debian VM under pm2 (process name `botty`), from `~/wst`, using Node 22 installed through nvm. Non-interactive SSH sessions use the system Node 18 unless `~/.nvm/nvm.sh` is sourced first, which `scripts/vm.mjs` does.

```bash
npm run deploy          # Pull main, npm ci, build, pm2 restart
npm run logs            # Last 50 lines of log.txt (npm run logs -- 200 for more)
npm run vm -- follow    # Stream log.txt
npm run vm -- status    # Deployed commit and pm2 status
npm run vm -- restart   # Restart without deploying
npm run vm -- commands  # Register slash commands for the production bot (after adding or changing a command)
npm run vm -- music     # Copy the local music/ folder to the VM
npm run vm -- chats     # Export recent conversations Botty replied to into eval/conversations/ (needs the production token, so it runs there)
npm run vm -- channel-stats  # Count each channel's messages over the last year into the git-ignored reports/ (a sortable page and JSON, no message content)
```

`log.txt` is cleared every time the bot starts, so read it before restarting or deploying when investigating a problem. pm2 keeps its own copy of stdout in `~/.pm2/logs/`.

Deploys pull from `origin/main`, so changes must be pushed first. Ask before pushing, and wait for CI to pass on the pushed commit (`gh run list -L 1`) before deploying.

Production runs npm 10 (Node 22), which rejects lock files written by npm 11 when optional peer dependencies are involved. After changing dependencies, regenerate the lock file with `npx npm@10 install --package-lock-only`.
