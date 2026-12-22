// Copyright (c) 2026 Lennartx7. Alle Rechte vorbehalten. Siehe LICENSE.
import {
  berlinDay, createTournament, currentRound, daySpan, favoriteRelevance, foldText, isConfirmed,
  matchSearchText, mayPlayOn, playerPath, possiblePlayers, scoreFor, session, sideLabel,
} from './tournament.js';
import { buildCalendar } from './ics.js';
import { swipeToClose } from './sheet.js';

const KEYS = {
  favorites: 'darts-wm-2027-favorites-v1',
  state: 'darts-wm-2027-state-v2',
  results: 'darts-wm-2027-results-v1',
};
const VIEWS = ['heute', 'spielplan', 'turnier', 'meine'];
const RESULTS_INTERVAL = 2 * 60e3;
// The refresh chain checks Darts1 (Wikipedia as fallback) every five minutes and rewrites the feed at least hourly.
const STALE_AFTER = 90 * 60e3;
// How long the first visit waits for the results before it shows the bare schedule.
const FIRST_RESULTS_WAIT = 2500;

const store = {
  read(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value ?? fallback;
    } catch {
      return fallback;
    }
  },
  write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
};

let schedule = null;
let tournament = null;
let results = null;
let feedInfo = { state: 'loading', fetchedAt: null };
let favorites = [];
let marks = {};
let installPrompt = null;
const ui = { view: 'heute', filter: 'all', query: '', round: 'all', bracketRound: null, editor: false, editorQuery: '' };

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

// Rewrites a list only when its markup changed, so an unchanged refresh never replaces what a finger is on.
const painted = new WeakMap();
function paint(selector, html) {
  const el = $(selector);
  if (painted.get(el) === html) return;
  painted.set(el, html);
  el.innerHTML = html;
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

const dayName = date => new Date(`${date}T12:00:00+01:00`).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Berlin' });
const shortDay = date => new Date(`${date}T12:00:00+01:00`).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'Europe/Berlin' });
const numericDay = date => new Date(`${date}T12:00:00+01:00`).toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Berlin' });
const longDate = date => daySpan([date]);
const clock = date => date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });

const ICONS = {
  star: '<svg class="icon icon-star" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/></svg>',
  check: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  refresh: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"/></svg>',
};

/* ---------- state ---------- */

function loadPersonal() {
  const saved = store.read(KEYS.favorites, null);
  favorites = Array.isArray(saved) ? saved.filter(name => tournament.players.includes(name)) : [...schedule.defaultFavorites];
  const state = store.read(KEYS.state, {});
  marks = state && typeof state === 'object' && !Array.isArray(state) ? state : {};
}

function saveFavorites(next) {
  if (!store.write(KEYS.favorites, next)) {
    toast('Die Favoriten konnten auf diesem Gerät nicht gespeichert werden.');
    return false;
  }
  favorites = next;
  return true;
}

const isSeen = match => marks[match.id]?.status === 'seen';

function toggleSeen(id) {
  const entry = { ...(marks[id] || {}) };
  entry.status = entry.status === 'seen' ? 'open' : 'seen';
  marks = { ...marks, [id]: entry };
  if (!store.write(KEYS.state, marks)) toast('Die Markierung konnte nicht gespeichert werden.');
}

/* ---------- match markup ---------- */

function playerButton(name) {
  const fav = favorites.includes(name);
  return `<button type="button" class="player-link" data-player="${esc(name)}">${esc(name)}</button>${fav ? `<span class="fav-mark" title="Favorit">${ICONS.star}<span class="vh">Favorit</span></span>` : ''}`;
}

