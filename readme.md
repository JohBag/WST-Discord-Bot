# Warseeker Bot

A custom AI-powered Discord bot developed for the World of Warcraft guild 'Warseeker Tribe'. While built for our guild, the codebase is open and freely available to anyone who wants to run their own instance.

## Features

* **AI chat:** Talk to the bot by mentioning it or using its nickname. It can also generate pictures, start votes and look things up on the web when asked.
* **Warcraft Logs:** New raids are posted automatically and updated while they are being live-logged. `/log` posts any other report from its link. A post shows the bosses killed, the best pulls and who took part as which spec. Raids uploaded as personal logs by the uploaders listed in `config.json` count too.
* **Raid and event sign-ups:** Officers post a raid or event with `/event create`, for WoW retail or WoW Forever, once or every week. Members sign up with one click as the character they saved with `/characters`, and the post lists tanks, healers and DPS with their spec. Each post gets an entry in the server's Events tab, a ping an hour before the start, and an export for inviting the raid in game. Details in `docs/events.md`.
* **Reminders:** `/remind` sets a reminder (`2h`, `fri 19:30`) that Botty posts in the channel with a ping, in his own words. Officers can also remind the channel or a role. `/reminders` shows and cancels them, and you can ask Botty in chat too.
* **Votes:** `/vote` opens a form and posts a vote with buttons, with names shown or hidden, and one pick each or several. Whoever started it can edit or close it from the post.
* **Music:** `/music` opens a private control panel for playing songs from the `music/` folder in your voice channel: play/pause, skip, stop, a playlist and song picker (pick, then press Play), and a mode button to play everything, repeat one song or play a song once. Each folder inside `music/` is a playlist, and "All songs" plays everything shuffled.
* **Guess the Word:** A guessing game in one channel. Botty picks something from Warcraft and members ask yes/no questions about it until someone names it. Details in `docs/weekly-word.md`.
* **Ranks:** New members get a starting role. Officers move members up or down a rank with `/promote` and `/demote`, or by right-clicking a member.

## Prerequisites

* **Node.js:** Version 22.0.0 or higher.
## Installation

1.  **Clone the repository:**
    ```bash
    git clone https://github.com/JohBag/WST-Discord-Bot.git
    cd WST-Discord-Bot
    ```

2.  **Install dependencies:**
    ```bash
    npm install
    ```

### Configuration

The `config/` directory ships with a working configuration for our guild. Edit these files to point the bot at your own server:

* `config.json` (Guild and channel IDs, model names, and per-channel behaviour). The chat model can be a Claude (`claude-*`) or Gemini (`gemini-*`) model. `chat.webSearch` lets it look up current information on the web, at a small cost per search.
* `prompt.txt` (The AI system prompt)

To run a separate test bot locally, put the settings that differ in `config/config.local.json`. It is git-ignored and merged over `config.json` when present.

Create a `.env` file in the project root with your API keys (see `.env.example`). The Anthropic key is used for chat with a Claude model and the Gemini key for pictures (and chat with a Gemini model).

## Setup

Build the bot and register its slash commands with Discord. Re-run `deploy-commands` whenever commands are added or changed; it replaces the full set, so `delete-commands` is only needed to remove them all.

```bash
npm run build
npm run deploy-commands
```

## Running the Bot

```bash
npm run build && npm start
```

In production the bot runs under [PM2](https://pm2.keymetrics.io/), which restarts it if it crashes:

```bash
pm2 start dist/bot.js --name botty --node-args="--env-file=.env"
```

## Deploying to the VM

`scripts/vm.mjs` runs maintenance commands on the bot's VM over SSH. It expects an SSH host alias `wst-vm` in `~/.ssh/config` that logs in as the user running the bot.

```bash
npm run deploy          # Pull main, install, build and restart the bot
npm run logs            # Show the last 50 lines of log.txt (npm run logs -- 200 for more)
npm run vm -- follow    # Stream log.txt live
npm run vm -- status    # Deployed commit and pm2 status
npm run vm -- restart   # Restart the bot without deploying
npm run vm -- commands  # Register slash commands for the production bot
npm run vm -- music     # Copy the local music/ folder to the VM
```

Music files are not in the repository: put them in the git-ignored `music/` folder and copy them over with `npm run vm -- music`.

## Comparing models and prompts

To try other models or prompts before switching, reply to saved conversations with each and compare the results blind. Everything is kept in the git-ignored `eval/` folder, since the conversations are real messages from the server.

```bash
npm run vm -- chats     # Export the 20 most recent conversations Botty replied to (chats --count 40 for more)
npm run compare         # Reply to each with every variant and write a comparison page
```

The first run creates `eval/variants.json`, which lists the model and prompt file of each variant, optionally with `"webSearch": true`. You can also add your own conversations as JSON files in `eval/conversations/`. The page in `eval/results/` shows the replies in random order: pick a favourite for each conversation, then reveal which variant wrote what along with the totals.
