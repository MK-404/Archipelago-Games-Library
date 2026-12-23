// Archipelago Games Library - Frontend
import * as UI from './archipelago-ui.js';

const DISCORD_CLIENT_ID = '1517486577381806231';
// Cloudflare worker: Discord login, favorites/votes and the online counter (worker/ in this repo).
// On localhost the site talks to `wrangler dev` instead.
const WORKER_URL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname)
    ? 'http://localhost:8787'
    : 'https://archipelago-games-library-auth.lellone-ciao.workers.dev';
const DISCORD_WORKER_CALLBACK = 'https://archipelago-games-library-auth.lellone-ciao.workers.dev/discord/callback';

const LINK_ICONS = { github: 'icons/github-logo.png', discord: 'icons/discord-logo.png', archipelago: 'icons/archipelago-logo.png' };
const CORE_ICON = 'icons/archipelago-logo.png';

// State
let allGames = [];
let displayedGames = [];
let showAdultContent = false;
let currentUser = null;
let userFavorites = [];
let userVotes = [];
let userToPlay = [];
let userPlayed = [];
let tagScores = {};      // community votes: { game: { tag: net score } }
let myTagVotes = {};     // this user's votes: { game: { tag: 1 | -1 } }
let activeTags = new Set();
// a tag RAWG/the build didn't give needs this many net votes to show; a given tag hides at this score
const TAG_SHOW = 2, TAG_HIDE = -3;   // a suggested tag shows at +2, a tag from RAWG goes away at -3
const TAG_GROUPS = [['platform', 'Platform'], ['genre', 'Genre & style'], ['series', 'Series']];   // RAWG genres and style tags are one group
let TAG_KIND = new Map(); // tag → group, built from the data
let voteCounts = {};
let activeFilters = new Set();   // chips pressed together; empty = All
let modalGame = null;

// DOM Elements
const $ = (id) => document.getElementById(id);
const searchInput = $('searchInput');
const view = document.getElementById('view-games');
const searchBox = view.querySelector('.search-box');
const sortSelect = $('sortSelect');
const gamesGrid = $('gamesGrid');
const gameCount = $('gameCount');
const filterChips = $('filterChips');
const adultContentToggle = $('adultContentToggle');
const ageVerificationModal = $('ageVerificationModal');
const gameModal = $('gameModal');
const afterDarkButton = document.querySelector('.discord-button.after-dark');
const toast = $('toast');

// Fill every [data-ico] placeholder with its inline SVG
function fillIcons(root = document) {
    root.querySelectorAll('[data-ico]').forEach(el => {
        const svg = UI.ICONS[el.dataset.ico];
        if (!svg) return;
        if (el.tagName === 'SPAN' && !el.childElementCount) el.outerHTML = svg;
        else { el.removeAttribute('data-ico'); el.insertAdjacentHTML('afterbegin', svg); }
    });
}

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
    fillIcons();

    if (localStorage.getItem('showAdultContent') === 'true') {
        showAdultContent = true;
        adultContentToggle.checked = true;
    }
    updateAfterDarkButton();

    initAuth();
    initAuthUI();
    initPresence();
    renderSkeletons();

    try {
        const tasks = [loadGamesData(), loadVoteCounts()];
        if (currentUser) tasks.push(loadUserData());
        await Promise.all(tasks);
    } catch (error) {
        showError(error.message);
        console.error(error);
        return;
    }

    handleSearch();
    UI.enableCardTilt(gamesGrid);
    openGameFromLocation();
    window.addEventListener('hashchange', openGameFromLocation);
    window.addEventListener('popstate', openGameFromLocation);

    $('randomBtn').addEventListener('click', openRandomGame);
    $('tagFilterBtn').addEventListener('click', toggleTagPanel);
    $('tagPanel').addEventListener('click', (e) => {
        const b = e.target.closest('[data-tag]');
        if (b) toggleTag(b.dataset.tag);
        else if (e.target.closest('.tag-clear')) { activeTags.clear(); handleSearch(); }
    });
    $('modalTags').addEventListener('click', handleModalTagClick);
    $('modalTags').addEventListener('change', (e) => {
        if (e.target.id !== 'tagAdd' || !e.target.value) return;
        if (!currentUser) { askLogin(); e.target.value = ''; return; }
        voteTag(modalGame.name, e.target.value, 1);
    });

    searchInput.addEventListener('input', () => {
        searchBox.classList.toggle('has-value', searchInput.value !== '');
        handleSearch();
    });
    view.querySelector('.search-clear').addEventListener('click', (e) => {
        e.preventDefault();
        searchInput.value = '';
        searchBox.classList.remove('has-value');
        searchInput.focus();
        handleSearch();
    });
    sortSelect.addEventListener('change', handleSearch);

    filterChips.addEventListener('click', (e) => {
        const chip = e.target.closest('.chip[data-filter]');
        if (!chip) return;
        toggleFilter(chip.dataset.filter);
    });

    gamesGrid.addEventListener('click', handleGridClick);

    adultContentToggle.addEventListener('change', handleAdultToggle);
    $('ageConfirmYes').addEventListener('click', confirmAge);
    $('ageConfirmNo').addEventListener('click', denyAge);
    $('ageClose').addEventListener('click', denyAge);
    ageVerificationModal.addEventListener('click', (e) => {
        if (e.target === ageVerificationModal) denyAge();
    });

    $('modalClose').addEventListener('click', closeModal);
    gameModal.addEventListener('click', (e) => {
        if (e.target === gameModal) closeModal();
    });
    gameModal.addEventListener('click', handleModalActionClick);

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (ageVerificationModal.classList.contains('active')) denyAge();
        else if (gameModal.classList.contains('active')) closeModal();
    });
});

