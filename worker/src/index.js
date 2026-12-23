// Archipelago Library worker
//   GET  /discord/callback   Discord OAuth → back to the site with the user + a signed token
//   GET  /api/votes          vote count per game + community tag scores (public)
//   GET  /api/me             the caller's favorites, votes, to-play, played lists and tag votes (token)
//   POST /api/toggle         { kind: 'favorite' | 'vote' | 'toplay' | 'played', game, on } (token)
//   POST /api/tagvote        { game, tag, value: 1 | -1 | 0 } (token)
//   *    /api/admin/...      moderation page (admin.html); only the Discord ids in the ADMIN_IDS variable
//   GET  /presence           WebSocket: live "online now" counter
//   GET  /online-badge       shields.io endpoint JSON for the README
//
// Against griefing (tags and thumbs are the only things other people see):
//   - games and tags must exist on the site (read from SITE_URL/data/games.json)
//   - tag votes need a Discord account at least MIN_ACCOUNT_DAYS old, and at most TAG_VOTES_PER_DAY new ones a day
//   - a banned user can't vote, and their old votes stop counting at once (nothing is deleted, so an unban restores them).
//     Ban/unban from archipelagolibrary.com/admin.html, or by hand:
//       npx wrangler d1 execute archipelago-library --remote --command "INSERT INTO banned (user_id, reason, created_at) VALUES ('<discord id>', 'griefing tags', 0)"

import { DurableObject } from 'cloudflare:workers';

const ALLOWED_ORIGINS = ['https://archipelagolibrary.com', 'http://localhost:8080', 'http://127.0.0.1:8080'];
const TOKEN_DAYS = 180;
const MAX_GAME_LEN = 200;
const MIN_ACCOUNT_DAYS = 30;
const TAG_VOTES_PER_DAY = 60;
const NOT_BANNED = 'user_id NOT IN (SELECT user_id FROM banned)';

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        const cors = corsHeaders(request);

        if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

        try {
            switch (url.pathname) {
                case '/discord/callback': return discordCallback(request, env);
                case '/api/votes': return votes(env, cors);
                case '/api/me': return me(request, env, cors);
                case '/api/toggle': return toggle(request, env, cors);
                case '/api/tagvote': return tagVote(request, env, cors);
                case '/api/admin': return admin(request, env, cors);
                case '/presence': return presence(request, env);
                case '/online-badge': return onlineBadge(request, env, ctx);
                default: return new Response('Archipelago Library worker is running.', { headers: cors });
            }
        } catch (err) {
            console.error(err);
            return json({ error: 'server_error' }, 500, cors);
        }
    },
};

// ---------------------------------------------------------------- helpers
function corsHeaders(request) {
    const origin = request.headers.get('Origin');
    const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
    return {
        'Access-Control-Allow-Origin': allow,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
    };
}

function json(data, status = 200, headers = {}) {
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(secret, data) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}

// token = "<discordId>.<expiresAtSeconds>.<signature>"
async function makeToken(env, userId) {
    const exp = Math.floor(Date.now() / 1000) + TOKEN_DAYS * 86400;
    return `${userId}.${exp}.${await hmac(env.TOKEN_SECRET, `${userId}.${exp}`)}`;
}

