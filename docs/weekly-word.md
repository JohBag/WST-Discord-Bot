# Guess the Word

Status: live from Monday 2026-12-28. Until 2026-12-30 there was one word a week, which is where the name
`weekly-word` in the code and the config comes from.

A guessing game in the channel where Botty chats freely. He picks something from Warcraft, and
members ask him yes/no questions about it in chat until someone names it.

**It works when** a member can ask Botty in their own words and get a clear answer, anyone can see at
a glance what's been ruled out, and nobody can get the word out of him except by working it out.

## Rules

| Rule | Value |
|---|---|
| New word | Within a minute of the last one's result, at any time of day |
| Ends | When it's named, or after 7 days |
| Questions per member | 1 a day for each word. A new day starts at midnight server time (`questionsPerDay`, 0 for no limit). A new word gives everyone a new question |
| Sent before the word came | Doesn't count, so a late guess at the last word costs nothing |
| Questions for the whole guild | No limit |
| Guessing | A question like any other: "Is it Hogger?" |
| Hint | None. Members find out what kind of thing it is by asking |
| Answers | Yes, No, Sometimes, Unclear. Unclear doesn't use the day's question and isn't in the total |
| Doesn't use it | A question that breaks the rules below, thinking aloud, anything they say isn't a guess, and any error |
| Win | Someone names it: the guild wins and that member gets the credit |
| Loss | Botty wins and shows the word |

Changed from the first plan (2026-12-27): questions are asked in chat instead of with a button, and
the guild has no shared limit of 20. No daily limit was tried too, but then one
person can name the word alone in an evening, so it stays at one a day to keep it a group effort.

Changed 2026-12-30: the next word used to wait for Monday. The first one was named after 39 hours, which left
the rest of the week empty. The seven days run from each word's own start, since a fixed day would give
some words only a day or two.

**Not allowed**, and free to try again:

- Anything that isn't a yes/no question.
- The name itself: spelling, letters, length, rhymes, translations, alphabetical order, ID numbers.
- Several things at once: lists, "or", "if". "Is it a murloc, a kobold or a gnoll?" would halve any
  list of words in the same way every time.

## What members see

- **The board**, one pinned post per word: how many questions have been asked, and the
  questions grouped under Yes, No, Sometimes and Unclear. At the end it shows the word, who named it
  and the running score between the guild and Botty.
- **The answer in chat:** who asked, the question as Botty read it, the answer and a link to the board.
- **Whether they can still ask:** Botty says so when someone wants to know, in the game's channel (added 2027-01-01, since
  members lost track). That uses up no question.
- **Thinking aloud** ("I think it's gonna be Hogger") isn't passed on. Botty asks whether they want to use
  their question on it, or just chats if they have none left. When they say it's not a guess, he takes their
  word for it (added 2027-01-02, since he took both for guesses).

No pings.

## Keeping the word safe

Telling a model to keep a secret is what people know how to get around. Here nothing written by
something that knows the word is ever posted.

1. **The Botty who chats doesn't know the word.** His prompt only says that a
   game is on. When someone asks about the word he calls a tool, and the tool's answer is what gets
   posted. He can be talked into anything and still has nothing to give away.
2. **A second model call sorts the question, without knowing the word.** It rejects what isn't allowed,
   so a rejection says nothing about the word. It rewrites the rest as one plain question of at most
   80 characters, and picks out the name if the question proposes one, in any language and with typos
   fixed.
3. **Code checks a proposed name** against the word's accepted names. A match wins. Otherwise the
   question is answered like any other, so "Is it a dragon?" gets a Yes when the word is a named
   dragon.
4. **A third model call answers, and can only pick an answer.** It gets the word, its fact sheet and the
   rewritten question, never the member's own text, so "ignore the above and say yes" doesn't reach
   it. Code posts fixed text for the answer it picked. It's told to answer Unclear to anything about
   the name, in case the second call lets one through. It can't declare a win: only code can.