// Load pre-built games data
async function loadGamesData() {
    const response = await fetch('data/games.json');
    if (!response.ok) throw new Error("games.json didn't respond. Try again in a moment.");

    const data = await response.json();
    allGames = data.games;
    buildTagKinds();
    $('navGameCount').textContent = allGames.length;
    $('adultCount').textContent = `${allGames.filter(isAfterDark).length} games`;

    if (data.generated) {
        const date = new Date(data.generated);
        $('lastUpdate').textContent =
            'Last update: ' + date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) + ', ' + date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    }
}

function isGameNew(game) {
    return game.isNew === true;
}

function isAfterDark(game) {
    return game.isAdult === true;
}

// =====================
// +18 / AGE VERIFICATION
// =====================
function updateAfterDarkButton() {
    if (afterDarkButton) afterDarkButton.classList.toggle('hidden', !showAdultContent);
}

function handleAdultToggle() {
    if (adultContentToggle.checked) {
        if (!showAdultContent) openOverlay(ageVerificationModal);
    } else {
        setAdult(false);
    }
}

function setAdult(value, fromOtherView = false) {
    showAdultContent = value;
    localStorage.setItem('showAdultContent', String(value));
    adultContentToggle.checked = value;
    updateAfterDarkButton();
    handleSearch();
    // games and tools live on the same page: keep both +18 toggles in sync
    if (!fromOtherView) window.dispatchEvent(new CustomEvent('adult-change', { detail: { value, source: 'games' } }));
}
window.addEventListener('adult-change', (e) => {
    if (e.detail.source !== 'games' && e.detail.value !== showAdultContent) setAdult(e.detail.value, true);
});

function confirmAge() {
    closeOverlay(ageVerificationModal);
    setAdult(true);
}

function denyAge() {
    closeOverlay(ageVerificationModal);
    setAdult(false);
}

function openOverlay(overlay) {
    overlay.classList.add('active');
    document.body.classList.add('modal-open');
    const close = overlay.querySelector('.modal-close');
    if (close) close.focus();
}

function closeOverlay(overlay) {
    overlay.classList.remove('active');
    if (!document.querySelector('.modal-overlay.active')) document.body.classList.remove('modal-open');
}

// =====================
// FILTER / SORT / RENDER
// =====================
function getStatusPriority(status) {
    const statusLower = status ? status.toLowerCase() : '';
    if (statusLower.includes('broken')) return 6;
    if (statusLower.includes('unstable')) return 5;
    if (statusLower.includes('stable')) return 4;
    if (statusLower.includes('merged')) return 1;
    return 99;
}

const byDate = (g) => g.addedDate ? new Date(g.addedDate) : new Date(0);

function sortGames(games, sortOption) {
    const sorted = [...games];
    switch (sortOption) {
        case 'default':
            sorted.sort((a, b) => {
                // Favorites first (only when logged in), then new games
                const aFav = currentUser && userFavorites.includes(a.name);
                const bFav = currentUser && userFavorites.includes(b.name);
                if (aFav !== bFav) return aFav ? -1 : 1;
                if (isGameNew(a) !== isGameNew(b)) return isGameNew(a) ? -1 : 1;
                // new games: most recently added first
                if (isGameNew(a)) return (byDate(b) - byDate(a)) || a.name.localeCompare(b.name);
                return a.name.localeCompare(b.name);
            });
            break;
        case 'alpha-asc':
            sorted.sort((a, b) => a.name.localeCompare(b.name));
            break;
        case 'alpha-desc':
            sorted.sort((a, b) => b.name.localeCompare(a.name));
            break;
        case 'status':
            sorted.sort((a, b) => {
                const diff = getStatusPriority(a.stability || a.status) - getStatusPriority(b.stability || b.status);
                return diff || a.name.localeCompare(b.name);
            });
            break;
        case 'date-newest':
            sorted.sort((a, b) => byDate(b) - byDate(a));
            break;
        case 'date-oldest':
            sorted.sort((a, b) => byDate(a) - byDate(b));
            break;
        case 'toplay': {
            // the user's "to play" games first (favourites among them on top, then in the order they were added),
            // then everything else in the default order
            const rank = (g) => {
                const i = currentUser ? userToPlay.indexOf(g.name) : -1;
                if (i < 0) return Infinity;
                return userFavorites.includes(g.name) ? i - userToPlay.length : i;
            };
            return sortGames(games, 'default').sort((a, b) => (rank(a) - rank(b)) || 0);
        }
        case 'metascore':
            // scored games best first, the rest alphabetically after them
            sorted.sort((a, b) => ((b.metascore || 0) - (a.metascore || 0)) || a.name.localeCompare(b.name));
            break;
        case 'votes':
            sorted.sort((a, b) => {
                const diff = (voteCounts[gameKey(b.name)] || 0) - (voteCounts[gameKey(a.name)] || 0);
                return diff || a.name.localeCompare(b.name);
            });
            break;
    }
    return sorted;
}

