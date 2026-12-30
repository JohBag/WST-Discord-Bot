# Votes

How votes work and why. Decisions are dated. This repo is public: describe situations, never quote
guild members or name them.

**Reference:** the sign-up posts (`docs/events.md`). A vote is started, changed and closed the same way
as an event.

**Success test:** whoever started a vote can fix a typo, add an option or close it from the post itself,
without a command or a message ID. Anyone can see at a glance which option is ahead, how many people
voted and whether they may pick more than one.

## Decided (2026-12-30)

- **`/vote` opens a form:** title, options (one per line), how many each member can pick (as many as
  they like, or one) and names (shown or hidden). The post goes where the command was used, and the
  private reply links to it. A form that's turned down says why, with Try again to reopen it filled in.
- **The post:** title, "Pick as many as you like" or "Pick one", "Names are hidden" when they are, how
  many people voted, then a list per option with its count and the names in the order they voted,
  separated by commas. Each option has its own Vote button beside it. Who started it and Manage are at
  the bottom. Counts are in parentheses, or they read as part of the option.
- **Discord's newer layout** (Components V2, `core/frame.ts`), as on the sign-up posts. The buttons can sit
  beside their option, and there's a small gap between the texts, which an embed can't do.
- **Up to 11 options** of at most 80 characters: Discord allows 40 blocks in a post, and an option with
  its button takes three. The most on any vote saved so far was 8.
- **Clicking** an option picks it, and clicking it again takes it back. With one pick each, another
  option moves the vote. A click only updates the post, as on events. When names are hidden the post
  can't show the member what they picked, so a private reply does.
- **Manage** is for whoever started the vote and for officers: Edit, and Close voting or Open voting. A
  closed vote keeps its post, greyed out, with Manage.
- **Edit** changes the title and the options, their order too. An option that's still in the list keeps
  its votes, and one that was removed loses them, as the form says. When one with votes is gone and there
  are new ones, Botty asks whether to move its votes to the one written most like it: it can be a typo
  fixed or a different option. Dismissing the question saves nothing.
  One answer goes for every option changed in that edit, so two different cases take two edits.
- **Pick one and hidden names are fixed when the vote starts,** so nobody's hidden vote is shown later.
- **Hidden names can be changed like any other vote.** Botty therefore stores who picked what. Whoever
  runs the bot could look it up, members can't.
- **A list too long for the post** ends in "+N more", as on events. The counts stay right.
- **Custom emoji** can't be picked in a form, so they're typed as `:name:` and turned into the server's
  emoji.
- **`/vote-edit` is gone.** Manage replaces it.
- **In chat**, Botty starts a vote for whoever asked for it, and it's theirs to manage.

## Votes from before

They keep working. Their buttons carry the option's text instead of an ID, so a click on one finds the
vote by its message, and redraws the post in the new look with Manage. Those with more than 11 options would no
longer fit, but there are none. Those saved without who started them can be managed by officers. Old votes with
hidden names stored who had voted but not for what: their counts stay, and those members can't vote again.

## Not doing

- **Closing at a set time.** Not asked for. Whoever started it closes it.
- **Discord's own polls.** They can't be changed once posted.
