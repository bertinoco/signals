// Data path for GitHub Pages with `docs/` at repo root
const DATA_PATH = 'data/jobs.json';
const SIGNAL_THRESHOLD = 2;
// Every home section shows 6 before its "View all" — cards, findings, and
// jobs alike. 6 fills the card grid evenly at every width (3+3, 2+2+2, 1x6)
// and keeps the scroll short. Findings says "Read more"; its cap is
// FINDINGS_LIMIT in build-findings.py and should match this.
// build-home.py reads SECTION_LIMIT, SIGNAL_THRESHOLD, and
// NEW_KEY_WINDOW_DAYS straight out of this file to pre-render the same
// sections into index.html — keep them as plain `const NAME = number;`.
const SECTION_LIMIT = 6;
// How long a cluster/signal shows a "New" chip after its earliest carrying
// entry landed — self-expiring, so nothing has to remember to remove it.
// Deliberately not applied to individual roles (see renderTitles): those
// get added in near-daily batches, so "new" there would be constant and
// meaningless. Reserved for clusters and signals, which are rare, high-bar
// additions (see CLAUDE.md Step 4).
const NEW_KEY_WINDOW_DAYS = 30;
const FETCH_TIMEOUT_MS = 10000;
// The findings list isn't here: build-findings.py writes it into
// index.html, so it doesn't depend on jobs.json loading and mustn't be
// overwritten by its loading or error states.
const SECTION_CONTAINERS = ['cluster-grid', 'signal-list', 'title-list'];
// Symbol only — the ISO code is always shown alongside it (see fmt below),
// since a bare symbol is ambiguous (USD/CAD/AUD/HKD all use "$"). A currency
// missing here still renders correctly: no symbol, just the number and code.
const CURRENCY_SYMBOLS = {
  USD: '$',
  GBP: '£',
  CAD: '$',
  EUR: '€',
};
let showAllTitles = false;
let showAllClusters = false;
let showAllSignals = false;
let globalData = null;

// ── Copy ────────────────────────────────────────────────────
// All loading, empty, and error copy lives here. See copy-patterns.md
// for the rules these strings follow and why each one is worded this way.
const COPY = {
  loading: {
    title: 'Loading…',
  },
  empty: {
    clusters: {
      title: 'No responsibilities yet',
      body: 'Responsibilities appear here once the first job description is audited successfully.',
    },
    signals: {
      title: 'No skills yet',
      body: `Skills appear here once ${SIGNAL_THRESHOLD} or more postings ask for them.`,
    },
    titles: {
      title: 'No roles yet',
      body: 'Roles appear here as job descriptions are added to the dataset.',
    },
    // The findings empty state is written by build-findings.py, not here.
  },
  error: {
    offline: {
      title: "You're offline",
      body: 'Reconnect and try again.',
      retry: true,
    },
    network: {
      title: "The dataset didn't load",
      body: 'This is on our end. Try again, or come back in a few minutes.',
      retry: true,
    },
    timeout: {
      title: 'The dataset is taking too long',
      body: 'The request timed out before the file came back. Try again.',
      retry: true,
    },
    malformed: {
      title: "The dataset loaded, but we couldn't read it",
      body: 'Retrying won\'t fix this one. Email <a href="mailto:joe@bertino.co">joe@bertino.co</a> to take a look.',
      retry: false,
    },
  },
};

// ── State rendering ─────────────────────────────────────────
function announce(message) {
  const region = document.getElementById('a11y-status');
  if (region) region.textContent = message;
}

function stateMarkup({ variant, title, body, retry }) {
  return `
    <div class="state state--${variant}"${variant === 'error' ? ' role="alert"' : ''}>
      <p class="state-title">${title}</p>
      ${body ? `<p class="state-body">${body}</p>` : ''}
      ${retry ? '<button type="button" class="state-action">Try again</button>' : ''}
    </div>
  `;
}

function renderState(containerId, state) {
  const el = document.getElementById(containerId);
  if (el) el.innerHTML = stateMarkup(state);
}