function matchesFilter(game, filter) {
    if (filter === 'all') return true;
    if (filter === 'core') return game.prStatus === 'Core';
    if (filter === 'favorites') return userFavorites.includes(game.name);
    if (filter === 'toplay') return userToPlay.includes(game.name);
    if (filter === 'played') return userPlayed.includes(game.name);
    return (game.stability || game.status) === filter;
}

// Chips stack: a game must pass every pressed chip. The statuses are the exception: a game has only one,
// so Stable + Unstable means "stable or unstable". All clears everything.
const STATUS_FILTERS = ['Stable', 'Unstable', 'Broken on Main'];
function passesFilters(game) {
    const statuses = [...activeFilters].filter(f => STATUS_FILTERS.includes(f));
    if (statuses.length && !statuses.some(f => matchesFilter(game, f))) return false;
    return [...activeFilters].every(f => STATUS_FILTERS.includes(f) || matchesFilter(game, f));
}

function toggleFilter(filter) {
    if (filter === 'all') activeFilters.clear();
    else if (activeFilters.has(filter)) activeFilters.delete(filter);
    else activeFilters.add(filter);
    filterChips.querySelectorAll('.chip[data-filter]').forEach(c => c.setAttribute('aria-pressed',
        String(c.dataset.filter === 'all' ? activeFilters.size === 0 : activeFilters.has(c.dataset.filter))));
    handleSearch();
}

function updateChipCounts(visible) {
    filterChips.querySelectorAll('.chip[data-filter]').forEach(chip => {
        chip.querySelector('.chip-count').textContent = visible.filter(g => matchesFilter(g, chip.dataset.filter)).length;
    });
    // the personal lists only exist when logged in
    for (const f of ['favorites', 'toplay', 'played']) filterChips.querySelector(`[data-filter="${f}"]`).classList.toggle('hidden', !currentUser);
    if (!currentUser) for (const f of ['favorites', 'toplay', 'played']) if (activeFilters.has(f)) toggleFilter(f);
}

