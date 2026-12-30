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

Anything that calls a model with an API key costs real money, `npm run compare` and test scripts included. Ask before running it, with an estimate. Test prompts on a Claude subscription instead: `claude -p` with `ANTHROPIC_API_KEY` unset.

## Layout

All source is in `src/` and compiles to `dist/` with the same structure (`src/bot.ts` becomes `dist/bot.js`, which pm2 runs). Tests sit next to the code they cover as `*.test.ts`.

- `bot.ts`: creates the client, wires events through `safeHandler` and loads commands. `core/clear-log.js` must stay its first import.
- `commands/`, `events/`: slash commands and right-click commands on a member (`data` builder plus `execute`, typed by `BotCommand`) and Discord event handlers (`BotEvent`). Each folder's `index.ts` lists what gets loaded, so a new command or event must be exported there. Botty tells members what he can do from the list in `config/prompt.txt`, so add new features to it.
- `core/`: shared plumbing. `config.ts` loads config and secrets, `log.ts` writes to the console and `log.txt`, `storage.ts` reads and writes JSON files in `config/` (a missing file reads as empty, one that won't parse throws, and writes go through a temporary file), `message.ts` builds and sends messages, `user-error.ts` marks errors whose message should be shown to the user, `officer.ts` is the one check for officers, `components.ts` lays out a row of buttons, `interactions.ts` has what private panels and forms share, `live-post.ts` redraws a post that members click on (in turn, through `post-queue.ts`), `frame.ts` builds posts in Discord's newer layout (sign-ups and votes) and fits lists into them, `embed.ts` has what the log post's embed needs, `posting.ts` checks that Botty can post in a channel, `colors.ts` has the posts' colours, `when.ts` reads and writes times in EU server time.
- `wow/`: what the features know about the game: both games' classes, specs and roles (`games.ts`), the spec, role and ready check icons as emoji (`emoji.ts`, `texture.ts`) and the EU realm list.
- `ai/`: AI providers behind one interface. `chat.ts` picks Claude or Gemini from the model name (`claude-*` or `gemini-*`), `conversation.ts` has the shared types and message formatting, `tools.ts` the tools the model can call as JSON Schema. Both providers can also search the web on their side when `chat.webSearch` is on. Images always use Gemini.
- `tools/`: developer scripts, not loaded by the bot. `compare.ts` and `export-chats.ts` are the model and prompt comparison. `channel-stats.ts` reads every channel's history for the channel activity report, and `channel-stats-report.ts` does its counting and writes its page.
- `features/`: one folder per feature. Most files open with a comment saying what they do, so read that first. Events are described in `docs/events.md`, votes in `docs/votes.md`, raid logs in `docs/warcraft-logs.md`, the guessing game in `docs/weekly-word.md`, chat and rank decisions in `docs/roadmap.md`. In `features/events/`, `actions.ts` sends each click on to `form.ts` (creating), `manage.ts` (officers) or `signup.ts` (members), `post.ts` draws the post, `post-updates.ts` sends and redraws it, and `timer.ts` runs what happens by the clock. Features keep their state in git-ignored JSON files in `config/`. ffmpeg comes from the `ffmpeg-static` npm package, since the VM's Debian 11 can no longer install packages reliably.

Commands can return text or message content (embeds, components) to keep as their private reply, or throw `UserError` to show a message. Buttons and menus with IDs starting with `music-panel:` go to the music panel, buttons, menus and forms starting with `characters:` to the character panel, those starting with `event:` to event sign-ups, menus starting with `reminders:` to the reminder list and those starting with `vote:` to votes (the `routes` table in `events/interaction.ts`). All other buttons go to votes too: before 2026-12-30 a vote's buttons had the option's text as their ID. A command with `defer: false` answers by itself (to open a form, which has to be the first reply) instead of getting a private reply started for it.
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
npm run vm -- words     # Copy the guessing game's word list to the VM. Never open or print config/weekly-words.json, so whoever runs the bot can play
npm run vm -- chats     # Export recent conversations Botty replied to into eval/conversations/ (needs the production token, so it runs there)
npm run vm -- channel-stats  # Count each channel's messages over the last year into the git-ignored reports/ (a sortable page and JSON, no message content)
```

`log.txt` is cleared every time the bot starts, so read it before restarting or deploying when investigating a problem. pm2 keeps its own copy of stdout in `~/.pm2/logs/`.

Deploys pull from `origin/main`, so changes must be pushed first. Ask before pushing, and wait for CI to pass on the pushed commit (`gh run list -L 1`) before deploying.

Production runs npm 10 (Node 22), which rejects lock files written by npm 11 when optional peer dependencies are involved. After changing dependencies, regenerate the lock file with `npx npm@10 install --package-lock-only`.
