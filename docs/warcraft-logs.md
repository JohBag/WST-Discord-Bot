# Warcraft Logs posts

How raid logs are posted and why. Decisions are dated. This repo is public: describe situations, never
quote guild members or name them.

**Reference:** the sign-up posts (`docs/events.md`), for the roles' names, icons, colours and dates.

**Success test:** the log of a raid and its sign-up post read as the same raid: same role names, same
icons, same date. It's clear at a glance which bosses died.

## How it works

- Botty checks the guild's logs, and the personal logs of the uploaders in `config.json`, every few
  minutes and posts each new raid in the log channel (`warcraftLogs.channelId`). The post is updated
  while the raid is being logged. Reports of the same raid by several people count as one.
- The retail raid whose time the log overlaps gets a link to it on its sign-up post (`docs/events.md`).

## Decided (2026-12-30)

- **The post:** the raid's name, linking to the log. The start in each reader's own time zone. The
  bosses per difficulty, a tick for a kill, a cross and the lowest health reached for the others. Then
  DPS, Healers and Tanks side by side, each with its icon and its count in parentheses, and every player with their spec's
  icon. The footer says who logged it, and that it's live while it is.
- **DPS, Healers, Tanks** in that order, the longest list first, so the columns look balanced. The
  sign-up posts keep Tanks first: their lists are stacked.
- **Someone who switched role during the raid is listed once**, under the role they played the most
  fights as, with the spec they played the most.
- **Gold**, as retail sign-ups. Discord shows the columns as one list on phones.
- **`/log` takes a link or an ID** and does what the automatic post does. It's for logs Botty can't find
  himself, such as someone else's personal log. A raid that's already posted gets its post updated
  instead of a second one, a raid in progress keeps being updated, and the raid's sign-up post gets the
  link. The private reply links to the post.
- **A log given with `/log` can be another group's,** such as a pick-up raid the same evening. It only
  counts as a raid that's already posted when the two logs share a boss pull (the same boss, begun within
  30 seconds), and only gets linked from a sign-up post when at least half of those signed up are in it.
  Otherwise it gets a post of its own. Of several logs Botty found by himself,
  the guild's is shown, then the one with the most pulls. Once one was given with `/log`, the one with the
  most pulls is shown: the guild's own may have stopped halfway.
- **Botty checks a log given with `/log` for new pulls** until four hours after its last one. The post stops
  saying it's live after 30 minutes without.
- **Only raids are kept track of.** `/log` with a dungeon log posts it once, and it isn't updated. A log
  without boss pulls is turned down.
- **A list too long for Discord's 1024 characters** loses its icons before any names, in all three columns.

## Not doing

- **Redrawing old posts in the new look.** Only raids still being logged are updated.