function sideMarkup(match, side) {
  const name = side === 0 ? match.a : match.b;
  const sets = side === 0 ? match.sa : match.sb;
  const showSets = match.status !== 'open';
  let state = '';
  if (match.status === 'finished') state = match.winner === name ? ' is-winner' : ' is-loser';
  const label = name
    ? `${playerButton(name)}${state === ' is-winner' ? '<span class="vh">, Sieger</span>' : ''}`
    : `<span class="side-open">${esc(sideLabel(match, side))}</span>`;
  return `<div class="side${state}"><span class="side-name">${label}</span>${showSets ? `<span class="side-sets"><span class="vh">${esc(sets)} ${sets === 1 ? 'Satz' : 'Sätze'}</span><span aria-hidden="true">${esc(sets)}</span></span>` : '<span class="side-sets is-empty"></span>'}</div>`;
}

function statusBadge(match) {
  if (match.status === 'live') return '<span class="badge badge-live">Live</span>';
  return '';
}

const canMarkSeen = match => match.status !== 'open' || match.start <= new Date();

// "29.12." or "27. bis 29.12." while the day is open.
const shortSpan = match => match.date ? numericDay(match.date)
  : `${Number(match.days[0].slice(8))}. bis ${numericDay(match.days[match.days.length - 1])}`;

function matchRow(match, { context = 'round' } = {}) {
  const relevance = favoriteRelevance(match, favorites);
  const seen = isSeen(match);
  const classes = ['match', `is-${match.status}`];
  if (relevance) classes.push(`fav-${relevance}`);
  if (match.highlight) classes.push('is-highlight');
  const sub = context === 'date' ? shortSpan(match).replace('bis ', 'bis\n') : context === 'round' ? match.roundName : '';
  const note = match.highlight && match.note ? `<p class="match-note"><span class="note-tag">Highlight</span> ${esc(match.note)}</p>` : '';
  const possible = relevance === 'possible' ? '<p class="match-hint">Ein Favorit kann hier noch hinkommen.</p>' : '';
  return `<article class="${classes.join(' ')}" data-id="${esc(match.id)}">
    <div class="match-when">${match.timeOpen ? '<b><span class="vh">Uhrzeit </span>offen</b>' : `<time datetime="${esc(`${match.date}T${match.time}+01:00`)}">${esc(match.time)}</time>`}<span>${esc(sub)}</span></div>
    <div class="match-board">${sideMarkup(match, 0)}${sideMarkup(match, 1)}</div>
    <div class="match-tail">${statusBadge(match)}${canMarkSeen(match) ? `<button type="button" class="seen-toggle" data-seen="${esc(match.id)}" aria-pressed="${seen}" aria-label="${seen ? 'Als gesehen markiert' : 'Als gesehen markieren'}" title="Gesehen">${ICONS.check}</button>` : ''}</div>
    ${note}${possible}
  </article>`;
}

function groupBySession(list) {
  const groups = [];
  for (const match of list) {
    const name = match.timeOpen ? 'Uhrzeit offen' : session(match);
    const key = `${match.days} ${name}`;
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, date: match.date, days: match.days, name, matches: [] };
      groups.push(group);
    }
    group.matches.push(match);
  }
  return groups;
}

const dayTitle = days => days.length === 1 ? dayName(days[0]) : daySpan(days);

function sessionBlock(group, { withDate }) {
  const rounds = [...new Set(group.matches.map(m => m.roundName))].join(' und ');
  const bestOf = [...new Set(group.matches.map(m => m.bestOf))].map(n => `Best of ${n} Sets`).join(', ');
  return `<section class="session" aria-label="${esc(`${dayTitle(group.days)}, ${group.name}`)}">
    <header class="session-head">${withDate ? `<h3>${esc(dayTitle(group.days))}</h3>` : ''}<p><strong>${esc(group.name)}</strong> <span>${esc(rounds)}, ${esc(bestOf)}</span></p></header>
    ${group.matches.map(m => matchRow(m, { context: group.matches.some(x => x.round !== m.round) ? 'round' : 'none' })).join('')}
  </section>`;
}

/* ---------- views ---------- */