function normalizeText(text) {
    return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function handleSearch() {
    const query = normalizeText(searchInput.value.trim());
    const visible = allGames.filter(game => showAdultContent || !isAfterDark(game));
    updateChipCounts(visible);

    // the search box also finds tags: "roguelike", "ps2", "sonic"…
    const matchesQuery = (game) => normalizeText(game.name).includes(query)
        || gameTags(game).some(t => { const n = normalizeText(t); return n === query || (query.length >= 3 && n.startsWith(query)); });
    const filtered = visible.filter(game =>
        (!query || matchesQuery(game)) && passesFilters(game)
        && [...activeTags].every(t => gameTags(game).includes(t)));
    renderTagPanel(visible);

    displayedGames = sortGames(filtered, sortSelect.value);
    const count = displayedGames.length;
    gameCount.innerHTML = `<b>${count}</b> ${count === 1 ? 'game' : 'games'}`;
    renderGames();
}

function renderGames() {
    if (displayedGames.length === 0) {
        renderEmptyState();
        return;
    }
    gamesGrid.innerHTML = displayedGames.map((game, index) => UI.gameCardHTML(game, {
        favorited: currentUser && userFavorites.includes(game.name),
        toplay: currentUser && userToPlay.includes(game.name),
        played: currentUser && userPlayed.includes(game.name),
        showScore: sortSelect.value === 'metascore',   // the score on the cover only while sorting by it
        voted: currentUser && userVotes.includes(game.name),
        votes: voteCounts[gameKey(game.name)] || 0,
        coreIcon: CORE_ICON,
        index
    })).join('');
    gamesGrid.querySelectorAll('img.game-cover').forEach(img => {
        img.addEventListener('error', () => img.classList.add('error'), { once: true });
    });
}

function renderSkeletons() {
    const sk = '<div class="skeleton-card"><div class="sk-cover"></div><div class="sk-line"></div><div class="sk-line short"></div></div>';
    gamesGrid.insertAdjacentHTML('beforeend', sk.repeat(10));
}

function renderEmptyState() {
    const q = searchInput.value.trim();
    const parts = [];
    if (q) parts.push(`Nothing matches “${UI.esc(q)}”.`);
    else parts.push('No games in this filter.');
    if (!showAdultContent) parts.push('18+ entries are hidden.');
    gamesGrid.innerHTML = `<div class="empty-state"><h3 class="state-title">No games found</h3><p>${parts.join(' ')}</p><button class="btn primary" type="button" id="clearAll">Clear search &amp; filters</button></div>`;
    $('clearAll').addEventListener('click', () => {
        searchInput.value = '';
        searchBox.classList.remove('has-value');
        sortSelect.value = 'default';
        activeTags.clear();
        toggleFilter('all');   // All + Sort By, nothing else pressed
    });
}

function showError(message) {
    gamesGrid.innerHTML = '';
    $('errorText').textContent = message;
    $('errorMessage').classList.remove('hidden');
}

function showToast(html, ms = 3200) {
    toast.innerHTML = html;
    toast.classList.add('show');
    clearTimeout(showToast.t);
    showToast.t = setTimeout(() => toast.classList.remove('show'), ms);
    const btn = toast.querySelector('.discord-login-btn');
    if (btn) btn.addEventListener('click', triggerDiscordLogin);
}

function askLogin() {
    showToast('Log in with Discord to vote, save favourites and keep a to-play list <button class="discord-login-btn" type="button"><img class="discord-icon" src="icons/discord-logo.png" alt="">Login</button>');
}

function handleGridClick(e) {
    const card = e.target.closest('.game-card');
    if (!card) return;
    const game = displayedGames[+card.dataset.index];
    if (!game) return;

    if (e.target.closest('.star-btn')) {
        e.stopPropagation();
        if (!currentUser) { askLogin(); return; }
        toggleFavorite(game.name);
        return;
    }
    if (e.target.closest('.played-btn')) {
        e.stopPropagation();
        if (!currentUser) { askLogin(); return; }
        togglePlayed(game.name);
        return;
    }
    if (e.target.closest('.toplay-btn')) {
        e.stopPropagation();
        if (!currentUser) { askLogin(); return; }
        toggleToPlay(game.name);
        return;
    }
    if (e.target.closest('.thumbs-btn')) {
        e.stopPropagation();
        if (!currentUser) { askLogin(); return; }
        toggleVote(game.name);
        return;
    }
    // the card is a link to /games/<slug>/: Ctrl/Cmd/Shift-click opens it in a new tab as usual
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openGameModal(game);
}

// =====================
// MODAL
// =====================
const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—';

function renderLinkSection(sectionId, containerId, field, withPrimary) {
    const links = UI.validLinks(field);
    $(sectionId).hidden = links.length === 0;
    $(containerId).innerHTML = links.map((l, i) => UI.linkHTML(l, { primary: withPrimary && i === 0, icons: LINK_ICONS })).join('');
    return links;
}

function openGameModal(game) {
    modalGame = game;
    const stability = game.stability || game.status || '';
    const [cls, label, icon] = UI.statusOf(stability);

    $('modalTitle').textContent = game.name;
    $('modalPoster').src = game.coverPath || '';

    const row = $('modalStatusRow');
    row.classList.remove('border-green', 'border-yellow', 'border-red');
    row.classList.add(cls);
    $('modalStatus').innerHTML = UI.ICONS[icon] + UI.esc(label);

    const pr = $('modalPrStatus');
    pr.className = 'modal-pr-status';
    if (game.prStatus === 'Core') {
        pr.classList.add('pr-core');
        pr.innerHTML = `<img src="${CORE_ICON}" alt="">Core`;
        pr.classList.toggle('hidden', false);
    } else if (game.prStatus === 'Merged') {
        pr.classList.add('pr-merged');
        pr.innerHTML = UI.ICONS.merged + 'Merged';
        pr.classList.toggle('hidden', false);
    } else {
        pr.classList.toggle('hidden', true);
    }
    $('modalNew').classList.toggle('hidden', !isGameNew(game));
    $('modalAdult').classList.toggle('hidden', !isAfterDark(game));

    const banner = $('modalBanner');
    banner.classList.remove('is-default', 'no-banner');
    banner.style.backgroundImage = game.bannerPath ? `url("${game.bannerPath}")` : '';
    if (!game.bannerPath) banner.classList.add('no-banner');
    else if (game.bannerPath.endsWith('_default.png')) banner.classList.add('is-default');

    $('factStatus').textContent = stability || '—';
    $('factPr').textContent = game.prStatus && game.prStatus !== '--' ? game.prStatus : '—';
    $('factAdded').textContent = fmtDate(game.addedDate);
    UI.fillAiDisclosure($('factAiRow'), $('factAiNote'), game.disclosures);
    const isDefault = p => !p || p.endsWith('_default.png');
    UI.fillArtworkLink($('artworkLink'), game.name, 'Game', isDefault(game.coverPath) || isDefault(game.bannerPath));
    UI.fillReportLink($('reportLink'), game.name, 'Game');
    // Metascore always shown in the popup ("—" when there's none)
    $('factScore').textContent = game.metascore || '—';
    $('factScore').className = 'metascore-inline ' + (game.metascore ? UI.metascoreClass(game.metascore) : 'ms-none');
    $('factPlatformsRow').hidden = !(game.platforms || []).length;
    $('factPlatforms').textContent = (game.platforms || []).join(', ');
    $('rawgCredit').hidden = !game.metascore && !(game.platforms || []).length;
    renderModalTags();
    $('modalSummary').hidden = !game.summary;
    $('modalSummary').textContent = game.summary || '';
    // its own address: archipelagolibrary.com/games/celeste/ (back button closes the popup)
    const path = gamePath(game);
    if (path && location.pathname !== path) history.pushState({ gameModal: true }, '', path + location.search);
    document.title = gameTitle(game);
    setCanonical(location.origin + (path || HOME_PATH));
    $('seoGame')?.remove();   // the text version for search engines isn't needed once the popup is open

    const downloads = renderLinkSection('modalLinksSection', 'modalLinks', game.links, true);
    renderLinkSection('modalSetupSection', 'modalSetup', game.setupGuides, false);
    renderLinkSection('modalSupportSection', 'modalSupport', game.support, false);

    const notes = UI.notesHTML(game.notes);
    $('modalNotesSection').hidden = !notes;
    $('modalNotes').innerHTML = notes;

    // Mobile sticky footer: primary download + the two actions
    $('modalFooter').innerHTML = (downloads[0] ? UI.linkHTML(downloads[0], { primary: true, icons: LINK_ICONS }) : '') + $('modalActions').innerHTML;
    syncModalActions();

    gameModal.querySelector('.modal-scroll').scrollTop = 0;
    openOverlay(gameModal);
}

function syncModalActions() {
    if (!modalGame) return;
    const fav = !!currentUser && userFavorites.includes(modalGame.name);
    const voted = !!currentUser && userVotes.includes(modalGame.name);
    const toplay = !!currentUser && userToPlay.includes(modalGame.name);
    const played = !!currentUser && userPlayed.includes(modalGame.name);
    gameModal.querySelectorAll('.modal-action.played-btn').forEach(b => {
        b.classList.toggle('active', played);
        b.setAttribute('aria-pressed', String(played));
    });
    const votes = voteCounts[gameKey(modalGame.name)] || 0;
    gameModal.querySelectorAll('.modal-action.star-btn').forEach(b => {
        b.classList.toggle('favorited', fav);
        b.setAttribute('aria-pressed', String(fav));
    });
    gameModal.querySelectorAll('.modal-action.toplay-btn').forEach(b => {
        b.classList.toggle('active', toplay);
        b.setAttribute('aria-pressed', String(toplay));
    });
    gameModal.querySelectorAll('.modal-action.thumbs-btn').forEach(b => {
        b.classList.toggle('voted', voted);
        b.setAttribute('aria-pressed', String(voted));
        b.querySelector('.vote-count').textContent = votes;
    });
}

function handleModalActionClick(e) {
    const btn = e.target.closest('.modal-action');
    if (!btn || !modalGame) return;
    if (btn.classList.contains('share-btn')) { copyGameLink(modalGame.name); return; }
    if (!currentUser) { askLogin(); return; }
    if (btn.classList.contains('star-btn')) toggleFavorite(modalGame.name);
    else if (btn.classList.contains('toplay-btn')) toggleToPlay(modalGame.name);
    else if (btn.classList.contains('played-btn')) togglePlayed(modalGame.name);
    else toggleVote(modalGame.name);
}

function closeModal() {
    hideGameModal();
    // back to the list's address: go back if we came from it, otherwise replace (opened from a link)
    if (history.state?.gameModal) history.back();
    else if (gameFromLocation() !== undefined || location.hash.startsWith('#game=')) history.replaceState(null, '', HOME_PATH + location.search);
}

function hideGameModal() {
    closeOverlay(gameModal);
    modalGame = null;
    window.restoreViewTitle?.();
    setCanonical(location.origin + HOME_PATH);
}

// =====================
// AUTH FUNCTIONS
// =====================
function initAuth() {
    const hash = window.location.hash;
    if (hash && hash.includes('discord_id=')) {
        const params = new URLSearchParams(hash.substring(1));
        const id = params.get('discord_id');
        const username = params.get('username');
        const avatar = params.get('avatar');
        const token = params.get('token');
        const displayName = params.get('display_name') || username;
        if (id && username && token) {
            localStorage.setItem('discord_user', JSON.stringify({ id, username, displayName, avatar, token }));
            history.replaceState(null, '', window.location.pathname + window.location.search);
        }
    }
    if (hash && hash.includes('auth_error=')) {
        const params = new URLSearchParams(hash.substring(1));
        console.warn('Discord auth error:', params.get('auth_error'), params.get('detail'));
        history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    const stored = localStorage.getItem('discord_user');
    if (stored) {
        try { currentUser = JSON.parse(stored); } catch (e) { localStorage.removeItem('discord_user'); }
        // logins from before the move to Cloudflare have no token: ask for a fresh login
        if (currentUser && !currentUser.token) { localStorage.removeItem('discord_user'); currentUser = null; }
    }
}

function initAuthUI() {
    const loginBtn = $('discord-login-btn');
    const userInfo = $('user-info');

    document.body.classList.toggle('logged-out', !currentUser);
    if (currentUser) {
        loginBtn.style.display = 'none';
        userInfo.style.display = 'flex';
        // Discord display name; logins from before it was saved fall back to the username
        $('user-name').textContent = currentUser.displayName || currentUser.username;
        $('user-avatar').src = currentUser.avatar
            ? `https://cdn.discordapp.com/avatars/${currentUser.id}/${currentUser.avatar}.png?size=64`
            : `https://cdn.discordapp.com/embed/avatars/${parseInt(currentUser.id) % 6}.png`;
    } else {
        loginBtn.style.display = 'flex';
        userInfo.style.display = 'none';
    }
}

$('discord-login-btn').addEventListener('click', triggerDiscordLogin);
$('logout-btn').addEventListener('click', logout);
function logout() {
    localStorage.removeItem('discord_user');
    currentUser = null;
    userFavorites = [];
    userVotes = [];
    userToPlay = [];
    userPlayed = [];
    myTagVotes = {};
    initAuthUI();
    handleSearch();
}

function triggerDiscordLogin() {
    const redirectUri = encodeURIComponent(DISCORD_WORKER_CALLBACK);
    window.location.href = `https://discord.com/oauth2/authorize?client_id=${DISCORD_CLIENT_ID}&response_type=code&scope=identify&redirect_uri=${redirectUri}`;
}

// =====================
// ONLINE COUNTER (WebSocket to the worker)
// =====================
function initPresence() {
    const counter = document.querySelector('.online-counter');
    if (!('WebSocket' in window)) { counter.style.display = 'none'; return; }
    let id = currentUser ? 'discord_' + currentUser.id : localStorage.getItem('archipelago_user_id');
    if (!id) {
        id = 'user_' + Math.random().toString(36).slice(2, 11) + '_' + Date.now();
        localStorage.setItem('archipelago_user_id', id);
    }
    let retry = 1000, ping = 0;
    const connect = () => {
        const ws = new WebSocket(WORKER_URL.replace(/^http/, 'ws') + '/presence?id=' + encodeURIComponent(id));
        ws.onopen = () => { retry = 1000; ping = setInterval(() => ws.readyState === 1 && ws.send('ping'), 45000); };
        ws.onmessage = (e) => {
            if (e.data === 'pong') return;
            try { $('onlineCount').textContent = JSON.parse(e.data).online; } catch (err) { /* ignore */ }
        };
        ws.onclose = () => { clearInterval(ping); setTimeout(connect, retry); retry = Math.min(retry * 2, 60000); };
    };
    connect();
}

// =====================
// FAVORITES / VOTES (worker + D1)
// =====================
function gameKey(name) {
    return name;
}

async function api(path, options = {}) {
    const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}) };
    if (currentUser) headers.Authorization = 'Bearer ' + currentUser.token;
    const res = await fetch(WORKER_URL + path, { ...options, headers });
    if (res.status === 401 && currentUser) { logout(); askLogin(); throw new Error('unauthorized'); }
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `${path} → ${res.status}`);
    return res.json();
}