async function userFromRequest(request, env) {
    const auth = request.headers.get('Authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const [id, exp, sig] = token.split('.');
    if (!id || !exp || !sig || !/^\d{5,25}$/.test(id) || +exp < Date.now() / 1000) return null;
    const expected = await hmac(env.TOKEN_SECRET, `${id}.${exp}`);
    if (expected.length !== sig.length) return null;
    let diff = 0;
    for (let i = 0; i < sig.length; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i);
    return diff === 0 ? id : null;
}

// ---------------------------------------------------------------- Discord login
async function discordCallback(request, env) {
    const site = env.SITE_URL;
    const code = new URL(request.url).searchParams.get('code');
    if (!code) return Response.redirect(`${site}/#auth_error=no_code`);

    try {
        const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: env.DISCORD_CLIENT_ID,
                client_secret: env.DISCORD_CLIENT_SECRET,
                grant_type: 'authorization_code',
                code,
                redirect_uri: `${new URL(request.url).origin}/discord/callback`,
            }),
        });
        const tokens = await tokenRes.json();
        if (!tokens.access_token) {
            return Response.redirect(`${site}/#auth_error=token_failed&detail=${encodeURIComponent(tokens.error || 'unknown')}`);
        }

        const user = await (await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${tokens.access_token}` } })).json();
        if (!user.id) return Response.redirect(`${site}/#auth_error=user_failed`);

        // remember the name, so the admin page can say who voted (best effort: never blocks the login)
        try {
            await env.DB.prepare('INSERT INTO users (user_id, username, display_name, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET username = excluded.username, display_name = excluded.display_name, updated_at = excluded.updated_at')
                .bind(user.id, user.username, user.global_name || user.username, Date.now()).run();
        } catch (err) { console.error('users', err); }

        const params = new URLSearchParams({
            discord_id: user.id,
            username: user.username,
            display_name: user.global_name || user.username,
            avatar: user.avatar || '',
            token: await makeToken(env, user.id),
        });
        return Response.redirect(`${site}/#${params}`);
    } catch (err) {
        return Response.redirect(`${site}/#auth_error=server_error`);
    }
}

// ---------------------------------------------------------------- favorites / votes
// Every page load asks for all the counts. Adding them up reads every row of votes and tag_votes,
// and D1's free plan allows 5M rows read a day, so the result is kept in the one-row `snapshot` table:
// a page load reads 1 row. A vote only marks it as changed; it's added up again on the next page load,
// at most once every SNAPSHOT_SECONDS (so other people's votes show up within that time).
const SNAPSHOT_SECONDS = 30;
let memSnapshot = null, memSnapshotAt = 0;   // per worker instance, a few seconds