function relativeStart(match, now) {
  const minutes = Math.round((match.start - now) / 60e3);
  if (match.status === 'live') return 'Läuft gerade';
  if (match.timeOpen) return `${daySpan(match.days)}, Uhrzeit offen`;
  if (minutes <= 0) return 'Sollte jetzt beginnen';
  if (minutes < 60) return `In ${minutes} Min.`;
  if (berlinDay(match.start) === berlinDay(now)) return `In ${Math.floor(minutes / 60)} Std.${minutes % 60 ? ` ${minutes % 60} Min.` : ''}`;
  const tomorrow = berlinDay(new Date(now.getTime() + 864e5));
  return match.date === tomorrow ? 'Morgen' : dayName(match.date);
}

function renderToday(now = new Date()) {
  const today = berlinDay(now);
  const { days } = tournament;
  const dayIndex = days.indexOf(today);
  const nextDay = days.find(day => day >= today);
  const shownDay = dayIndex >= 0 ? today : nextDay;
  const final = tournament.grid[tournament.grid.length - 1][0];

  let heading;
  let lead;
  if (dayIndex >= 0) {
    heading = dayName(today);
    lead = `Spieltag ${dayIndex + 1} von ${days.length}`;
  } else if (nextDay) {
    heading = 'Heute ist spielfrei';
    lead = `Weiter geht es am ${dayName(nextDay)}.`;
  } else {
    heading = 'Die WM ist vorbei';
    lead = final.winner ? `${final.winner} ist Weltmeister.` : 'Das Finale ist gespielt.';
  }

  const upcoming = tournament.matches
    .filter(m => m.status !== 'finished' && favoriteRelevance(m, favorites) && m.start.getTime() + 4 * 3600e3 > now.getTime())
    .slice(0, 3);
  const next = upcoming[0];
  const spotlight = next
    ? `<section class="spotlight" aria-labelledby="spotlight-title">
        <h3 id="spotlight-title">Dein nächstes Spiel</h3>
        <p class="spotlight-when">${esc(relativeStart(next, now))}</p>
        ${matchRow(next, { context: next.timeOpen || next.date === today ? 'round' : 'date' })}
        ${upcoming.length > 1 ? `<h4 class="spotlight-sub">Danach</h4><ul class="spotlight-more">${upcoming.slice(1).map(m => `<li>${m.timeOpen ? `<b>${esc(shortSpan(m))}</b>` : `<time datetime="${esc(`${m.date}T${m.time}+01:00`)}">${esc(`${shortDay(m.date)} ${m.time}`)}</time>`}<span>${esc(sideLabel(m, 0))} gegen ${esc(sideLabel(m, 1))}</span></li>`).join('')}</ul>` : ''}
      </section>`
    : `<section class="spotlight is-empty"><h3>Dein nächstes Spiel</h3><p>${favorites.length ? 'Für deine Favoriten steht gerade kein Spiel an.' : 'Wähle unter „Meine“ deine Lieblingsspieler, dann siehst du hier ihr nächstes Spiel.'}</p></section>`;

  const list = shownDay ? tournament.matches.filter(m => mayPlayOn(m, shownDay)) : [final];
  $('#todayTitle').textContent = heading;
  $('#todayLead').textContent = lead;
  paint('#todaySpotlight', spotlight);
  paint('#todayList', groupBySession(list).map(g => sessionBlock(g, { withDate: dayIndex < 0 || !g.date })).join(''));
}

function planMatches() {
  const query = foldText(ui.query.trim());
  return tournament.matches.filter(m => {
    if (ui.round !== 'all' && String(m.round) !== ui.round) return false;
    if (query && !matchSearchText(m).includes(query)) return false;
    if (ui.filter === 'favorites') return Boolean(favoriteRelevance(m, favorites));
    if (ui.filter === 'highlights') return Boolean(m.highlight);
    if (ui.filter === 'open') return m.status !== 'finished';
    return true;
  });
}