function renderLoading() {
  SECTION_CONTAINERS.forEach(id => renderState(id, { variant: 'loading', title: COPY.loading.title }));
}

function renderError(kind) {
  const copy = COPY.error[kind] || COPY.error.network;
  SECTION_CONTAINERS.forEach(id => renderState(id, { variant: 'error', ...copy }));

  // The retry affordance appears in all three panels; only one is visible at a
  // time, so wire every instance.
  document.querySelectorAll('.state-action').forEach(btn => {
    btn.addEventListener('click', () => init({ fromRetry: true }));
  });

  announce(`${copy.title} ${copy.body.replace(/<[^>]+>/g, '')}`);
}

// ── Data ────────────────────────────────────────────────────
function isWellFormed(data) {
  return !!data
    && typeof data === 'object'
    && Array.isArray(data.entries)
    && !!data.clusters && typeof data.clusters === 'object'
    && !!data.signals && typeof data.signals === 'object';
}

async function loadData() {
  if (navigator.onLine === false) return { error: 'offline' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(DATA_PATH, { signal: controller.signal });
    if (!res.ok) return { error: 'network' };

    const data = await res.json();
    if (!isWellFormed(data)) return { error: 'malformed' };
    return { data };
  } catch (err) {
    if (err.name === 'AbortError') return { error: 'timeout' };
    // A JSON parse failure means the file came back but isn't readable.
    if (err instanceof SyntaxError) return { error: 'malformed' };
    console.error(err);
    return { error: navigator.onLine === false ? 'offline' : 'network' };
  } finally {
    clearTimeout(timer);
  }
}

// ── Render ──────────────────────────────────────────────────
function renderMeta(data) {
  const dateEl = document.getElementById('footer-date');
  const iso = data.meta && data.meta.lastUpdated;
  // No date in the payload: keep the value rendered in the HTML rather than
  // replacing it with a blank.
  if (dateEl && iso) {
    // ISO, matching the dateAdded format on role cards.
    dateEl.innerHTML = `<time datetime="${iso}">${iso}</time>`;
  }

  // entries.length, not meta.totalEntries: the array actually loaded is the
  // authoritative count, rather than a separately hand-maintained field that
  // could drift from it.
  const countEl = document.getElementById('hero-role-count');
  if (countEl && Array.isArray(data.entries)) {
    countEl.textContent = data.entries.length;
  }

}

// The Signals view shows a signal only once SIGNAL_THRESHOLD postings ask for
// it — one posting is an anecdote. The per-role chips read the same filter
// from here, so a signal can never appear on a role without also being
// findable in Signals. build-home.py reads SIGNAL_THRESHOLD from this file.
function signalEntryCounts(data) {
  const counts = new Map(Object.keys(data.signals).map(k => [k, 0]));
  data.entries.forEach(entry => {
    (entry.signals || []).forEach(s => {
      if (counts.has(s)) counts.set(s, counts.get(s) + 1);
      else console.warn('Unknown signal key in entry:', s);
    });
  });
  return counts;
}

function displayedSignalKeys(data) {
  return new Set(
    [...signalEntryCounts(data)]
      .filter(([, n]) => n >= SIGNAL_THRESHOLD)
      .map(([key]) => key)
  );
}

// Entries that carry a given cluster/signal key, most recent first — backs
// the "appears in N of M roles" line on the back of a card.
function entriesForKey(data, key, field) {
  return data.entries
    .filter(entry => (entry[field] || []).includes(key))
    .slice()
    .sort((a, b) => new Date(b.dateAdded) - new Date(a.dateAdded));
}

// When the key joined the taxonomy. An explicit `introduced` date on the
// cluster/signal wins: a key created from older postings (its holders
// predate it) still deserves its "New" chip. Otherwise, entriesForKey sorts
// most-recent-first, so the last element is the earliest holder.
// build-home.py's Dataset.is_new mirrors this.
function keyIntroducedDate(data, key, field) {
  const explicit = data[field] && data[field][key] && data[field][key].introduced;
  if (explicit) return new Date(explicit);
  const entries = entriesForKey(data, key, field);
  if (!entries.length) return null;
  return new Date(entries[entries.length - 1].dateAdded);
}

