// Extra info for each game: Metascore, platforms, genres and tags.
//
// Source: RAWG (needs RAWG_API_KEY), with the Steam store as a fallback for Metascores RAWG doesn't have.
// Results are cached in data/game-info.json, so each build only looks up new games (plus a few old
// ones that are due for a refresh). Without a key the build just uses the cache.
//
// build/game-info-overrides.json fixes what the automatic name match gets wrong:
//   "Kingdom Hearts 2": { "search": "Kingdom Hearts II" }          RAWG calls it differently
//   "Cursed Mario 64":  { "search": "Super Mario 64", "romhack": true }   platforms/genres of the base game, no score
//   "ActRaiser":        { "platform": "SNES" }   RAWG only knows the Virtual Console re-release
//   "Clique":           { "original": true }     made for Archipelago: tag "Archipelago Originals", no RAWG lookup
//   "Some Fan Game":    { "skip": true }                             nothing on RAWG for this one
// Mods and modpacks keep the score of their game; romhacks don't (they're a different game).

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CACHE_PATH = path.join(ROOT, 'data', 'game-info.json');
const OVERRIDES = require('./game-info-overrides.json');
const key = () => (process.env.RAWG_API_KEY || '').replace(/^['"]|['"]$/g, '');  // read late: build.js loads .env first

const CACHE_VERSION = 2;
const REFRESH_DAYS = 60;      // look a game up again after this long (scores get added later)
const maxLookups = () => +process.env.GAME_INFO_MAX || 150;   // per build, to stay well inside RAWG's free quota

// RAWG platform name → label shown on the site
const PLATFORMS = {
    'PC': 'PC', 'macOS': 'Mac', 'Linux': 'Linux',
    'NES': 'NES', 'SNES': 'SNES', 'Nintendo 64': 'N64', 'GameCube': 'GameCube', 'Wii': 'Wii', 'Wii U': 'Wii U', 'Nintendo Switch': 'Switch',
    'Game Boy': 'Game Boy', 'Game Boy Color': 'Game Boy Color', 'Game Boy Advance': 'GBA', 'Nintendo DS': 'DS', 'Nintendo DSi': 'DS', 'Nintendo 3DS': '3DS',
    'PlayStation': 'PS1', 'PlayStation 2': 'PS2', 'PlayStation 3': 'PS3', 'PlayStation 4': 'PS4', 'PlayStation 5': 'PS5', 'PSP': 'PSP', 'PS Vita': 'PS Vita',
    'Xbox': 'Xbox', 'Xbox 360': 'Xbox 360', 'Xbox One': 'Xbox One', 'Xbox Series S/X': 'Xbox Series',
    'Genesis': 'Genesis', 'SEGA Master System': 'Master System', 'Game Gear': 'Game Gear', 'SEGA CD': 'Sega CD', 'SEGA 32X': '32X', 'SEGA Saturn': 'Saturn', 'Dreamcast': 'Dreamcast',
    'Atari 2600': 'Atari 2600', 'Neo Geo': 'Neo Geo', 'Commodore / Amiga': 'Amiga', 'Classic Macintosh': 'Mac',
    'iOS': 'iOS', 'Android': 'Android',
};

// Everything in Archipelago runs on a PC, so a game gets ONE platform: "PC" if it exists there,
// otherwise the oldest console it came out on (the one you'd emulate). Romhacks always get the console.
const CONSOLE_ORDER = ['Atari 2600', 'NES', 'Master System', 'Amiga', 'Genesis', 'Game Boy', 'Neo Geo', 'SNES', 'Game Gear', 'Sega CD', '32X', 'Saturn', 'PS1', 'N64',
    'Game Boy Color', 'Dreamcast', 'PS2', 'GBA', 'GameCube', 'Xbox', 'DS', 'PSP', 'Xbox 360', 'Wii', 'PS3', '3DS', 'PS Vita', 'Wii U', 'PS4', 'Xbox One', 'Switch', 'PS5', 'Xbox Series'];
function mainPlatform(rawPlatforms, romhack) {
    const labels = uniq(rawPlatforms.map((n) => PLATFORMS[n]));
    if (!romhack && labels.includes('PC')) return 'PC';
    return CONSOLE_ORDER.find((c) => labels.includes(c)) || (labels.some((l) => ['Mac', 'Linux', 'PC'].includes(l)) ? 'PC' : null);
}

// "Mario Tennis (GBC)", "Sonic Colors (Wii)": the name already says which version it is
const NAME_HINTS = { GBC: 'Game Boy Color', GBA: 'GBA', GB: 'Game Boy', DS: 'DS', '3DS': '3DS', Wii: 'Wii', N64: 'N64', SNES: 'SNES', NES: 'NES',
    PSX: 'PS1', PS1: 'PS1', PS2: 'PS2', GCN: 'GameCube', GameCube: 'GameCube', Genesis: 'Genesis' };
function nameHint(name) {
    const m = /\((?:[^)]*\s)?(GBC|GBA|GB|DS|3DS|Wii|N64|SNES|NES|PSX|PS1|PS2|GCN|GameCube|Genesis)\)/.exec(name);
    return m ? NAME_HINTS[m[1]] : null;
}

// RAWG genres are fine as they are, except a couple of names
const GENRES = { 'Massively Multiplayer': 'MMO', 'Board Games': 'Board Game', 'Educational': null, 'Family': null, 'Indie': 'Indie', 'Card': 'Card Game' };

// Gameplay tags worth keeping from RAWG's (long, Steam-like) tag list
const TAGS = {
    'Roguelike': 'Roguelike', 'Rogue-like': 'Roguelike', 'Action Roguelike': 'Roguelike', 'Traditional Roguelike': 'Roguelike', 'Roguelite': 'Roguelike', 'Rogue-lite': 'Roguelike',   // one tag for both
    'Metroidvania': 'Metroidvania', 'Souls-like': 'Souls-like', 'Open World': 'Open World', 'Sandbox': 'Sandbox',
    'Survival': 'Survival', 'Horror': 'Horror', 'Survival Horror': 'Horror', 'Rhythm': 'Rhythm', 'Music': 'Rhythm',
    'Turn-Based': 'Turn-Based', 'Turn-Based Combat': 'Turn-Based', 'Turn-based': 'Turn-Based', 'JRPG': 'JRPG',
    'Visual Novel': 'Visual Novel', 'Point & Click': 'Point & Click', 'Deckbuilding': 'Deckbuilder', 'Deck Building': 'Deckbuilder',
    'Card Game': 'Card Game', 'Bullet Hell': 'Bullet Hell', "Shoot 'Em Up": "Shoot 'em up", 'Stealth': 'Stealth',
    'Collectathon': 'Collectathon', 'Farming Sim': 'Farming', 'Automation': 'Automation', 'City Builder': 'City Builder',
    'Tower Defense': 'Tower Defense', 'Party': 'Party', 'Hack and Slash': 'Hack and Slash', 'Dungeon Crawler': 'Dungeon Crawler',
    'Idle': 'Idle', 'Clicker': 'Idle', 'Incremental': 'Idle', 'Fishing': 'Fishing', 'Kart Racing': 'Kart Racing',
};

// Series, recognised from the game's name (first match wins)
const SERIES = [
    [/\bpok[eé]mon\b/i, 'Pokémon'], [/\bzelda\b/i, 'Zelda'], [/\b(super )?mario\b|\bluigi\b/i, 'Mario'], [/\bsonic\b|\bshadow the hedgehog\b|\bshadow generations\b/i, 'Sonic'],
    [/\bkirby\b/i, 'Kirby'], [/\bmetroid\b/i, 'Metroid'], [/\bdonkey kong\b|\bdiddy kong\b/i, 'Donkey Kong'], [/\bcastlevania\b/i, 'Castlevania'],
    [/\bmega ?man\b/i, 'Mega Man'], [/\bfinal fantasy\b/i, 'Final Fantasy'], [/\bkingdom hearts\b/i, 'Kingdom Hearts'], [/\bdragon quest\b/i, 'Dragon Quest'],
    [/\bspyro\b/i, 'Spyro'], [/\bcrash\b.*\bbandicoot\b|\bcrash team\b/i, 'Crash Bandicoot'], [/\bratchet\b/i, 'Ratchet & Clank'], [/\bbanjo\b/i, 'Banjo-Kazooie'],
    [/\bstar fox\b/i, 'Star Fox'], [/\bfire emblem\b/i, 'Fire Emblem'], [/\byoshi\b/i, 'Yoshi'], [/\bwario\b/i, 'Wario'], [/\bpikmin\b/i, 'Pikmin'],
    [/\banimal crossing\b/i, 'Animal Crossing'], [/\bminecraft\b/i, 'Minecraft'], [/\bresident evil\b/i, 'Resident Evil'], [/\bmetal gear\b/i, 'Metal Gear'],
    [/\bhalo\b/i, 'Halo'], [/\bdoom\b/i, 'Doom'], [/\bdark souls\b|\belden ring\b|\bdemon'?s souls\b/i, 'Souls'], [/\blego\b/i, 'LEGO'], [/\btouhou\b/i, 'Touhou'],
    [/\bpersona\b/i, 'Persona'], [/\btony hawk\b/i, "Tony Hawk's"], [/\bbomberman\b/i, 'Bomberman'], [/\bape escape\b/i, 'Ape Escape'], [/\bjak\b.*\bdaxter\b|\bjak (ii|2|3|x)\b/i, 'Jak and Daxter'],
    [/\bsly (cooper|2|3)\b/i, 'Sly Cooper'], [/\bpac-?man\b/i, 'Pac-Man'], [/\bhollow knight\b/i, 'Hollow Knight'], [/\bdark cloud\b/i, 'Dark Cloud'], [/\bsimpsons\b/i, 'The Simpsons'],
    [/\bharvest moon\b|\bstory of seasons\b/i, 'Harvest Moon'], [/\bmetal slug\b/i, 'Metal Slug'], [/\bcivilization\b/i, 'Civilization'], [/\bfactorio\b/i, 'Factorio'],
    [/\bcall of duty\b/i, 'Call of Duty'], [/\bgrand theft auto\b|\bgta\b/i, 'Grand Theft Auto'], [/\bstar wars\b/i, 'Star Wars'],
    [/\bterraria\b/i, 'Terraria'], [/\bundertale\b|\bdeltarune\b/i, 'Undertale'],
];

const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
// "Armored Core (PSX)" → "Armored Core"
const clean = (s) => s.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uniq = (a) => [...new Set(a.filter(Boolean))];

async function getJson(url) {
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const res = await fetch(url, { headers: { 'User-Agent': 'archipelagolibrary-build' } });
            if (res.status === 429) { await sleep(3000 * (attempt + 1)); continue; }
            if (!res.ok) return null;
            return await res.json();
        } catch {
            await sleep(1500);
        }
    }
    return null;
}