function renderPlan() {
  const list = planMatches();
  const groups = groupBySession(list);
  const byDay = new Map();
  for (const group of groups) {
    const id = `day-${group.days.join('-')}`;
    if (byDay.has(id)) byDay.get(id).groups.push(group);
    else byDay.set(id, { id, days: group.days, groups: [group] });
  }
  $('#planCount').textContent = list.length === 1 ? '1 Spiel' : `${list.length} Spiele`;
  paint('#planList', byDay.size
    ? [...byDay.values()].map(day => `<section class="day" aria-labelledby="${day.id}"><h3 class="day-title" id="${day.id}">${esc(dayTitle(day.days))}</h3>${day.groups.map(g => sessionBlock(g, { withDate: false })).join('')}</section>`).join('')
    : `<div class="empty"><p>Keine Spiele passen zu deiner Auswahl.</p><button type="button" class="button" data-reset-filters>Filter zurücksetzen</button></div>`);
}

function meeting(next) {
  if (!next.timeOpen) return `Die Sieger treffen am ${shortDay(next.date)} um ${next.time} Uhr ${IN_ROUND[next.round]} aufeinander.`;
  const when = next.date ? `am ${longDate(next.date)}` : `zwischen dem ${daySpan(next.days).replace(' bis ', ' und ')}`;
  return `Die Sieger treffen ${when} ${IN_ROUND[next.round]} aufeinander. Die Uhrzeit ist noch offen.`;
}

function renderBracket() {
  const roundNumber = ui.bracketRound ?? currentRound(tournament);
  ui.bracketRound = roundNumber;
  $$('#roundSwitch button').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.round) === roundNumber)));
  const round = tournament.rounds[roundNumber - 1];
  const list = tournament.grid[roundNumber - 1];
  const dates = round.days;
  $('#bracketTitle').textContent = round.name;
  $('#bracketLead').textContent = `${list.length === 1 ? 'Ein Spiel' : `${list.length} Spiele`}, Best of ${round.bestOf} Sets, ${round.wins} gewonnene Sätze zum Sieg. ${dates.length > 1 ? `Gespielt vom ${longDate(dates[0])} bis ${longDate(dates[dates.length - 1])}.` : `Gespielt am ${dayName(dates[0])}.`}`;

  const pairs = [];
  for (let i = 0; i < list.length; i += 2) pairs.push(list.slice(i, i + 2));
  paint('#bracketList', pairs.map(pair => {
    const next = pair[0].next;
    const meets = next ? `<p class="pair-next">${esc(meeting(next))}</p>` : '';
    const champion = !next && pair[0].winner ? `<p class="pair-next is-champion">${esc(pair[0].winner)} ist Weltmeister.</p>` : '';
    return `<div class="pair">${pair.map(m => matchRow(m, { context: 'date' })).join('')}${meets}${champion}</div>`;
  }).join(''));
}

function renderMine() {
  $('#favoriteCount').textContent = favorites.length === 1 ? '1 Spieler ausgewählt' : `${favorites.length} Spieler ausgewählt`;
  $('#favoriteChips').innerHTML = favorites.length
    ? [...favorites].sort((x, y) => x.localeCompare(y, 'de')).map(name => `<li><button type="button" class="chip" data-player="${esc(name)}">${esc(name)}</button></li>`).join('')
    : '<li class="chips-empty">Noch keine Favoriten. Wähle unten Spieler aus.</li>';
  // Chips hidden while editing, so live saves never shift the buttons under the pointer.
  $('#favoriteChips').hidden = ui.editor;
  const toggle = $('#editFavorites');
  toggle.setAttribute('aria-expanded', String(ui.editor));
  toggle.textContent = ui.editor ? 'Auswahl schließen' : 'Spieler auswählen';
  $('#favoriteEditor').hidden = !ui.editor;
  if (ui.editor) renderFavoriteOptions();
  $('#installButton').hidden = !installPrompt;
}

function renderFavoriteOptions() {
  const query = foldText(ui.editorQuery.trim());
  const names = [...tournament.players].sort((x, y) => x.localeCompare(y, 'de')).filter(name => !query || foldText(name).includes(query));
  $('#favoriteOptions').innerHTML = names.length
    ? names.map(name => `<label class="option"><input type="checkbox" value="${esc(name)}" ${favorites.includes(name) ? 'checked' : ''}><span>${esc(name)}</span></label>`).join('')
    : '<p class="empty-inline">Kein Spieler mit diesem Namen.</p>';
}

