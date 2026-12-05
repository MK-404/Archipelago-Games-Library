<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-light.png">
  <img alt="Archipelago Games Library" src="assets/logo-dark.png" width="420">
</picture>

A searchable list of every game you can play with [Archipelago](https://archipelago.gg), the multiworld randomizer.

**[archipelagolibrary.com](https://archipelagolibrary.com/)**

![Online now](https://img.shields.io/endpoint?url=https%3A%2F%2Farchipelago-games-library-auth.lellone-ciao.workers.dev%2Fonline-badge&cacheSeconds=60)
![Games](https://img.shields.io/endpoint?url=https%3A%2F%2Farchipelagolibrary.com%2Fdata%2Fbadge-games.json&cacheSeconds=3600)
![Tools](https://img.shields.io/endpoint?url=https%3A%2F%2Farchipelagolibrary.com%2Fdata%2Fbadge-tools.json&cacheSeconds=3600)

![Archipelago Games Library](assets/screenshot.jpg)

## What's in it

- Every game from the community spreadsheet, with its status (Stable, Unstable, Broken), download links, setup guides and support threads
- Core games and the ones currently in review
- A separate page for tools, trackers, meta games and hint games
- Search, filters and sorting by name, date added, status or votes
- Log in with Discord to save favorites and vote for the games you like
- 18+ games are hidden unless you turn them on

The data comes from the [Archipelago games spreadsheet](https://docs.google.com/spreadsheets/d/1iuzDTOAvdoNe8Ne8i461qGNucg5OuEoF-Ikqs8aUQZw) and the site rebuilds itself every 4 hours, so new games show up on their own. Covers and banners come from [SteamGridDB](https://www.steamgriddb.com), Metascores, platforms and genres from [RAWG](https://rawg.io).

## Wrong or missing cover?

Open the game on the site and click **Suggest a better cover or banner**. It opens an issue where you can drop the image. Once it's approved it goes live automatically.

Covers are vertical 2:3 (600×900 is ideal), banners are wide, about 3:1 (1920×620 is ideal). Other shapes get cropped from the centre, and blurry or upscaled images won't be accepted.

<img src="assets/artwork-guide.png" width="380" alt="Cover and banner sizes">

Anything else wrong with a game (status, links, name) should be fixed in the spreadsheet, not here.

## Running it locally

```bash
npm install
npm run build   # downloads the spreadsheet and builds data/games.json
npm run serve   # http://localhost:8080
```

Login, favorites, votes and the online counter run on a Cloudflare worker (`worker/`). To try them locally, run `npx wrangler dev` inside `worker/` next to `npm run serve`.

The build works without API keys. With `STEAMGRIDDB_API_KEY` it also downloads covers for new games, with `GOOGLE_SHEETS_API_KEY` it can read cells that contain more than one link, and with `RAWG_API_KEY` it looks up Metascores, platforms and genres (kept in `data/game-info.json`, wrong matches are fixed in `build/game-info-overrides.json`). Keys can go in a `.env` file.

## Credits

Not affiliated with the Archipelago team. Game data is maintained by the Archipelago community, covers belong to their respective owners.
