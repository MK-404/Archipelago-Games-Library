// "What's new" button + modal. Entries live in data/changelog.json (newest first).
const btn = document.getElementById('whatsNewBtn');
const modal = document.getElementById('changelogModal');
const list = document.getElementById('changelogList');
const SEEN_KEY = 'changelog_seen';
let entries = null;

const fmt = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
const seen = () => { try { return localStorage.getItem(SEEN_KEY); } catch { return null; } };

async function load() {
    if (!entries) entries = await fetch('data/changelog.json').then((r) => r.json());
    return entries;
}

function render(items) {
    // titles and items are written by us in changelog.json (they may contain <b>)
    list.innerHTML = items.map((e) => `<section class="changelog-entry">
        <div class="changelog-head"><h3>${e.title}</h3><time datetime="${e.date}">${fmt(e.date)}</time></div>
        <ul>${e.items.map((i) => `<li>${i}</li>`).join('')}</ul>
    </section>`).join('');
}

function open() {
    load().then((items) => {
        render(items);
        try { localStorage.setItem(SEEN_KEY, items[0]?.id || ''); } catch { /* private mode */ }
        btn.classList.remove('has-new');
    }).catch(() => { list.innerHTML = '<p class="age-modal-text">Couldn’t load the changelog.</p>'; });
    modal.classList.add('active');
    document.body.classList.add('modal-open');
    modal.querySelector('.modal-close').focus();
}

function close() {
    modal.classList.remove('active');
    if (!document.querySelector('.modal-overlay.active')) document.body.classList.remove('modal-open');
}

btn.addEventListener('click', () => { removeArrows(true); open(); });
modal.querySelector('.modal-close').addEventListener('click', close);
modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal.classList.contains('active')) close(); });

// ---------------------------------------------------------------- 30 red arrows
// They bob up and down and wobble while pointing at the button, until it's pressed once (per changelog entry).
const ARROWS_KEY = 'changelog_arrows_done';
const ARROW_SVG = '<svg viewBox="0 0 40 24" aria-hidden="true"><path d="M2 8h22V2l14 10-14 10v-6H2Z"/></svg>';
let arrowLayer = null;

function placeArrows() {
    if (!arrowLayer) return;
    const r = btn.getBoundingClientRect();
    const cx = r.left + r.width / 2 + scrollX, cy = r.top + r.height / 2 + scrollY;
    const pageW = document.documentElement.clientWidth;
    arrowLayer.querySelectorAll('.wn-arrow').forEach((a) => {
        let angle = +a.dataset.angle, gap = +a.dataset.gap;
        const half = parseFloat(a.style.getPropertyValue('--size')) / 2;
        // distance from the centre = edge of the button in that direction + gap + the arrow's own half length,
        // so the arrows sit close but never cover the label
        const dist = (an, g) => Math.abs(Math.cos(an)) * (r.width / 2) + Math.abs(Math.sin(an)) * (r.height / 2) + g + half + 6;
        const xAt = (an, g) => cx - Math.cos(an) * dist(an, g);
        const fits = (x) => x - half >= 8 && x + half <= pageW - 8;
        // off screen (the button sits near the right edge): mirror it to the other side, or bring it closer
        if (!fits(xAt(angle, gap))) angle = Math.PI - angle;
        while (!fits(xAt(angle, gap)) && gap > 0) gap = Math.max(0, gap - 10);
        a.hidden = !fits(xAt(angle, gap));
        a.style.left = xAt(angle, gap) + 'px';
        a.style.top = cy - Math.sin(angle) * dist(angle, gap) + 'px';
        a.style.setProperty('--rot', (angle * 180) / Math.PI + 'deg');
    });
}

function showArrows() {
    arrowLayer = document.createElement('div');
    arrowLayer.className = 'wn-arrows';
    let html = '';
    for (let i = 0; i < 30; i++) {
        // spread all around the button, at different distances
        const angle = (i / 30) * Math.PI * 2 + Math.random() * 0.2;
        const gap = Math.random() * 90; // space between the arrow tip and the button
        html += `<div class="wn-arrow" data-angle="${angle}" data-gap="${gap}" style="--bob:${(0.6 + Math.random() * 0.6).toFixed(2)}s;--wob:${(0.8 + Math.random() * 0.8).toFixed(2)}s;--delay:-${(Math.random() * 2).toFixed(2)}s;--size:${Math.round(26 + Math.random() * 18)}px"><div class="wn-arrow-turn">${ARROW_SVG}</div></div>`;
    }
    arrowLayer.innerHTML = html;
    document.body.appendChild(arrowLayer);
    placeArrows();
    addEventListener('resize', placeArrows);
    document.fonts?.ready.then(placeArrows);
}

function removeArrows(remember) {
    if (remember && entries?.[0]) { try { localStorage.setItem(ARROWS_KEY, entries[0].id); } catch { /* private mode */ } }
    if (!arrowLayer) return;
    const layer = arrowLayer;
    arrowLayer = null;
    removeEventListener('resize', placeArrows);
    layer.classList.add('gone');
    setTimeout(() => layer.remove(), 400);
}

load().then((items) => {
    let done = null;
    try { done = localStorage.getItem(ARROWS_KEY); } catch { /* private mode */ }
    if (items[0] && items[0].id !== done) showArrows();
}).catch(() => {});

// a new entry nobody has seen yet on this browser: open it straight away (and keep the dot until then)
load().then((items) => {
    if (!items[0] || items[0].id === seen()) return;
    btn.classList.add('has-new');
    // wait for the page to settle, and never cover another popup (+18 check, a game opened from a link…)
    setTimeout(() => { if (!document.querySelector('.modal-overlay.active')) open(); }, 900);
}).catch(() => {});