// New keys lead their grid while they're new, so the "New" chip is seen
// rather than parked behind "View all"; everything else keeps rank order.
// Stable, so rank order holds within each group. build-home.py's
// new_first mirrors this.
function newFirst(keys, data, field) {
  const fresh = keys.filter(k => isRecentlyIntroduced(data, k, field));
  return fresh.concat(keys.filter(k => !isRecentlyIntroduced(data, k, field)));
}

function isRecentlyIntroduced(data, key, field) {
  const introduced = keyIntroducedDate(data, key, field);
  if (!introduced) return false;
  const ageMs = Date.now() - introduced.getTime();
  return ageMs <= NEW_KEY_WINDOW_DAYS * 24 * 60 * 60 * 1000;
}

// Single source for the rounded percentage shown both on the card front
// (bare number) and the back (full "Appears in N of M roles" string).
function keyPercentage(data, key, field) {
  const entries = entriesForKey(data, key, field);
  const total = data.entries.length;
  return total ? Math.round((entries.length / total) * 100) : 0;
}

// The back of a card: title, stat line, description. Percentage is
// deliberately not repeated here — the front already shows
// the bare number, and this line's own "N of M roles" count is the same
// conclusion stated a different way; a reader can connect the two without
// the figure appearing twice.
function flipCardContentHtml(key, field, label, description, data) {
  const entries = entriesForKey(data, key, field);
  const total = data.entries.length;
  const rolesHtml = entries.length
    ? `<div class="flip-card-roles">
        <p class="flip-card-roles-label">Appears in ${entries.length} of ${total} roles</p>
      </div>`
    : '';
  // The front's "New" chip carries over, above the title.
  const newChipHtml = isRecentlyIntroduced(data, key, field)
    ? '<span class="new-chip new-chip--back">New</span>'
    : '';
  return `
    ${newChipHtml}
    <h3 class="flip-card-back-title">${label}</h3>
    ${rolesHtml}
    <p class="flip-card-back-desc">${description}</p>
  `;
}

function flipCardBackHtml(key, field, label, description, data) {
  return `
    <div class="flip-card-back-content">
      ${flipCardContentHtml(key, field, label, description, data)}
    </div>
  `;
}

function renderClusters(data) {
  const grid = document.getElementById('cluster-grid');
  const clusterKeys = Object.keys(data.clusters);

  if (clusterKeys.length === 0) {
    renderState('cluster-grid', { variant: 'empty', ...COPY.empty.clusters });
    return;
  }

  const clusterMap = {};
  clusterKeys.forEach(key => { clusterMap[key] = []; });

  data.entries.forEach(entry => {
    entry.clusters.forEach(c => {
      if (clusterMap[c]) clusterMap[c].push(entry.company);
      else console.warn('Unknown cluster key in entry:', c);
    });
  });

  // Sort by number of companies, descending
  clusterKeys.sort((a, b) => clusterMap[b].length - clusterMap[a].length);
  const orderedClusters = newFirst(clusterKeys, data, 'clusters');

  const showMore = document.getElementById('clusters-show-more');
  const showMoreBtn = showMore ? showMore.querySelector('.show-more-btn') : null;
  const keysToRender = showAllClusters ? orderedClusters : orderedClusters.slice(0, SECTION_LIMIT);

  if (showMore) {
    if (!showAllClusters && clusterKeys.length > SECTION_LIMIT) {
      showMore.style.display = 'block';
      showMoreBtn.textContent = 'View all';
    } else {
      showMore.style.display = 'none';
    }
  }

  grid.innerHTML = keysToRender.map(key => {
    const cluster = data.clusters[key];
    const pct = keyPercentage(data, key, 'clusters');
    const isNew = isRecentlyIntroduced(data, key, 'clusters');
    const newChipHtml = isNew ? `<span class="new-chip">New</span>` : '';
    const ariaSuffix = isNew ? ', newly added' : '';
    return `
      <div class="flip-card cluster-card" data-key="${key}" role="button" tabindex="0" aria-expanded="false" aria-label="Expand ${cluster.label}, ${pct}% of roles${ariaSuffix}">
        <div class="flip-card-front${isNew ? ' has-new-chip' : ''}">
          <h3>${cluster.label}</h3>
          ${newChipHtml}
          <div class="flip-card-stat">${pct}%</div>
        </div>
        <div class="flip-card-back">
          ${flipCardBackHtml(key, 'clusters', cluster.label, cluster.description, data)}
        </div>
      </div>
    `;
  }).join('');
}