function renderDataStatus() {
  const el = $('#dataStatus');
  if (!el) return;
  const checked = results?.checkedAt ? new Date(results.checkedAt) : null;
  const checkedText = checked && !Number.isNaN(checked.getTime())
    ? `${berlinDay(checked) === berlinDay(new Date()) ? 'heute' : shortDay(berlinDay(checked))} um ${clock(checked)} Uhr`
    : null;
  const when = checkedText || 'zu unbekannter Zeit';
  const wiki = /wikipedia\.org/.test(results?.source || '');
  const source = wiki ? 'Wikipedia, da Darts1 gerade nicht lesbar ist,' : 'Darts1,';
  let text;
  if (feedInfo.state === 'loading' && results) text = `Stand: ${when}. Neue Ergebnisse werden geladen.`;
  else if (feedInfo.state === 'loading') text = 'Ergebnisse werden geladen.';
  else if (feedInfo.state === 'error' && !results) text = 'Die Ergebnisse sind gerade nicht erreichbar. Der Spielplan funktioniert trotzdem.';
  else if (feedInfo.state === 'error') text = `Neuer Abruf gerade nicht möglich. Angezeigt wird der Stand von ${source} geprüft ${when}.`;
  else if (feedInfo.state === 'cache') text = `Offline. Angezeigt wird der gespeicherte Stand von ${source} zuletzt geprüft ${when}.`;
  else if (!checkedText || Date.now() - checked > STALE_AFTER) text = `Ergebnisse von ${source} zuletzt geprüft ${when}. Der automatische Abruf hängt gerade, neue Ergebnisse können fehlen.`;
  else text = `Ergebnisse von ${source} zuletzt geprüft ${when}.`;
  // Same text again would make some screen readers repeat the live region.
  if (el.textContent !== text) el.textContent = text;
}

const FOCUSABLE_IN_LIST = '[data-seen], [data-player], [data-reset-filters]';

// Lists are rebuilt with innerHTML; put keyboard focus back on the same control in the new markup.
// The same match can sit in the spotlight and in the list, so the n-th control with the same data wins.
function keepFocus(update) {
  const active = document.activeElement;
  const scope = $(`#view-${ui.view}`);
  if (!scope.contains(active) || !active.matches(FOCUSABLE_IN_LIST)) return update();
  const { seen, player } = active.dataset;
  const selector = seen ? `[data-seen="${CSS.escape(seen)}"]` : player ? `[data-player="${CSS.escape(player)}"]` : '[data-reset-filters]';
  const index = [...scope.querySelectorAll(selector)].indexOf(active);
  update();
  if (!active.isConnected) scope.querySelectorAll(selector)[index]?.focus({ preventScroll: true });
}

function render() {
  if (!tournament) return;
  keepFocus(() => {
    if (ui.view === 'heute') renderToday();
    if (ui.view === 'spielplan') renderPlan();
    if (ui.view === 'turnier') renderBracket();
    if (ui.view === 'meine') renderMine();
  });
  renderDataStatus();
  const open = $('#player');
  if (open.open && open.dataset.name) renderPlayer(open.dataset.name);
}

const scrollPositions = {};