// The cache keeps RAWG's own names, so the lists above can change without looking everything up again
function fromRawg(game) {
    return {
        rawg: game.slug,
        rawgName: game.name,
        metascore: game.metacritic || null,
        platforms: uniq((game.platforms || []).map((p) => p.platform?.name)),
        genres: uniq((game.genres || []).map((g) => g.name)),
        tags: uniq((game.tags || []).filter((t) => !t.language || t.language === 'eng').map((t) => t.name)),
    };
}
const tagKey = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const TAGS_BY_KEY = Object.fromEntries(Object.entries(TAGS).map(([k, v]) => [tagKey(k), v]));

async function rawgLookup(term) {
    const data = await getJson(`https://api.rawg.io/api/games?key=${key()}&search=${encodeURIComponent(term)}&search_precise=true&page_size=10`);
    if (!data) return undefined; // request failed: try again next build
    const hit = (data.results || []).find((g) => norm(g.name) === norm(term));
    return hit ? fromRawg(hit) : null;
}

async function steamMetascore(term) {
    const data = await getJson(`https://store.steampowered.com/api/storesearch/?cc=us&l=english&term=${encodeURIComponent(term)}`);
    const hit = data?.items?.find((i) => norm(i.name) === norm(term));
    return hit?.metascore ? Number(hit.metascore) : null;
}