function formatDate(iso) {
  return iso;
}

// Titles are stored verbatim, so they arrive with whatever separator the
// employer used. Em dash and pipe both join a role to its scope — "Annotation
// Manager — Content Platform", "Content Strategist | Agentic Commerce" — which
// is what a comma does, so those are normalised.
//
// A forward slash is left alone. It joins two titles naming one role, as in
// Zoom's "AI Information Architect / Content Strategist", and a comma there
// would read as scope rather than as an alternate title.
//
// Only spaced separators match, so hyphenated compounds like "AI-Powered" are
// untouched. jobs.json keeps the verbatim title either way — that is what ties
// an entry to its jd-source archive.
function formatTitle(title) {
  return title
    .replace(/\s+[-—–|]\s+/g, ', ')
    .replace(/\s*\(([^()]+)\)\s*$/, ', $1')
    .replace(/:\s+/, ', ');
}

function renderTitles(data) {
  const list = document.getElementById('title-list');
  const showMore = document.getElementById('titles-show-more');
  const showMoreBtn = showMore ? showMore.querySelector('.show-more-btn') : null;

  if (data.entries.length === 0) {
    if (showMore) showMore.style.display = 'none';
    renderState('title-list', { variant: 'empty', ...COPY.empty.titles });
    return;
  }

  const sorted = [...data.entries].sort((a, b) => new Date(b.dateAdded) - new Date(a.dateAdded));
  const entries = showAllTitles ? sorted : sorted.slice(0, SECTION_LIMIT);

  if (showMore) {
    if (!showAllTitles && data.entries.length > SECTION_LIMIT) {
      showMore.style.display = 'block';
      showMoreBtn.textContent = 'View all';
    } else {
      showMore.style.display = 'none';
    }
  }

  const displayed = displayedSignalKeys(data);

  list.innerHTML = entries.map(entry => {
    const fmt = (n, currency) => (CURRENCY_SYMBOLS[currency] || '') + n.toLocaleString('en-US');

    // Qualifiers are read from structured fields, never parsed out of prose.
    //
    // `covers: "total"` is shown because a total-comp figure is not comparable
    // to the base ranges around it. `covers: "base"` and `covers: null` show
    // nothing, since neither can claim more than the bare number does.
    //
    // `scope` and `extras` are never rendered on the card — location strings
    // wrap and extend the card at narrow widths. Both stay in jobs.json.
    const c = entry.compRange;
    const qualifiers = c
      ? [c.covers === 'total' ? 'total comp' : null].filter(Boolean)
      : [];
    const compHtml = c
      ? `<span class="title-comp">${fmt(c.min, c.currency)}–${fmt(c.max, c.currency)} ${c.currency}`
        + qualifiers.map(q => ` · ${q}`).join('')
        + `</span>`
      : '';
    // Chips are filtered to the signals the Signals view shows, so a reader can
    // always follow one from a role to its definition. Insurify's "Title
    // dilution" and Meta's "Hybrid role" sit below the threshold and are held
    // back here; both remain assigned in jobs.json.
    const shownSignals = (entry.signals || []).filter(s => displayed.has(s));
    const signalsHtml = shownSignals.length
      ? `<ul class="title-signals">`
        + shownSignals.map(s => `<li class="signal-chip">${data.signals[s].label}</li>`).join('')
        + `</ul>`
      : '';

    // The control opens whatever the entry has. Three entries carry signals but
    // no quote, so gating on the quote alone would leave their chips unreachable.
    const hasQuote = !!entry.quote;
    const hasDetail = hasQuote || shownSignals.length > 0;
    // `quoteTranslatedFrom`/`titleTranslatedFrom` mark the quote and/or title as
    // translations rather than verbatim source text — see CLAUDE.md's Quote and
    // Title field sections. One plain note, regardless of which field(s) are
    // actually translated, surfaces only once a reader expands the entry (not
    // as metadata sitting under the title) — so it only ever shows alongside
    // the quote it qualifies. A title-only translation on an entry with no
    // quote and no signals has no detail panel to appear in; no entry has hit
    // that yet, so it's left unhandled rather than solved for a case that
    // doesn't exist.
    const translationLang = entry.quoteTranslatedFrom || entry.titleTranslatedFrom;
    const translationHtml = (hasDetail && translationLang)
      ? `<p class="quote-translation-note">Translated from ${translationLang}</p>`
      : '';
    const detailHtml = hasDetail
      ? `<div class="title-detail"><div class="title-detail-inner">`
        + (hasQuote ? `<blockquote>${entry.quote}</blockquote>` : '')
        + translationHtml
        + signalsHtml
        + `</div></div>`
      : '';
    const expandBtn = hasDetail
      ? `<button class="title-expand" aria-expanded="false" aria-label="Show details">+</button>`
      : '';
    // Company and pay share the attribution line; the date drops to its own
    // line below, being the least useful fact in the entry. `domain` is
    // deliberately not rendered: it largely restates the company beside it. It
    // stays in jobs.json, where the taxonomy keeps the dataset queryable.
    const sep = '<span class="title-sep">·</span>';
    const attribHtml = `<div class="title-attrib">`
      + `<span class="title-company">${entry.company}</span>`
      + (compHtml ? `${sep}${compHtml}` : '')
      + `</div>`;
    const dateHtml = entry.dateAdded
      ? `<div class="title-date">${formatDate(entry.dateAdded)}</div>`
      : '';

    return `
      <div class="title-entry${hasDetail ? ' is-expandable' : ''}">
        <div class="title-header">
          <div class="title-name">${formatTitle(entry.title)}</div>
          ${expandBtn}
        </div>
        ${attribHtml}
        ${dateHtml}
        ${detailHtml}
      </div>
    `;
  }).join('');

  // Expand/collapse: the whole summary row is the hit target, not just the
  // icon, so a reader can click anywhere on a line item to open it. Clicks
  // inside the detail region itself are excluded so selecting the quote text
  // doesn't collapse the row out from under it.
  list.querySelectorAll('.title-entry.is-expandable').forEach(entry => {
    const btn = entry.querySelector('.title-expand');
    entry.addEventListener('click', (e) => {
      if (e.target.closest('.title-detail')) return;
      const isOpen = entry.classList.toggle('is-expanded');
      btn.setAttribute('aria-expanded', String(isOpen));
      btn.textContent = isOpen ? '−' : '+';
      btn.blur();
    });
  });
}