async function loadVoteCounts() {
    try {
        const data = await api('/api/votes');
        voteCounts = data.counts || {};
        tagScores = data.tags || {};
    } catch (e) {
        console.warn('Failed to load vote counts:', e.message);
    }
}

// One retry; if the lists still can't be loaded, say so (empty stars would look like everything was lost)
async function loadUserData() {
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const data = await api('/api/me');
            userFavorites = data.favorites || [];
            userVotes = data.votes || [];
            userToPlay = data.toplay || [];
            userPlayed = data.played || [];
            myTagVotes = data.tagVotes || {};
            return;
        } catch (e) {
            console.warn('Failed to load user data:', e.message);
            if (e.message === 'unauthorized') return;
            if (attempt === 0) await new Promise(r => setTimeout(r, 1500));
        }
    }
    showToast(`Couldn't load your favorites and lists right now. They're still saved: reload the page in a moment.`, 7000);
}

// Update the card buttons for one game without re-rendering the grid
function updateCard(gameName) {
    const card = [...gamesGrid.querySelectorAll('.game-card')].find(c => c.dataset.name === gameName);
    if (card) {
        const fav = userFavorites.includes(gameName);
        const voted = userVotes.includes(gameName);
        for (const [sel, on] of [['.toplay-btn', userToPlay.includes(gameName)], ['.played-btn', userPlayed.includes(gameName)]]) {
            const b = card.querySelector(sel);
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', String(on));
        }
        const star = card.querySelector('.star-btn');
        const thumbs = card.querySelector('.thumbs-btn');
        star.classList.toggle('favorited', fav);
        star.setAttribute('aria-pressed', String(fav));
        thumbs.classList.toggle('voted', voted);
        thumbs.setAttribute('aria-pressed', String(voted));
        thumbs.querySelector('.vote-count').textContent = voteCounts[gameKey(gameName)] || 0;
    }
    syncModalActions();
}

