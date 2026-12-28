// One address per game: archipelagolibrary.com/games/celeste/
//
// The site stays a single page. Each games/<slug>/index.html is a copy of index.html with
// the game's own title, description and preview image, plus a short text version of the
// game's popup for search engines. app.js opens the popup when it sees /games/<slug>/.
// 404.html is one more copy, so a wrong address still shows the list.

const fs = require('fs');
const path = require('path');

const SITE_URL = 'https://archipelagolibrary.com/';
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** "Pokémon Emerald" → "pokemon-emerald", "Ratchet & Clank" → "ratchet-and-clank" */
function slugify(name) {
    return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/&/g, ' and ').replace(/['’]/g, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
}

/** Gives every game a unique `slug` (in place). Sorted, so the same game keeps the same address.
 *  When two rows clash ("Pokemon Emerald" / "Pokémon Emerald"), the Core one gets the plain address. */
function assignSlugs(games) {
    const used = new Set();
    const rank = (g) => (g.prStatus === 'Core' ? 0 : 1);
    for (const g of [...games].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))) {
        const base = slugify(g.name);
        let slug = base, n = 2;
        while (used.has(slug)) slug = `${base}-${n++}`;
        used.add(slug);
        g.slug = slug;
    }
}

const pageUrl = (g) => `${SITE_URL}games/${g.slug}/`;

// Hand-written title + summary for some games (build/game-seo.json, by slug). Kept out of the
// spreadsheet so a sheet update doesn't wipe them. Copied onto the game, so the popup uses them too.
const SEO_TEXTS = JSON.parse(fs.readFileSync(path.join(__dirname, 'game-seo.json'), 'utf8'));
function addSeoTexts(games) {
    for (const g of games) {
        const t = SEO_TEXTS[g.slug];
        if (t?.title) g.seoTitle = t.title;
        if (t?.summary) g.summary = t.summary;
    }
}
/** Same formula as gameTitle() in app.js */
const gameTitle = (g) => g.seoTitle || `${g.name} – Archipelago Randomizer: Download & Setup`;

function linkList(title, section) {
    const links = (section?.links || []).filter((l) => l.url);
    if (!links.length) return '';
    return `<h2>${title}</h2><ul>${links.map((l) => `<li><a href="${esc(l.url)}" rel="nofollow noopener">${esc(l.text || l.url)}</a></li>`).join('')}</ul>`;
}

function description(g) {
    if (g.summary) return g.summary;
    const bits = [`${g.name} in Archipelago, the multiworld randomizer.`, `Status: ${g.stability || g.status || 'unknown'}${g.prStatus === 'Core' ? ', included in Archipelago (core)' : ''}.`];
    if (g.platforms?.length) bits.push(`Platform: ${g.platforms.join(', ')}.`);
    bits.push('Download links, setup guide and support channel.');
    return bits.join(' ');
}

// What a search engine reads: the same facts the popup shows, as plain HTML (visually hidden; the popup covers it)
function textVersion(g) {
    const facts = [
        ['Status', g.stability || g.status],
        ['Included in Archipelago', g.prStatus === 'Core' ? 'Yes (core)' : null],
        ['Platform', (g.platforms || []).join(', ')],
        ['Genre', (g.genres || []).join(', ')],
        ['Series', g.series],
        ['Tags', (g.tags || []).join(', ')],
        ['Metascore', g.metascore],
        ['Added', g.addedDate ? g.addedDate.slice(0, 10) : null],
    ].filter(([, v]) => v);
    return `<article class="sr-only" id="seoGame">
<h1>${esc(g.name)} – Archipelago randomizer</h1>
<p>${esc(description(g))}</p>
<dl>${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
${g.notes?.text ? `<h2>Notes</h2><p>${esc(g.notes.text)}</p>` : ''}
${linkList('Downloads', g.links)}${linkList('Setup guide', g.setupGuides)}${linkList('Support', g.support)}
<p><a href="/">Full list of Archipelago games</a></p>
</article>`;
}

function jsonLd(g) {
    const data = {
        '@context': 'https://schema.org', '@type': 'VideoGame', name: g.name, url: pageUrl(g),
        image: g.coverPath ? SITE_URL + g.coverPath : undefined,
        genre: g.genres?.length ? g.genres : undefined,
        gamePlatform: g.platforms?.length ? g.platforms : undefined,
        description: description(g),
    };
    return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

function setMeta(html, re, replacement) {
    if (!re.test(html)) throw new Error(`game pages: ${re} not found in index.html`);
    return html.replace(re, replacement);
}

/** Writes games/<slug>/index.html for every game and 404.html. `template` is the finished index.html. */
function writeGamePages(games, root, template) {
    const dir = path.join(root, 'games');
    fs.rmSync(dir, { recursive: true, force: true });
    for (const g of games) {
        const title = gameTitle(g);
        const desc = description(g);
        let html = template;
        html = setMeta(html, /\s*<script type="application\/ld\+json" id="siteLd">[^<]*<\/script>/, '');   // the home's own image/data, not the game's
        html = setMeta(html, /<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
        html = setMeta(html, /<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`);
        html = setMeta(html, /<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${pageUrl(g)}">`
            + (g.isAdult ? '\n    <meta name="robots" content="noindex">' : '') + `\n    ${jsonLd(g)}`);
        html = setMeta(html, /<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(g.name)} – Archipelago Randomizer">`);
        html = setMeta(html, /<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(desc)}">`);
        html = setMeta(html, /<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${pageUrl(g)}">`);
        if (g.bannerPath || g.coverPath) {
            html = setMeta(html, /<meta property="og:image" content="[^"]*">\s*<meta property="og:image:width" content="\d+">\s*<meta property="og:image:height" content="\d+">/,
                `<meta property="og:image" content="${SITE_URL}${esc(g.bannerPath || g.coverPath)}">`);
        }
        html = setMeta(html, /<body([^>]*)>/, `<body$1>\n${textVersion(g)}`);
        fs.mkdirSync(path.join(dir, g.slug), { recursive: true });
        fs.writeFileSync(path.join(dir, g.slug, 'index.html'), html);
    }
    // unknown address → the list (app.js puts "/" back in the address bar)
    fs.writeFileSync(path.join(root, '404.html'), setMeta(template, /<link rel="canonical" href="[^"]*">/, '<meta name="robots" content="noindex">'));
}

module.exports = { assignSlugs, addSeoTexts, writeGamePages, pageUrl, slugify };