function renderSignals(data) {
  const list = document.getElementById('signal-list');

  // Most-attested first, with new keys pulled to the front (see newFirst).
  const relevantSignals = newFirst([...signalEntryCounts(data)]
    .filter(([, n]) => n >= SIGNAL_THRESHOLD)
    .sort((a, b) => b[1] - a[1])
    .map(([key]) => key), data, 'signals');

  if (relevantSignals.length === 0) {
    renderState('signal-list', { variant: 'empty', ...COPY.empty.signals });
    return;
  }


  const showMore = document.getElementById('signals-show-more');
  const showMoreBtn = showMore ? showMore.querySelector('.show-more-btn') : null;
  const keysToRender = showAllSignals ? relevantSignals : relevantSignals.slice(0, SECTION_LIMIT);

  if (showMore) {
    if (!showAllSignals && relevantSignals.length > SECTION_LIMIT) {
      showMore.style.display = 'block';
      showMoreBtn.textContent = 'View all';
    } else {
      showMore.style.display = 'none';
    }
  }

  list.innerHTML = keysToRender.map(key => {
    const signal = data.signals[key];
    const pct = keyPercentage(data, key, 'signals');
    const isNew = isRecentlyIntroduced(data, key, 'signals');
    const newChipHtml = isNew ? `<span class="new-chip">New</span>` : '';
    const ariaSuffix = isNew ? ', newly added' : '';
    return `
      <div class="flip-card signal-card" data-key="${key}" role="button" tabindex="0" aria-expanded="false" aria-label="Expand ${signal.label}, ${pct}% of roles${ariaSuffix}">
        <div class="flip-card-front${isNew ? ' has-new-chip' : ''}">
          <div class="signal-label">${signal.label}</div>
          ${newChipHtml}
          <div class="flip-card-stat">${pct}%</div>
        </div>
        <div class="flip-card-back">
          ${flipCardBackHtml(key, 'signals', signal.label, signal.description, data)}
        </div>
      </div>
    `;
  }).join('');
}