async function lookup(name) {
    const o = OVERRIDES[name] || {};
    if (o.skip || o.original) return { rawg: null, metascore: null, platforms: [], genres: [], tags: [] };   // originals aren't on RAWG
    const term = o.search || clean(name);
    const info = await rawgLookup(term);
    if (info === undefined) return undefined;
    const result = info || { rawg: null, metascore: null, platforms: [], genres: [], tags: [] };
    if (o.romhack) {
        result.metascore = null;
    } else if (!result.metascore) {
        result.metascore = await steamMetascore(term);
        if (result.metascore) result.metascoreFrom = 'steam';
        await sleep(300);
    }
    if (o.platforms) result.platforms = o.platforms;
    return result;
}

// "Recompiled" and "Romhack" don't come from RAWG
function localTags(game) {
    const tags = [];
    const links = JSON.stringify([game.links, game.setupGuides, game.notes]);
    if (/recomp/i.test(game.name) || /recomp/i.test(links)) tags.push('Recompiled');
    if (OVERRIDES[game.name]?.romhack) tags.push('Romhack');
    if (OVERRIDES[game.name]?.original) tags.push('Archipelago Originals');
    return tags;
}

/** Adds metascore, platforms, genres, series and tags to each game (in place). */
async function addGameInfo(games) {
    let cache = {};
    try { cache = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8')); } catch { /* first run */ }

    if (key()) {
        const due = (name) => {
            const c = cache[name];
            if (!c) return 2;                                                   // never looked up: first
            if (c.override !== JSON.stringify(OVERRIDES[name] || null)) return 2; // override changed
            if (c.v !== CACHE_VERSION) return 2;                                 // cache format changed
            return Date.now() - new Date(c.checked).getTime() > REFRESH_DAYS * 864e5 ? 1 : 0;
        };
        const todo = games.filter((g) => due(g.name)).sort((a, b) => due(b.name) - due(a.name)).slice(0, maxLookups());
        console.log(`Looking up ${todo.length} game(s) on RAWG`);
        let found = 0;
        for (const g of todo) {
            const info = await lookup(g.name);
            if (info === undefined) continue;
            cache[g.name] = { ...info, v: CACHE_VERSION, override: JSON.stringify(OVERRIDES[g.name] || null), checked: new Date().toISOString() };
            if (info.metascore) found++;
            await sleep(250);
        }
        console.log(`  ${found} with a Metascore`);
    } else {
        console.log('RAWG_API_KEY not set, using cached game info only');
    }

    // forget games that left the list
    const names = new Set(games.map((g) => g.name));
    for (const name of Object.keys(cache)) if (!names.has(name)) delete cache[name];
    const sorted = Object.fromEntries(Object.keys(cache).sort().map((k) => [k, cache[k]]));
    fs.writeFileSync(CACHE_PATH, JSON.stringify(sorted, null, 1));

    for (const g of games) {
        const c = cache[g.name] || {};
        if (c.metascore) g.metascore = c.metascore;
        const platform = OVERRIDES[g.name]?.platform || (OVERRIDES[g.name]?.original && 'PC') || nameHint(g.name) || mainPlatform(c.platforms || [], OVERRIDES[g.name]?.romhack);
        g.platforms = platform ? [platform] : [];
        g.genres = uniq((c.genres || []).map((n) => (n in GENRES ? GENRES[n] : n)));
        g.series = SERIES.find(([re]) => re.test(g.name))?.[1] || null;
        g.tags = uniq([...localTags(g), ...(c.tags || []).map((n) => TAGS_BY_KEY[tagKey(n)])]);
    }
    const scored = games.filter((g) => g.metascore).length;
    console.log(`Metascore for ${scored}/${games.length} games, platforms for ${games.filter((g) => g.platforms.length).length}`);
}

module.exports = { addGameInfo };