function setView(view, { focus = false } = {}) {
  scrollPositions[ui.view] = window.scrollY;
  ui.view = VIEWS.includes(view) ? view : 'heute';
  VIEWS.forEach(name => { $(`#view-${name}`).hidden = name !== ui.view; });
  $$('[data-nav]').forEach(link => {
    if (link.dataset.nav === ui.view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  render();
  if (focus) $(`#view-${ui.view} h2`).focus({ preventScroll: true });
  window.scrollTo({ top: scrollPositions[ui.view] ?? 0 });
}

/* ---------- player sheet ---------- */

const IN_ROUND = { 1: 'in der 1. Runde', 2: 'in der 2. Runde', 3: 'in der 3. Runde', 4: 'im Achtelfinale', 5: 'im Viertelfinale', 6: 'im Halbfinale', 7: 'im Finale' };

function pathEntry(match, name) {
  const score = scoreFor(match, name);
  let when = match.timeOpen ? daySpan(match.days) : `${shortDay(match.date)}, ${match.time} Uhr`;
  if (match.timeOpen && match.status === 'open') when += ', Uhrzeit offen';
  let text;
  if (match.status === 'finished' && score) {
    text = `${match.winner === name ? 'Gewonnen' : 'Verloren'} ${score.own}:${score.other} gegen ${score.opponent}`;
  } else if (match.status === 'live' && score) {
    text = `Läuft, Zwischenstand ${score.own}:${score.other} gegen ${score.opponent}`;
  } else {
    const ownSide = possiblePlayers(match, 0).includes(name) ? 0 : 1;
    const other = sideLabel(match, 1 - ownSide);
    const confirmed = (ownSide === 0 ? match.a : match.b) === name;
    text = `${confirmed ? 'Gegen' : 'Bei einem Sieg gegen'} ${other}`;
  }
  return `<li><span class="path-round">${esc(match.roundName)}</span><span class="path-when">${esc(when)}</span><span class="path-text">${esc(text)}</span></li>`;
}

function renderPlayer(name) {
  const path = playerPath(tournament, name);
  const favorite = favorites.includes(name);
  const status = {
    in: 'Noch im Turnier',
    out: `Ausgeschieden ${IN_ROUND[path.lostIn?.round] || ''}`,
    champion: 'Weltmeister 2027',
    unknown: '',
  }[path.state];
  $('#playerName').textContent = name;
  $('#playerStatus').textContent = status;
  const button = $('#playerFavorite');
  button.setAttribute('aria-pressed', String(favorite));
  button.textContent = favorite ? 'Aus Favoriten entfernen' : 'Als Favorit merken';
  $('#playerPath').innerHTML = path.matches.map(m => pathEntry(m, name)).join('');
}

let returnFocus = null;

// Lists re-render while the sheet is open, so the opener may be gone: fall back to the same player in the current view.
function restoreFocus(name) {
  const target = returnFocus?.isConnected ? returnFocus : $(`#view-${ui.view} [data-player="${CSS.escape(name)}"]`);
  target?.focus();
  returnFocus = null;
}

function openPlayer(name) {
  if (!tournament.players.includes(name)) return;
  const dialog = $('#player');
  if (!dialog.open) returnFocus = document.activeElement;
  dialog.dataset.name = name;
  renderPlayer(name);
  if (!dialog.open) dialog.showModal();
  $('#playerClose').focus();
}

/* ---------- toast ---------- */

let toastTimer = null;
function toast(message, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button" class="toast-action">${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button').addEventListener('click', () => { action.run(); hideToast(); }, { once: true });
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 6000 : 2600);
}
function hideToast() {
  $('#toast').classList.remove('is-visible');
}

/* ---------- data ---------- */

let resultsRequest = 0;

async function loadResults({ manual = false } = {}) {
  const request = ++resultsRequest;
  const button = $('#refreshResults');
  if (manual) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
  }
  try {
    const response = await fetch('data/results.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (data?.status !== 'ok' || !Array.isArray(data.rounds)) throw new Error('Unerwartetes Format');
    // An older request that answers late must not overwrite a newer feed.
    if (request !== resultsRequest) return;
    results = data;
    store.write(KEYS.results, data);
    feedInfo = { state: response.headers.get('X-Darts-Data-Source') === 'cache' ? 'cache' : 'network', fetchedAt: new Date() };
    tournament = createTournament(schedule, results);
  } catch {
    if (request !== resultsRequest) return;
    feedInfo = { state: 'error', fetchedAt: feedInfo.fetchedAt };
  } finally {
    if (manual) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }
  render();
  if (manual) toast(feedInfo.state === 'error' ? 'Ergebnisse gerade nicht erreichbar.' : 'Ergebnisse sind aktuell.');
}

// The feed of the last visit, shown until the network answers.
function lastResults() {
  const data = store.read(KEYS.results, null);
  return data?.status === 'ok' && Array.isArray(data.rounds) ? data : null;
}

async function loadSchedule() {
  const response = await fetch('data/schedule.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function exportCalendar() {
  const now = new Date();
  const entries = tournament.matches
    .filter(m => m.status === 'open' && !m.timeOpen && m.start > now && (favoriteRelevance(m, favorites) || m.highlight))
    .map(m => {
      const relevance = favoriteRelevance(m, favorites);
      const title = isConfirmed(m) ? `Darts-WM: ${m.a} gegen ${m.b}` : `Darts-WM ${m.roundName}: ${sideLabel(m, 0)} gegen ${sideLabel(m, 1)}`;
      const description = [
        `${m.roundName}, Best of ${m.bestOf} Sets.`,
        relevance === 'possible' ? 'Dein Favorit muss sich dafür noch qualifizieren.' : '',
        'Die Anwurfzeit kann sich verschieben, wenn ein Spiel davor länger dauert.',
      ].filter(Boolean).join(' ');
      return { match: m, title, description };
    });
  if (!entries.length) {
    toast('Für deine Auswahl steht gerade kein Spiel mit fester Uhrzeit an.');
    return;
  }
  const blob = new Blob([buildCalendar(entries)], { type: 'text/calendar;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'darts-wm-2026-27.ics';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
  toast(entries.length === 1 ? '1 Termin exportiert' : `${entries.length} Termine exportiert`);
}

/* ---------- events ---------- */

function bindEvents() {
  window.addEventListener('hashchange', () => setView(location.hash.slice(1), { focus: true }));

  // iOS only applies :active styles once the page listens for touches.
  document.addEventListener('touchstart', () => {}, { passive: true });

  document.addEventListener('click', event => {
    if (event.target.closest(`a[href="#${ui.view}"]`)) window.scrollTo({ top: 0 });
    const player = event.target.closest('[data-player]');
    if (player) {
      openPlayer(player.dataset.player);
      return;
    }
    const seen = event.target.closest('[data-seen]');
    if (seen) {
      toggleSeen(seen.dataset.seen);
      render();
      return;
    }
    if (event.target.closest('[data-reset-filters]')) {
      ui.filter = 'all';
      ui.query = '';
      ui.round = 'all';
      $('#search').value = '';
      $('#roundFilter').value = 'all';
      syncFilterChips();
      renderPlan();
    }
  });

  $('#search').addEventListener('input', event => { ui.query = event.target.value; renderPlan(); });
  $('#roundFilter').addEventListener('change', event => { ui.round = event.target.value; renderPlan(); });
  $$('#filters button').forEach(button => button.addEventListener('click', () => {
    ui.filter = button.dataset.filter;
    syncFilterChips();
    renderPlan();
  }));
  $$('#roundSwitch button').forEach(button => button.addEventListener('click', () => {
    ui.bracketRound = Number(button.dataset.round);
    renderBracket();
  }));

  $('#refreshResults').addEventListener('click', () => loadResults({ manual: true }));
  $('#editFavorites').addEventListener('click', () => {
    ui.editor = !ui.editor;
    ui.editorQuery = '';
    $('#favoriteSearch').value = '';
    renderMine();
    if (ui.editor) $('#favoriteSearch').focus();
  });
  $('#favoriteSearch').addEventListener('input', event => { ui.editorQuery = event.target.value; renderFavoriteOptions(); });
  $('#favoriteOptions').addEventListener('change', event => {
    const name = event.target.value;
    const next = event.target.checked ? [...new Set([...favorites, name])] : favorites.filter(n => n !== name);
    if (!saveFavorites(next)) event.target.checked = !event.target.checked;
    $('#favoriteCount').textContent = favorites.length === 1 ? '1 Spieler ausgewählt' : `${favorites.length} Spieler ausgewählt`;
  });
  $('#resetFavorites').addEventListener('click', () => {
    const previous = [...favorites];
    if (!saveFavorites([...schedule.defaultFavorites])) return;
    render();
    toast('Startauswahl geladen', { label: 'Rückgängig', run: () => { saveFavorites(previous); render(); } });
  });
  $('#calendar').addEventListener('click', exportCalendar);

  const dialog = $('#player');
  $('#playerClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  swipeToClose(dialog);
  $('#playerFavorite').addEventListener('click', () => {
    const name = dialog.dataset.name;
    const wasFavorite = favorites.includes(name);
    if (!saveFavorites(wasFavorite ? favorites.filter(n => n !== name) : [...favorites, name])) return;
    render();
    toast(wasFavorite ? `${name} ist kein Favorit mehr` : `${name} ist jetzt Favorit`);
  });
  dialog.addEventListener('close', () => {
    const name = dialog.dataset.name;
    delete dialog.dataset.name;
    restoreFocus(name);
  });

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    if (ui.view === 'meine') renderMine();
  });
  $('#installButton').addEventListener('click', async () => {
    if (!installPrompt) return;
    const prompt = installPrompt;
    installPrompt = null;
    await prompt.prompt();
    renderMine();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!feedInfo.fetchedAt || Date.now() - feedInfo.fetchedAt > 60e3) loadResults();
  });
  setInterval(() => { if (document.visibilityState === 'visible') loadResults(); }, RESULTS_INTERVAL);
  setInterval(() => { if (document.visibilityState === 'visible' && ui.view === 'heute') keepFocus(renderToday); }, 60e3);
}

function syncFilterChips() {
  $$('#filters button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.filter === ui.filter)));
}

function fillRoundControls() {
  $('#roundFilter').insertAdjacentHTML('beforeend', schedule.rounds.map(r => `<option value="${r.round}">${esc(r.name)}</option>`).join(''));
  const short = { 1: 'R1', 2: 'R2', 3: 'R3', 4: 'AF', 5: 'VF', 6: 'HF', 7: 'F' };
  $('#roundSwitch').innerHTML = schedule.rounds.map(r => `<button type="button" data-round="${r.round}" aria-pressed="false"><span aria-hidden="true">${short[r.round]}</span><span class="vh">${esc(r.name)}</span></button>`).join('');
  $('#formatTable').innerHTML = schedule.rounds.map(r => {
    const dates = tournament.rounds[r.round - 1].days;
    const span = dates.length > 1 ? `${shortDay(dates[0])} bis ${shortDay(dates[dates.length - 1])}` : shortDay(dates[0]);
    return `<tr><th scope="row">${esc(r.name)}</th><td>${esc(span)}</td><td>Best of ${r.bestOf}</td></tr>`;
  }).join('');
  $('#scheduleChecked').textContent = new Date(`${schedule.checked}T12:00:00+01:00`).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
}

/* ---------- service worker ---------- */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
  let reloadPending = false;
  // A new version takes over silently; the page reloads the next time it is hidden, never mid-read.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (document.visibilityState === 'hidden') location.reload();
    else reloadPending = true;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && reloadPending) location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(registration => {
    const check = () => registration.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 30 * 60e3);
  }).catch(() => {});
}

/* ---------- start ---------- */

async function start() {
  try {
    schedule = await loadSchedule();
  } catch {
    $('#appError').hidden = false;
    $('#appError button').addEventListener('click', () => location.reload());
    $('#view-heute').hidden = true;
    return;
  }
  results = lastResults();
  tournament = createTournament(schedule, results);
  loadPersonal();
  fillRoundControls();
  bindEvents();
  history.scrollRestoration = 'manual';
  const loading = loadResults();
  if (!results) await Promise.race([loading, new Promise(resolve => setTimeout(resolve, FIRST_RESULTS_WAIT))]);
  setView(location.hash.slice(1));
  document.body.classList.remove('is-loading');
  await loading;
  registerServiceWorker();
}

start();