// ── Explore the data: Signals / Clusters ────────────────────
// The home page is one scroll of three sections — #explore, #findings,
// #titles — and the site menu links straight to them as plain anchors.
// The only thing that swaps is the view inside #explore, and its one-line
// description with it.
const exploreTabs = Array.from(document.querySelectorAll('.explore-toggle-btn'));
const exploreToggle = document.querySelector('.explore-toggle');
const exploreDesc = document.getElementById('explore-desc');

function activateView(key) {
  document.querySelectorAll('.explore-panel').forEach(p => p.classList.toggle('active', p.id === key));
  exploreTabs.forEach(tab => {
    const active = tab.dataset.section === key;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
    // Standard tablist focus: Tab reaches the selected option only, and the
    // arrow keys move between the two.
    tab.tabIndex = active ? 0 : -1;
    if (active) exploreDesc.textContent = tab.dataset.desc;
  });
}

exploreTabs.forEach(tab => {
  tab.addEventListener('click', () => {
    activateView(tab.dataset.section);
    // Blur only on click: the arrow-key handler below moves focus with
    // .focus() and needs it to stay put for further presses to land.
    tab.blur();
  });
});

exploreToggle.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
  e.preventDefault();
  const idx = exploreTabs.indexOf(document.activeElement);
  const next = e.key === 'ArrowRight'
    ? (idx + 1) % exploreTabs.length
    : (idx - 1 + exploreTabs.length) % exploreTabs.length;
  exploreTabs[next].focus();
  activateView(exploreTabs[next].dataset.section);
});

// #signals and #clusters are older deep links that predate the single
// scroll. They pick the view and land on the section heading — the bare
// anchor would land on the panel and hide the toggle above it.
function openViewFromHash() {
  const key = window.location.hash.slice(1);
  if (key !== 'signals' && key !== 'clusters') return;
  activateView(key);
  document.getElementById('explore').scrollIntoView({ block: 'start' });
}

window.addEventListener('hashchange', openViewFromHash);

// Arriving from another page (/#titles from a findings post), the browser
// jumps to the anchor before the data loads — then the cards render above
// it and push it down the page. Re-land once everything is in place.
function scrollToHashTarget() {
  const key = window.location.hash.slice(1);
  if (key === 'signals' || key === 'clusters') {
    openViewFromHash();
    return;
  }
  if (key === 'explore' || key === 'findings' || key === 'titles') {
    document.getElementById(key).scrollIntoView({ block: 'start' });
  }
}