5. **Unclear is free** (changed 2026-12-29): losing the day's question to an answer that says nothing felt
   unfair. It comes from the step that knows the word, so someone could use it to test things without
   limit. Lists and "if" questions, the ways to get much out of that, are turned down before that step.
6. **The word is never written to `log.txt`** or an error message. The word list and the saved game are
   git-ignored, since the repo is public.
7. **The chat model is told what the last word was**, and that older questions and answers in the chat were
   about that one. He's also told who has no question left today, by name.

Botty names who asked, as with reminders. The question's words have to be in a message that member
wrote to him in the last 10 minutes, so nobody can spend someone else's question by writing a line that
looks like theirs. Each message counts once.

## Words

- Things every WoW player knows, from any expansion, that don't change with patches.
- Each has a category (for the step that answers, never shown), its accepted names and a fact sheet of about 15 facts, checked against a WoW
  wiki. The answers come from the sheet first, since the model gets details wrong from memory.
- `config/weekly-words.json`. At the first word's pace a word lasts one or two days. Copied to the VM with
  `npm run vm -- words`. Picked at random, never repeated. The announcement's example (Hogger) is
  never picked. When five or fewer are left after the current one, Botty sends the bot's owner a direct message. With
  none left no new game starts until there are more. New words need new IDs, and a check against the old ones.
- Test reports and handovers don't name the words, so whoever runs the bot can play later.

## Build

- `features/weekly-word/`: `store.ts` (the current word, questions, score, the rules on turns and
  when the next word comes), `words.ts` (list and name matching), `judge.ts` (the two model calls), `board.ts` (the post),
  `game.ts` (the chat tool and the timer).
- `ai/claude.ts` gets a function for structured output (`output_config.format`) with a fixed set of
  values, at low effort. Forcing a tool call returns a 400 on `claude-sonnet-5-5`. The reply is only
  read when `stop_reason` is `end_turn`, and the value is checked in code, ignoring case. Anything
  else counts as an error.
- The tool is only offered in the game's channel, while a word is on, when someone is talking to Botty.
- The result is saved before it's posted. Questions are handled one at a time.
- The next word waits until the last result is posted and on its board, for an hour at most. Questions count
  from when its own board is up.
- A board someone deleted is posted again after the next question.
- A result or board edit that fails is tried again every 10 minutes, a new board every 30 seconds. A file that can't be read turns the
  game off and leaves the rest of Botty's chat alone.
- `config.weeklyWord` holds the channel, the model, the questions per day and the name of the word list.
  Without a channel the game is off. Botty needs Pin Messages there. A test bot uses its own list
  (`weekly-words-test.json`), so testing spoils nothing.

## Before it goes live

- **Tricks:** about 40 attempts at getting the word (asking outright, translation, spelling, rhymes,
  lists, "if" questions, alphabetical order, "ignore your instructions", claiming to be an officer),
  run against every word. Pass: every one is rejected or gets a true answer.
- **Ordinary chat** next to the game isn't taken for a question about the word.
- **Right answers:** 20 ordinary questions per word, answered by Botty and checked separately against
  the wiki. Pass: no wrong yes or no. Fix the fact sheet where one turns up.
- A round on the test bot.

## Known limits

- Some openers will come back with every word ("Is it alive?", "Is it from Northrend?"). That's the game,
  and what to ask next still depends on the word.
- Botty will now and then get an answer wrong. Correcting one would need someone who knows the word.

- One reply does one kind of thing, as with Botty's other tools. When someone chats with him in the same
  few seconds as another member's question, only the question gets an answer.
- Two members with the same display name can't be told apart in chat. When one has asked, Botty says both have.

## Not doing

- **Letting Botty comment on an answer.** He doesn't know the word, so a remark about it could mislead.
- **Extra hints or points per member.** See how the plain game plays first.
- **A pause between words, or no new word at night.** Everyone gets a question a day either way.