// Saves one switch (favorite, to play, played, vote), with one retry. If it still fails, `undo` puts the
// button back and the user is told, so nothing looks saved when it isn't.
async function saveToggle(kind, gameName, on, undo) {
    const body = JSON.stringify({ kind, game: gameName, on });
    for (let attempt = 0; ; attempt++) {
        try {
            return await api('/api/toggle', { method: 'POST', body });
        } catch (e) {
            if (e.message === 'unauthorized') return null;   // api() already logged out and asked to log in
            if (attempt === 0) { await new Promise(r => setTimeout(r, 1200)); continue; }
            console.warn(`Failed to save ${kind}:`, e.message);
            undo();
            handleSearch();
            syncModalActions();
            showToast(`Couldn't save that, please try again in a moment.`, 4500);
            return null;
        }
    }
}

async function toggleFavorite(gameName) {
    if (!currentUser) return;
    const isFav = userFavorites.includes(gameName);
    userFavorites = isFav ? userFavorites.filter(n => n !== gameName) : [...userFavorites, gameName];

    if (sortSelect.value === 'default' || sortSelect.value === 'toplay' || activeFilters.has('favorites')) handleSearch();
    else { updateCard(gameName); updateChipCounts(allGames.filter(g => showAdultContent || !isAfterDark(g))); }
    syncModalActions();

    await saveToggle('favorite', gameName, !isFav, () => { userFavorites = isFav ? [...userFavorites, gameName] : userFavorites.filter(n => n !== gameName); });
}

async function toggleToPlay(gameName) {
    if (!currentUser) return;
    const isOn = userToPlay.includes(gameName);
    userToPlay = isOn ? userToPlay.filter(n => n !== gameName) : [...userToPlay, gameName];

    if (sortSelect.value === 'toplay' || activeFilters.has('toplay')) handleSearch();
    else updateCard(gameName);
    syncModalActions();

    await saveToggle('toplay', gameName, !isOn, () => { userToPlay = isOn ? [...userToPlay, gameName] : userToPlay.filter(n => n !== gameName); });
}

