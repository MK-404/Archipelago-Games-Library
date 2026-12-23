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

btn.addEventListener('click', open);
modal.querySelector('.modal-close').addEventListener('click', close);
modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal.classList.contains('active')) close(); });

// a new entry nobody has seen yet on this browser: open it straight away (and keep the dot until then)
load().then((items) => {
    if (!items[0] || items[0].id === seen()) return;
    btn.classList.add('has-new');
    // wait for the page to settle, and never cover another popup (+18 check, a game opened from a link…)
    setTimeout(() => { if (!document.querySelector('.modal-overlay.active')) open(); }, 900);
}).catch(() => {});