// ── Findings "Read more" ────────────────────────────────────
// build-findings.py renders every post but hides those past the cap, and
// only renders this button when there are any — so the full list is in the
// HTML for crawlers either way.
const findingsShowMore = document.getElementById('findings-show-more');
if (findingsShowMore) {
  findingsShowMore.querySelector('.show-more-btn').addEventListener('click', () => {
    document.querySelectorAll('#finding-list .finding[hidden]').forEach(el => { el.hidden = false; });
    findingsShowMore.hidden = true;
  });
}

// ── Flip cards ──────────────────────────────────────────────
// Clicking a cluster/signal card flips it in place to show its back; a
// second click, or Escape, flips it back. One card is open at a time. The
// rotation is CSS (.is-flipped in styles.css); this only toggles the class
// and keeps the accessible name in step. The card is role="button", so its
// children are not exposed to a screen reader. The open label carries the
// back's text instead.
function flippedLabel(card) {
  const text = sel => (card.querySelector(sel) || { textContent: '' }).textContent.trim();
  return [text('.flip-card-back-title'), text('.flip-card-roles-label'), text('.flip-card-back-desc')]
    .filter(Boolean)
    .join('. ') + '. Collapse';
}

function setFlipped(card, flipped) {
  if (!card.dataset.closedLabel) card.dataset.closedLabel = card.getAttribute('aria-label');
  card.classList.toggle('is-flipped', flipped);
  card.setAttribute('aria-expanded', String(flipped));
  card.setAttribute('aria-label', flipped ? flippedLabel(card) : card.dataset.closedLabel);
}

function toggleFlipCard(card) {
  const flipping = !card.classList.contains('is-flipped');
  if (flipping) {
    document.querySelectorAll('.flip-card.is-flipped').forEach(other => {
      if (other !== card) setFlipped(other, false);
    });
  }
  setFlipped(card, flipping);
}

function bindFlipCards(container) {
  container.addEventListener('click', (e) => {
    const card = e.target.closest('.flip-card');
    if (card) toggleFlipCard(card);
  });
  container.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.flip-card');
    if (!card) return;
    e.preventDefault();
    toggleFlipCard(card);
  });
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const open = document.querySelector('.flip-card.is-flipped');
  if (!open) return;
  setFlipped(open, false);
  open.focus();
});

bindFlipCards(document.getElementById('cluster-grid'));
bindFlipCards(document.getElementById('signal-list'));

// Show more
const showMoreEl = document.getElementById('titles-show-more');
if (showMoreEl) {
  showMoreEl.querySelector('.show-more-btn').addEventListener('click', () => {
    showAllTitles = true;
    if (globalData) renderTitles(globalData);
  });
}

const clustersShowMoreEl = document.getElementById('clusters-show-more');
if (clustersShowMoreEl) {
  clustersShowMoreEl.querySelector('.show-more-btn').addEventListener('click', () => {
    showAllClusters = true;
    if (globalData) renderClusters(globalData);
  });
}

const signalsShowMoreEl = document.getElementById('signals-show-more');
if (signalsShowMoreEl) {
  signalsShowMoreEl.querySelector('.show-more-btn').addEventListener('click', () => {
    showAllSignals = true;
    if (globalData) renderSignals(globalData);
  });
}

// ── Init ────────────────────────────────────────────────────
async function init({ fromRetry = false } = {}) {
  // On first load the sections are already in the page, written by
  // build-home.py, so a loading state would only flash over them. A retry
  // follows an error state, where it's the honest thing to show.
  if (fromRetry) renderLoading();

  const result = await loadData();

  if (result.error) {
    renderError(result.error);
    return;
  }

  globalData = result.data;
  renderMeta(globalData);
  renderClusters(globalData);
  renderTitles(globalData);
  renderSignals(globalData);

  scrollToHashTarget();

  announce(`Dataset loaded. ${globalData.entries.length} roles.`);

  // Retry destroys the button that had focus. Move focus to the panel the
  // reader was already looking at rather than dropping them back at the top.
  if (fromRetry) {
    const panel = document.querySelector('.explore-panel.active');
    if (panel) panel.focus();
  }
}

init();

// end scripts
