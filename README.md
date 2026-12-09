# Word Bomb Prompt Bot

A Discord bot that runs Word Bomb's prompt game in a channel, the same `/prompt` game as the Word Bomb Discord bot. Every prompt and every solve check comes from the Word Bomb Dictionary API, so prompts are made exactly the way the game makes them.

It uses [discord.js](https://discord.js.org) and the Dictionary API's `/v1/prompts`, `/v1/check` and `/v1/scenarios`, nothing else.

## How it plays

- An admin runs `/prompt` in a channel and the bot posts a prompt. The first player to type a word that fits it scores, the bot reacts ✅ and posts the next prompt with the last solve under it.
- A solve is worth the word's letters past four, at least 1, and double in Lipogram and Double Prompt.
- Modes rotate: Original for 50 prompts, a scenario, Chain for 50, another scenario, and around again. A scenario lasts 20 prompts (Lipogram and Size Limit 10) and is picked from 23, skipping the ones that don't work in the game's language.
- Chain prompts come from the word just solved, and in Chain and the Single Prompt modes a word can't be played twice.
- A Single Prompt mode keeps one prompt the whole way through.
- A word that isn't real, was played already or breaks the prompt's rules gets ❌. The 4th miss in a row gets 💔, and the 5th gets 🛑 and the player's words don't count for 2 minutes. After 10 misses on one prompt, the bot skips it.
- Multi Language (the default) takes a word in any of 17 languages with accents folded, and shows which accented letters count for the prompt's letters.
- `/prompt language mode` picks the language and plays only one mode, `/prompt` again stops it, and `/leaderboard` shows the server's points.

## Run it

You need Node 22.12 or newer.

1. Make an application at https://discord.com/developers/applications. On its **Bot** page, copy the token and turn on **Message Content Intent**.
2. Invite it to your server with this link, after putting your application id in it:

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_APPLICATION_ID&scope=bot+applications.commands&permissions=274878024768
   ```

   That's View Channels, Send Messages, Send Messages in Threads, Embed Links, Attach Files, Read Message History and Add Reactions.
3. Make a Dictionary API key in the Applications tab at https://wordbomb.io/bots (level 20 and up), and copy it once you've accepted the rules.
4. Copy `.env.example` to `.env` and paste both in:

   ```
   DISCORD_TOKEN=...
   WORDBOMB_API_KEY=wbt_...
   ```

5. Install and start it:

   ```sh
   npm install
   npm start
   ```

6. Run `/prompt` in a channel. Discord can take a minute to show new commands the first time.

`npm run dev` restarts it when you change a file.

## How it works

| File | What it does |
|---|---|
| `bot.ts` | The Discord side: `/prompt` and `/leaderboard`, reading messages, reactions, and turning each turn into an embed |
| `src/game.ts` | One channel's game: modes, turns, solves, misses and points |
| `src/phases.ts` | Every mode, the languages and the rotation |
| `src/rules.ts` | Checks a word against the prompt's rules before asking the API, points, and the prompt's text |
| `src/api.ts` | A small Dictionary API client |

- Every turn asks `/v1/prompts` with the mode's scenario (or `chain: "random"`), the turn (Original prompts get harder across its 50), the last 200 prompts in `exclude` so none come back, and in Chain the last solve as `after`.
- A word reaches `/v1/check` only once it passes the prompt's rules in `src/rules.ts`, so chat doesn't spend your checks. In Multi Language the bot judges the prompt itself and asks `/v1/check` only which of the languages take the word.
- The API never tracks played words, so the game keeps its own list for Chain and Single Prompt.
- License plate pictures are uploaded with the message, so the picture's link doesn't give the letters away.
- Games and points live in memory and start over when the process restarts.

## Limits

A Dictionary API key allows 30 calls a minute on each route, and 5,000 prompts and 5,000 solve checks a day. A few busy channels fit. When checks run out for a minute, the bot ignores words until they're back. Your numbers are on the Limits page of your key.

## Rules

Follow the Dictionary API rules you accepted with your key: one key per person, nothing that helps anyone cheat in Word Bomb, and no copying the dictionary.

## Tests

```sh
npm test
```

They play turns against a fake channel and a fake API: chain prompts following the solve, repeats, misses and skips, Single Prompt, Lipogram's double points, Multi Language and a channel the bot can't post in.

## License

MIT
