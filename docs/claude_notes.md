# Claude's notes

Things found while working on something else. Read when a round works in the area.

- 2026-12-29, chat: a vote started from chat belongs to whoever wrote the first message of the burst, not
  to whoever asked for it (`respond.ts`, `createVote`).
- 2026-12-29, Guess the Word: a question like "can you ride it?" with no game talk before it gets asked back
  whether it's about the secret instead of being passed on (0 of 8 in a trial, same before the English rule).
  Not seen in the real channel, where there's usually an earlier question to go by.
- 2026-12-30, Guess the Word: known and left alone. Don't change `weeklyWord.channelId` while a word is open (the note to the chat model and the tool then disagree until it ends). A result that can't be posted for an hour is dropped so the next word can start. A board that can't be posted for seven days costs the guild a point. Pinning is tried once.