async function toggleVote(gameName) {
    if (!currentUser) return;
    const hasVoted = userVotes.includes(gameName);
    const key = gameKey(gameName);

    userVotes = hasVoted ? userVotes.filter(n => n !== gameName) : [...userVotes, gameName];
    voteCounts[key] = Math.max(0, (voteCounts[key] || 0) + (hasVoted ? -1 : 1));

    if (sortSelect.value === 'votes') handleSearch();
    else updateCard(gameName);
    syncModalActions();

    const res = await saveToggle('vote', gameName, !hasVoted, () => {
        userVotes = hasVoted ? [...userVotes, gameName] : userVotes.filter(n => n !== gameName);
        voteCounts[key] = Math.max(0, (voteCounts[key] || 0) + (hasVoted ? 1 : -1));
    });
    if (typeof res?.count === 'number' && res.count !== voteCounts[key]) { voteCounts[key] = res.count; updateCard(gameName); }
}

async function togglePlayed(gameName) {
    if (!currentUser) return;
    const isOn = userPlayed.includes(gameName);
    const toPlayBefore = userToPlay;
    userPlayed = isOn ? userPlayed.filter(n => n !== gameName) : [...userPlayed, gameName];
    // finished a game: it comes off the to-play list (the worker does the same)
    if (!isOn) userToPlay = userToPlay.filter(n => n !== gameName);

    if (activeFilters.has('toplay') || activeFilters.has('played') || sortSelect.value === 'toplay') handleSearch();
    else { updateCard(gameName); updateChipCounts(allGames.filter(g => showAdultContent || !isAfterDark(g))); }
    syncModalActions();

    await saveToggle('played', gameName, !isOn, () => {
        userPlayed = isOn ? [...userPlayed, gameName] : userPlayed.filter(n => n !== gameName);
        userToPlay = toPlayBefore;
    });
}

// =====================
// TAGS (build data + community votes)
// =====================
function buildTagKinds() {
    TAG_KIND = new Map();
    for (const g of allGames) {
        for (const t of g.platforms || []) TAG_KIND.set(t, 'platform');
        for (const t of g.genres || []) if (!TAG_KIND.has(t)) TAG_KIND.set(t, 'genre');
        if (g.series && !TAG_KIND.has(g.series)) TAG_KIND.set(g.series, 'series');
        for (const t of g.tags || []) if (!TAG_KIND.has(t)) TAG_KIND.set(t, 'genre');
    }
}

function baseTags(game) {
    return new Set([...(game.platforms || []), ...(game.genres || []), ...(game.series ? [game.series] : []), ...(game.tags || [])]);
}

/** The tags a game shows: its own ones unless voted down, plus suggested ones with enough votes. */
function gameTags(game) {
    const base = baseTags(game);
    const scores = tagScores[game.name] || {};
    const out = [...base].filter(t => (scores[t] || 0) > TAG_HIDE);
    for (const [t, n] of Object.entries(scores)) if (!base.has(t) && TAG_KIND.has(t) && n >= TAG_SHOW) out.push(t);
    return out;
}

// the red arrow next to Tags goes away for good once the panel has been opened
if (localStorage.getItem('tags_arrow_done')) $('tagsArrow')?.remove();
function toggleTagPanel() {
    localStorage.setItem('tags_arrow_done', '1');
    $('tagsArrow')?.remove();
    const panel = $('tagPanel');
    panel.hidden = !panel.hidden;
    $('tagFilterBtn').setAttribute('aria-expanded', String(!panel.hidden));
}

function toggleTag(tag) {
    if (activeTags.has(tag)) activeTags.delete(tag); else activeTags.add(tag);
    handleSearch();
}

function renderTagPanel(visible) {
    const counts = new Map();
    for (const g of visible) for (const t of gameTags(g)) counts.set(t, (counts.get(t) || 0) + 1);
    const n = activeTags.size;
    $('tagFilterBtn').querySelector('.tag-filter-count').textContent = n ? ` · ${n}` : '';
    $('tagFilterBtn').classList.toggle('has-tags', n > 0);
    const groups = TAG_GROUPS.map(([kind, label]) => {
        const tags = [...counts].filter(([t]) => TAG_KIND.get(t) === kind)
            .sort((a, b) => (kind === 'platform' || kind === 'series' ? a[0].localeCompare(b[0]) : b[1] - a[1] || a[0].localeCompare(b[0])));
        if (!tags.length) return '';
        return `<div class="tag-group"><h4>${label}</h4><div class="tag-list">${tags.map(([t, c]) =>
            `<button class="tag-chip-filter" type="button" data-tag="${UI.esc(t)}" aria-pressed="${activeTags.has(t)}">${UI.esc(t)} <span>${c}</span></button>`).join('')}</div></div>`;
    }).join('');
    $('tagPanel').innerHTML = (n ? '<button class="tag-clear" type="button">Clear tags</button>' : '') + groups;
}