async function votes(env, cors) {
    if (!memSnapshot || Date.now() - memSnapshotAt > 5e3) {
        const row = await env.DB.prepare('SELECT body, changed_at, built_at FROM snapshot WHERE id = 1').first();
        const stale = !row || !row.body || (row.changed_at >= row.built_at && Date.now() - row.built_at > SNAPSHOT_SECONDS * 1e3);
        memSnapshot = stale ? await buildSnapshot(env) : row.body;
        memSnapshotAt = Date.now();
    }
    return new Response(memSnapshot, { status: 200, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

async function buildSnapshot(env) {
    const startedAt = Date.now();   // a vote saved while we add up has changed_at >= this, so it's picked up next time
    const [voteRows, tagRows] = await env.DB.batch([
        env.DB.prepare(`SELECT game, COUNT(*) AS n FROM votes WHERE ${NOT_BANNED} GROUP BY game`),
        env.DB.prepare(`SELECT game, tag, SUM(value) AS n FROM tag_votes WHERE ${NOT_BANNED} GROUP BY game, tag HAVING n != 0`),
    ]);
    const counts = Object.fromEntries(voteRows.results.map((r) => [r.game, r.n]));
    const tags = {};
    for (const r of tagRows.results) (tags[r.game] ||= {})[r.tag] = r.n;
    const body = JSON.stringify({ counts, tags });
    await env.DB.prepare('INSERT INTO snapshot (id, body, changed_at, built_at) VALUES (1, ?, 0, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body, built_at = excluded.built_at')
        .bind(body, startedAt).run();
    return body;
}

/** Call after anything that changes the public counts (thumbs, tag votes, bans) */
const countsChanged = (env) => env.DB.prepare('INSERT INTO snapshot (id, body, changed_at, built_at) VALUES (1, \'\', ?, 0) ON CONFLICT (id) DO UPDATE SET changed_at = excluded.changed_at')
    .bind(Date.now()).run();

async function me(request, env, cors) {
    const user = await userFromRequest(request, env);
    if (!user) return json({ error: 'unauthorized' }, 401, cors);
    const [fav, vote, toplay, played, tagVotes] = await env.DB.batch([
        env.DB.prepare('SELECT game FROM favorites WHERE user_id = ?').bind(user),
        env.DB.prepare('SELECT game FROM votes WHERE user_id = ?').bind(user),
        env.DB.prepare('SELECT game FROM toplay WHERE user_id = ? ORDER BY created_at').bind(user),
        env.DB.prepare('SELECT game FROM played WHERE user_id = ?').bind(user),
        env.DB.prepare('SELECT game, tag, value FROM tag_votes WHERE user_id = ?').bind(user),
    ]);
    const games = (res) => res.results.map((r) => r.game);
    const myTags = {};
    for (const r of tagVotes.results) (myTags[r.game] ||= {})[r.tag] = r.value;
    return json({ favorites: games(fav), votes: games(vote), toplay: games(toplay), played: games(played), tagVotes: myTags },
        200, { ...cors, 'Cache-Control': 'no-store' });
}

async function toggle(request, env, cors) {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const user = await userFromRequest(request, env);
    if (!user) return json({ error: 'unauthorized' }, 401, cors);

    let body;
    try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400, cors); }
    const TABLES = { favorite: 'favorites', vote: 'votes', toplay: 'toplay', played: 'played' };
    const table = Object.hasOwn(TABLES, body.kind) ? TABLES[body.kind] : null;
    const game = typeof body.game === 'string' ? body.game.trim() : '';
    if (!table || !game || game.length > MAX_GAME_LEN) return json({ error: 'bad_request' }, 400, cors);
    // only thumbs are public, so only they are checked against the site's game list (that means fetching and
    // reading a 1.3 MB games.json, which can fail or be slow: private lists shouldn't depend on it)
    if (table === 'votes' && body.on) {
        const site = await siteVocabulary(env);
        if (!site) return json({ error: 'try_later' }, 503, cors);
        if (!site.games.has(game)) return json({ error: 'unknown_game' }, 400, cors);
        if (await isBanned(env, user)) return json({ error: 'banned' }, 403, cors);
    }

    const stmt = body.on
        ? env.DB.prepare(`INSERT OR IGNORE INTO ${table} (user_id, game, created_at) VALUES (?, ?, ?)`).bind(user, game, Date.now())
        : env.DB.prepare(`DELETE FROM ${table} WHERE user_id = ? AND game = ?`).bind(user, game);
    // marking a game as played takes it off the to-play list
    if (table === 'played' && body.on) await env.DB.batch([stmt, env.DB.prepare('DELETE FROM toplay WHERE user_id = ? AND game = ?').bind(user, game)]);
    else await stmt.run();

    let count;
    if (table === 'votes') {
        await countsChanged(env);
        count = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM votes WHERE game = ? AND ${NOT_BANNED}`).bind(game).first()).n;
    }
    return json({ ok: true, count }, 200, cors);
}

// ---------------------------------------------------------------- community tags
// Each user can agree (+1) or disagree (-1) with one tag on one game; 0 takes the vote back.
async function tagVote(request, env, cors) {
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405, cors);
    const user = await userFromRequest(request, env);
    if (!user) return json({ error: 'unauthorized' }, 401, cors);

    let body;
    try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400, cors); }
    const game = typeof body.game === 'string' ? body.game.trim() : '';
    const tag = typeof body.tag === 'string' ? body.tag.trim() : '';
    const value = body.value;
    if (!game || game.length > MAX_GAME_LEN || !tag || tag.length > 60 || ![1, -1, 0].includes(value)) return json({ error: 'bad_request' }, 400, cors);

    if (value !== 0) {   // taking a vote back is always allowed
        const site = await siteVocabulary(env);
        if (!site) return json({ error: 'try_later' }, 503, cors);
        if (!site.games.has(game) || !site.tags.has(tag)) return json({ error: 'unknown_tag' }, 400, cors);
        if (await isBanned(env, user)) return json({ error: 'banned' }, 403, cors);
        if (Date.now() - discordCreatedAt(user) < MIN_ACCOUNT_DAYS * 86400e3) return json({ error: 'account_too_new' }, 403, cors);
        const { n: today } = await env.DB.prepare('SELECT COUNT(*) AS n FROM tag_votes WHERE user_id = ? AND created_at > ?').bind(user, Date.now() - 86400e3).first();
        const exists = await env.DB.prepare('SELECT 1 FROM tag_votes WHERE user_id = ? AND game = ? AND tag = ?').bind(user, game, tag).first();
        if (!exists && today >= TAG_VOTES_PER_DAY) return json({ error: 'too_many_votes' }, 429, cors);
    }

    await (value === 0
        ? env.DB.prepare('DELETE FROM tag_votes WHERE user_id = ? AND game = ? AND tag = ?').bind(user, game, tag)
        : env.DB.prepare('INSERT INTO tag_votes (user_id, game, tag, value, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id, game, tag) DO UPDATE SET value = excluded.value')
            .bind(user, game, tag, value, Date.now())).run();
    await countsChanged(env);
    const { n } = await env.DB.prepare(`SELECT COALESCE(SUM(value), 0) AS n FROM tag_votes WHERE game = ? AND tag = ? AND ${NOT_BANNED}`).bind(game, tag).first();
    return json({ ok: true, score: n }, 200, cors);
}

// ---------------------------------------------------------------- admin
// One endpoint, POST { action, ... }. The caller must have a valid login token AND be in ADMIN_IDS
// (a Cloudflare variable, comma separated). Anyone else gets a plain 404, as if it didn't exist.
const isAdmin = (env, user) => !!user && String(env.ADMIN_IDS || '').split(',').map((s) => s.trim()).filter(Boolean).includes(user);

async function admin(request, env, cors) {
    const user = await userFromRequest(request, env);
    if (request.method !== 'POST' || !isAdmin(env, user)) return json({ error: 'not_found' }, 404, cors);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400, cors); }
    const id = typeof body.user_id === 'string' && /^\d{5,25}$/.test(body.user_id) ? body.user_id : null;
    const who = `LEFT JOIN users u ON u.user_id = t.user_id LEFT JOIN banned b ON b.user_id = t.user_id`;
    const cols = `t.user_id, t.game, t.tag, t.value, t.created_at, u.display_name, u.username, b.user_id IS NOT NULL AS banned`;
    const all = async (sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;

    switch (body.action) {
        case 'overview': {
            const since = Date.now() - 7 * 86400e3;
            return json({
                me: user,
                recent: await all(`SELECT ${cols} FROM tag_votes t ${who} ORDER BY t.created_at DESC LIMIT 150`),
                topVoters: await all(`SELECT t.user_id, COUNT(*) AS n, SUM(t.value < 0) AS down, u.display_name, u.username, b.user_id IS NOT NULL AS banned
                    FROM tag_votes t ${who} WHERE t.created_at > ? GROUP BY t.user_id ORDER BY n DESC LIMIT 20`, since),
                banned: await all(`SELECT b.user_id, b.reason, b.created_at, u.display_name, u.username FROM banned b LEFT JOIN users u ON u.user_id = b.user_id ORDER BY b.created_at DESC`),
            }, 200, cors);
        }
        case 'game': {
            const game = String(body.game || '').trim();
            return json({ votes: await all(`SELECT ${cols} FROM tag_votes t ${who} WHERE t.game = ? ORDER BY t.tag, t.created_at DESC`, game) }, 200, cors);
        }
        case 'user': {
            if (!id) return json({ error: 'bad_request' }, 400, cors);
            return json({
                user: await env.DB.prepare('SELECT user_id, display_name, username FROM users WHERE user_id = ?').bind(id).first(),
                created: discordCreatedAt(id),
                votes: await all(`SELECT ${cols} FROM tag_votes t ${who} WHERE t.user_id = ? ORDER BY t.created_at DESC`, id),
                thumbs: (await all('SELECT game FROM votes WHERE user_id = ?', id)).map((r) => r.game),
            }, 200, cors);
        }
        case 'ban': {
            if (!id || isAdmin(env, id)) return json({ error: 'bad_request' }, 400, cors);
            await env.DB.prepare('INSERT OR REPLACE INTO banned (user_id, reason, created_at) VALUES (?, ?, ?)').bind(id, String(body.reason || '').slice(0, 200), Date.now()).run();
            await countsChanged(env);
            return json({ ok: true }, 200, cors);
        }
        case 'unban': {
            if (!id) return json({ error: 'bad_request' }, 400, cors);
            await env.DB.prepare('DELETE FROM banned WHERE user_id = ?').bind(id).run();
            await countsChanged(env);
            return json({ ok: true }, 200, cors);
        }
        case 'delete-tag-votes': {   // for good: all tag votes of one user, optionally only on one game
            if (!id) return json({ error: 'bad_request' }, 400, cors);
            const r = body.game
                ? await env.DB.prepare('DELETE FROM tag_votes WHERE user_id = ? AND game = ?').bind(id, String(body.game)).run()
                : await env.DB.prepare('DELETE FROM tag_votes WHERE user_id = ?').bind(id).run();
            await countsChanged(env);
            return json({ ok: true, deleted: r.meta.changes }, 200, cors);
        }
        default: return json({ error: 'bad_request' }, 400, cors);
    }
}

const isBanned = async (env, user) => !!(await env.DB.prepare('SELECT 1 FROM banned WHERE user_id = ?').bind(user).first());

// A Discord id is a snowflake: its top bits are the account's creation time
const discordCreatedAt = (id) => Number(BigInt(id) >> 22n) + 1420070400000;

// Game names and the tag list, read from the site's own games.json (kept for 10 minutes).
// Same list the site offers in "Suggest a tag": every platform, genre, series and style a game has.
let vocab = null, vocabAt = 0;
async function siteVocabulary(env) {
    if (vocab && Date.now() - vocabAt < 10 * 60e3) return vocab;
    try {
        const res = await fetch(`${env.SITE_URL}/data/games.json`, { cf: { cacheTtl: 600 } });
        if (!res.ok) throw new Error(res.status);
        const games = (await res.json()).games;
        const tags = new Set();
        for (const g of games) for (const t of [...(g.platforms || []), ...(g.genres || []), ...(g.series ? [g.series] : []), ...(g.tags || [])]) tags.add(t);
        vocab = { games: new Set(games.map((g) => g.name)), tags };
        vocabAt = Date.now();
    } catch (err) {
        console.error('games.json', err);   // keep using the last good list if there is one
    }
    return vocab;
}

// ---------------------------------------------------------------- online counter
function presence(request, env) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    return env.PRESENCE.get(env.PRESENCE.idFromName('global')).fetch(request);
}

async function onlineBadge(request, env, ctx) {
    const cache = caches.default;
    const cached = await cache.match(request);
    if (cached) return cached;

    let message = '?', color = 'lightgrey';
    try {
        const { online } = await (await env.PRESENCE.get(env.PRESENCE.idFromName('global')).fetch('https://presence/count')).json();
        message = String(online);
        color = online > 0 ? 'brightgreen' : 'lightgrey';
    } catch { /* "?" */ }

    const res = json({ schemaVersion: 1, label: 'online now', message, color }, 200, { 'Cache-Control': 'public, max-age=60', 'Access-Control-Allow-Origin': '*' });
    ctx.waitUntil(cache.put(request, res.clone()));
    return res;
}

// One instance holds every visitor's socket. Tabs of the same visitor share an id,
// so they count once. Hibernation keeps it free while nobody joins or leaves.
export class Presence extends DurableObject {
    constructor(ctx, env) {
        super(ctx, env);
        // keep-alive pings are answered without waking the object
        this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    }

    async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === '/count') return json({ online: this.count() });

        const { 0: client, 1: server } = new WebSocketPair();
        const id = (url.searchParams.get('id') || crypto.randomUUID()).slice(0, 64);
        this.ctx.acceptWebSocket(server, [id]);
        this.broadcast();
        return new Response(null, { status: 101, webSocket: client });
    }

    count(except) {
        const ids = new Set();
        for (const ws of this.ctx.getWebSockets()) if (ws !== except) ids.add(this.ctx.getTags(ws)[0]);
        return ids.size;
    }

    broadcast(except) {
        const msg = JSON.stringify({ online: this.count(except) });
        for (const ws of this.ctx.getWebSockets()) {
            if (ws === except) continue;
            try { ws.send(msg); } catch { /* closing */ }
        }
    }

    async webSocketMessage() { /* nothing to do: clients only listen */ }

    async webSocketClose(ws, code) {
        try { ws.close(code, 'bye'); } catch { /* already closed */ }
        this.broadcast(ws);
    }

    async webSocketError(ws) {
        this.broadcast(ws);
    }
}