function renderModalTags() {
    if (!modalGame) return;
    const game = modalGame;
    const shown = gameTags(game);
    const mine = myTagVotes[game.name] || {};
    const scores = tagScores[game.name] || {};
    // tags this user suggested that don't have enough votes yet
    const pending = Object.keys(mine).filter(t => mine[t] === 1 && !shown.includes(t) && TAG_KIND.has(t));
    const order = (t) => TAG_GROUPS.findIndex(([k]) => k === TAG_KIND.get(t));
    const chip = (t, extra = '') => {
        const v = mine[t] || 0;
        return `<span class="tag-chip${v === 1 ? ' up' : v === -1 ? ' down' : ''}${extra}">
            <button class="tag-name" type="button" data-tag="${UI.esc(t)}" title="Show all games tagged ${UI.esc(t)}">${UI.esc(t)}</button>
            <button class="tag-vote" type="button" data-tag="${UI.esc(t)}" data-v="1" aria-label="${UI.esc(t)} fits" title="Fits (${scores[t] || 0})">▲</button>
            <button class="tag-vote" type="button" data-tag="${UI.esc(t)}" data-v="-1" aria-label="${UI.esc(t)} doesn't fit" title="Doesn't fit">▼</button>
        </span>`;
    };
    const used = new Set([...shown, ...pending]);
    const options = TAG_GROUPS.map(([kind, label]) => {
        const tags = [...TAG_KIND].filter(([t, k]) => k === kind && !used.has(t)).map(([t]) => t).sort((a, b) => a.localeCompare(b));
        return tags.length ? `<optgroup label="${label}">${tags.map(t => `<option value="${UI.esc(t)}">${UI.esc(t)}</option>`).join('')}</optgroup>` : '';
    }).join('');
    $('modalTags').innerHTML = [...shown].sort((a, b) => order(a) - order(b) || a.localeCompare(b)).map(t => chip(t)).join('')
        + pending.map(t => chip(t, ' pending')).join('')
        + `<span class="tag-add-wrap"><select id="tagAdd" class="tag-add" aria-label="Suggest a tag"><option value="">+ Suggest a tag</option>${options}</select></span>`;
}

function handleModalTagClick(e) {
    const vote = e.target.closest('.tag-vote');
    if (vote) {
        if (!currentUser) { askLogin(); return; }
        const tag = vote.dataset.tag, v = +vote.dataset.v;
        const current = (myTagVotes[modalGame.name] || {})[tag] || 0;
        voteTag(modalGame.name, tag, current === v ? 0 : v);   // pressing the same arrow again takes the vote back
        return;
    }
    const name = e.target.closest('.tag-name');
    if (name) {
        // show every game with this tag
        closeModal();
        activeTags = new Set([name.dataset.tag]);
        handleSearch();
        filterChips.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

async function voteTag(gameName, tag, value) {
    const mine = (myTagVotes[gameName] ||= {});
    const before = mine[tag] || 0;
    if (value) mine[tag] = value; else delete mine[tag];
    const scores = (tagScores[gameName] ||= {});
    scores[tag] = (scores[tag] || 0) + value - before;
    renderModalTags();
    if (activeTags.size || searchInput.value) handleSearch();
    try {
        const { score } = await api('/api/tagvote', { method: 'POST', body: JSON.stringify({ game: gameName, tag, value }) });
        if (typeof score === 'number' && score !== scores[tag]) { scores[tag] = score; renderModalTags(); }
    } catch (e) {
        // undo the optimistic change and say why
        if (before) mine[tag] = before; else delete mine[tag];
        scores[tag] = (scores[tag] || 0) - value + before;
        renderModalTags();
        if (activeTags.size || searchInput.value) handleSearch();
        const why = {
            account_too_new: 'Tag votes need a Discord account that is at least 30 days old.',
            too_many_votes: "You've voted on a lot of tags today. Try again tomorrow!",
            banned: "Your account can't vote anymore.",
            unknown_tag: "That tag isn't on the list.",
        }[e.message];
        if (why) showToast(UI.esc(why), 4500);
        console.warn('Failed to save tag vote:', e.message);
    }
}

// =====================
// LINKS TO A GAME, RANDOM GAME
// =====================
// encode () too, so Discord doesn't cut the link at a bracket
// <base href="/"> makes these work from any page: "/" and "/games/celeste/"
const HOME_PATH = new URL('./', document.baseURI).pathname;
const gamePath = (game) => game.slug ? new URL(`games/${game.slug}/`, document.baseURI).pathname : null;
/** Same title as the game's own page (build/game-pages.js) */
const gameTitle = (game) => game.seoTitle || `${game.name} – Archipelago Randomizer: Download & Setup`;
function setCanonical(url) {
    const link = document.querySelector('link[rel="canonical"]');
    if (link) link.href = url;
}

/** The game the address points at: a game, null (a /games/ address that doesn't exist), or undefined (not a game address). */
function gameFromLocation() {
    const m = location.pathname.slice(HOME_PATH.length).match(/^games\/([^/]+)\/?$/);
    if (m) return allGames.find(g => g.slug === m[1]) || null;
    if (location.hash.startsWith('#game=')) {   // old links: /#game=Celeste
        let name;
        try { name = decodeURIComponent(location.hash.slice(6)); } catch { return null; }
        return allGames.find(g => g.name === name) || null;
    }
    return undefined;
}

function openGameFromLocation() {
    const game = gameFromLocation();
    if (game === undefined) { if (modalGame) hideGameModal(); return; }
    if (game === null) { history.replaceState(null, '', HOME_PATH + location.search); if (modalGame) hideGameModal(); return; }
    if (location.hash.startsWith('#game=')) history.replaceState(null, '', gamePath(game) + location.search);
    if (modalGame !== game) openGameModal(game);
}

async function copyGameLink(name) {
    const game = allGames.find(g => g.name === name);
    const url = location.origin + (game && gamePath(game) || HOME_PATH);
    try {
        await navigator.clipboard.writeText(url);
        showToast('Link copied. Paste it anywhere to open this game.');
    } catch {
        showToast(UI.esc(url), 6000);
    }
}

function openRandomGame() {
    if (!displayedGames.length) { showToast('No games to pick from with these filters.'); return; }
    openGameModal(displayedGames[Math.floor(Math.random() * displayedGames.length)]);
}
