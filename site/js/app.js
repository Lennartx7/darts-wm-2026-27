// Copyright (c) 2026 Lennartx7. Alle Rechte vorbehalten. Siehe LICENSE.
import {
  berlinDay, createTournament, currentRound, daySpan, favoriteRelevance, foldText, isConfirmed,
  matchSearchText, mayPlayOn, playerPath, possiblePlayers, scoreFor, session, sideLabel, slotPlayers, surname, wayToFinal,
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
const ui = { view: 'heute', mine: false, query: '', round: 'all', day: null, part: null, way: null, editor: false, editorQuery: '', treeQuery: '', unfolded: new Set() };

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

function matchRow(match, { context = 'round', notes = true } = {}) {
  const relevance = favoriteRelevance(match, favorites);
  const seen = isSeen(match);
  const classes = ['match', `is-${match.status}`];
  if (relevance) classes.push(`fav-${relevance}`);
  if (match.highlight) classes.push('is-highlight');
  const sub = context === 'date' ? shortSpan(match).replace('bis ', 'bis\n') : context === 'round' ? match.roundName : '';
  const note = notes && match.highlight && match.note ? `<p class="match-note"><span class="note-tag">Highlight</span> ${esc(match.note)}</p>` : '';
  const possible = notes && relevance === 'possible' ? '<p class="match-hint">Ein Favorit kann hier noch hinkommen.</p>' : '';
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

const sessionRows = matches => matches.map(m => matchRow(m, { context: matches.some(x => x.round !== m.round) ? 'round' : 'none' })).join('');

// A finished session behind one line. Which ones are open lives in ui.unfolded, so a refresh keeps them.
function foldedSession(group) {
  const count = group.matches.length === 1 ? '1 Ergebnis' : `${group.matches.length} Ergebnisse`;
  return `<details class="session">
    <summary class="session-head" data-fold="${esc(group.key)}"><strong>${esc(group.name)}</strong> <span>${count}</span></summary>
    ${sessionRows(group.matches)}
  </details>`;
}

function sessionBlock(group, { withDate }) {
  const rounds = [...new Set(group.matches.map(m => m.roundName))].join(' und ');
  const bestOf = [...new Set(group.matches.map(m => m.bestOf))].map(n => `Best of ${n} Sets`).join(', ');
  return `<section class="session" aria-label="${esc(`${dayTitle(group.days)}, ${group.name}`)}">
    <header class="session-head">${withDate ? `<h3>${esc(dayTitle(group.days))}</h3>` : ''}<p><strong>${esc(group.name)}</strong> <span>${esc(rounds)}, ${esc(bestOf)}</span></p></header>
    ${sessionRows(group.matches)}
  </section>`;
}

/* ---------- views ---------- */

function relativeStart(match, now) {
  const minutes = Math.round((match.start - now) / 60e3);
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

  // An old feed can still call last night's match live; four hours after its start it no longer counts.
  const current = tournament.matches.filter(m => m.status !== 'finished' && m.start.getTime() + 4 * 3600e3 > now.getTime());
  const live = current.filter(m => m.status === 'live');
  const upcoming = current.filter(m => m.status === 'open' && favoriteRelevance(m, favorites)).slice(0, 3);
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
  paint('#todayLive', live.length ? sessionBlock({ days: [today], name: 'Läuft gerade', matches: live }, { withDate: false }) : '');
  // While a favorite plays the final there is no next match left to announce.
  paint('#todaySpotlight', !next && live.some(m => favoriteRelevance(m, favorites)) ? '' : spotlight);
  // A finished session folds up once another one follows it, so the evening needs no scrolling.
  const groups = groupBySession(list);
  paint('#todayList', groups.map((g, index) => g.date && index < groups.length - 1 && g.matches.every(m => m.status === 'finished')
    ? foldedSession(g)
    : sessionBlock(g, { withDate: dayIndex < 0 || !g.date })).join(''));
  for (const summary of $$('#todayList [data-fold]')) summary.parentElement.open = ui.unfolded.has(summary.dataset.fold);
}

/* ---------- schedule ---------- */

function planMatches() {
  const query = foldText(ui.query.trim());
  return tournament.matches.filter(m => {
    if (ui.round !== 'all' && String(m.round) !== ui.round) return false;
    if (query && !matchSearchText(m).includes(query)) return false;
    return !ui.mine || favoriteRelevance(m, favorites) === 'confirmed';
  });
}

function renderPlan() {
  const list = planMatches();
  const today = berlinDay(new Date());
  const groups = new Map();
  for (const match of list) {
    const key = match.days.join(' ');
    if (!groups.has(key)) groups.set(key, { key, days: match.days, matches: [] });
    groups.get(key).matches.push(match);
  }
  const title = days => days.length === 1 && days[0] === today ? `Heute, ${longDate(today)}` : dayTitle(days);
  $('#planCount').textContent = list.length === 1 ? '1 Spiel' : `${list.length} Spiele`;
  paint('#planList', groups.size
    ? [...groups.values()].map((group, index) => `<section class="day" data-days="${group.key}" aria-labelledby="day-${index}"><h3 class="day-title" id="day-${index}">${esc(title(group.days))}</h3><div class="session">${group.matches.map(m => matchRow(m, { notes: false })).join('')}</div></section>`).join('')
    : `<div class="empty"><p>Keine Spiele passen zu deiner Auswahl.</p><button type="button" class="button" data-reset-filters>Filter zurücksetzen</button></div>`);
  paint('#dayStrip', tournament.days.map(day => {
    const state = day === today ? ' class="is-today"' : day < today ? ' class="is-past"' : '';
    const weekday = new Date(`${day}T12:00:00+01:00`).toLocaleDateString('de-DE', { weekday: 'short', timeZone: 'Europe/Berlin' }).replace('.', '');
    return `<button type="button" data-day="${day}"${state} aria-pressed="false" ${list.some(m => mayPlayOn(m, day)) ? '' : 'disabled'}><span class="vh">${esc(dayName(day))}</span><span aria-hidden="true">${esc(weekday)}</span><b aria-hidden="true">${Number(day.slice(8))}</b></button>`;
  }).join(''));
  // A refresh in the background must not pull the strip away from a finger.
  markDay(ui.day, { center: false });
}

const nextMatchDay = () => tournament.days.find(day => day >= berlinDay(new Date())) ?? tournament.days[tournament.days.length - 1];

function markDay(day, { center = true } = {}) {
  ui.day = day;
  const strip = $('#dayStrip');
  for (const button of strip.children) button.setAttribute('aria-pressed', String(button.dataset.day === day));
  const current = strip.querySelector('[aria-pressed="true"]');
  if (current && center) strip.scrollLeft = current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2;
}

const planBarHeight = () => {
  const bar = $('#planBar');
  return getComputedStyle(bar).position === 'sticky' ? bar.offsetHeight : 0;
};
const daysOf = section => section.dataset.days.split(' ');

// Where the last jump ended. A late section cannot reach the top of the page, so the tapped day stays marked until someone scrolls.
let jumpedTo = -1;

// Scrolls to the day, or to the next one that has matches in the current selection.
function jumpToDay(day) {
  const sections = $$('#planList .day');
  const section = sections.find(s => daysOf(s).includes(day)) ?? sections.find(s => daysOf(s)[0] > day) ?? sections[sections.length - 1];
  if (!section) return;
  window.scrollTo({ top: section.getBoundingClientRect().top + window.scrollY - planBarHeight() });
  jumpedTo = window.scrollY;
  markDay(daysOf(section).includes(day) ? day : daysOf(section)[0]);
}

function followScroll() {
  if (ui.view !== 'spielplan' || Math.abs(window.scrollY - jumpedTo) < 2) return;
  jumpedTo = -1;
  const line = planBarHeight() + 60;
  const sections = $$('#planList .day');
  const section = sections.filter(s => s.getBoundingClientRect().top <= line).pop() ?? sections[0];
  if (section && !daysOf(section).includes(ui.day)) markDay(daysOf(section)[0]);
}

// A search starts at the next match day, a chosen round at its first one.
function applySearch() {
  renderPlan();
  jumpToDay(ui.round === 'all' ? nextMatchDay() : '');
}

function resetSearch() {
  ui.query = '';
  ui.round = 'all';
  $('#search').value = '';
  $('#roundFilter').value = 'all';
}

function showSearch(open) {
  $('#planSearch').hidden = !open;
  $('#planSearchToggle').setAttribute('aria-expanded', String(open));
}

function toggleMine(on) {
  ui.mine = on;
  $('#planMine').setAttribute('aria-pressed', String(on));
}

/* ---------- bracket ---------- */

const TREE_FROM = 3;
const FINALS = 4; // the part after the four quarters: semi-finals, final, champion

// "Littler", or "M. Smith" when another player has the same surname, or the full name when the initial is taken too.
function shortName(name) {
  const last = surname(name);
  const namesakes = tournament.players.filter(other => other !== name && surname(other) === last);
  if (!namesakes.length) return last;
  return namesakes.some(other => other[0] === name[0]) ? name : `${name[0]}. ${last}`;
}

const seeded = name => tournament.seeds.has(name) ? `${shortName(name)} (${tournament.seeds.get(name)})` : shortName(name);
const quarterPlayers = quarter => slotPlayers(tournament, TREE_FROM + 3, quarter);
const quarterLeader = quarter => quarterPlayers(quarter)[0];
const partName = part => part === FINALS ? 'Halbfinale und Finale' : `${part + 1}. Viertel`;
// The player's place in the first column, or -1 when he went out before the tree begins.
const firstSlot = name => Array.from({ length: 32 }, (_, slot) => slot).findIndex(slot => slotPlayers(tournament, TREE_FROM, slot).includes(name));

function treeSlot(part, round, slot) {
  const names = slotPlayers(tournament, round, slot);
  const onWay = names.includes(ui.way);
  const match = tournament.grid[round - 1]?.[slot >> 1];
  const classes = ['slot'];
  if (onWay) classes.push('is-way');
  const button = (next, label) => `<button type="button" class="slot-name" data-slot="${round}-${slot}" data-way="${esc(next)}" aria-pressed="${onWay}">${label}</button>`;
  const text = label => `<span class="slot-name">${label}</span>`;
  let content;
  if (names.length === 1) {
    const [name] = names;
    const star = favorites.includes(name) ? `${ICONS.star}<span class="vh">, Favorit</span>` : '';
    if (match?.status === 'finished') classes.push(match.winner === name ? 'is-winner' : 'is-loser');
    if (match?.status === 'live') classes.push('is-live');
    const score = match && match.status !== 'open' ? scoreFor(match, name) : null;
    const sets = score ? `<span class="slot-sets"><span class="vh">${match.status === 'live' ? ', läuft gerade, ' : ', '}</span>${esc(score.own)}<span class="vh"> ${score.own === 1 ? 'Satz' : 'Sätze'}</span></span>` : '';
    // A long name and a score leave no room for the seed; the panel below names it.
    const label = round > TREE_FROM || (score && shortName(name).length > 13) ? shortName(name) : seeded(name);
    content = button(onWay ? '' : name, `<span>${esc(label)}</span>${round === TREE_FROM ? star : ''}${sets}`);
  } else if (round === TREE_FROM && names.length === 2) {
    // Each tap moves on: first player, second player, nobody.
    const next = [...names, ''][names.indexOf(ui.way) + 1];
    classes.push('is-pair');
    content = button(next, `<span>${names.map(name => `<span${name === ui.way ? ' class="is-chosen"' : ''}>${esc(shortName(name))}</span>`).join('<span class="vh"> oder </span>')}</span>`);
  } else if (onWay) {
    content = button('', `<span><span class="vh">möglich: </span>${esc(shortName(ui.way))}</span>`);
  } else if (round === TREE_FROM) {
    content = text('noch offen');
  } else if (round === TREE_FROM + 3 && part === FINALS) {
    content = text(partName(slot));
  } else {
    content = '<span class="vh">noch offen</span>';
  }
  return `<li class="${classes.join(' ')}">${content}</li>`;
}

function treePart(part) {
  const first = part === FINALS ? TREE_FROM + 3 : TREE_FROM;
  const size = part === FINALS ? 4 : 8;
  const start = part === FINALS ? 0 : part * 8;
  const columns = [];
  for (let step = 0; size >> step >= 1; step += 1) {
    const round = first + step;
    const slots = Array.from({ length: size >> step }, (_, i) => treeSlot(part, round, (start >> step) + i));
    columns.push(`<div class="tree-col"><h3>${esc(tournament.rounds[round - 1]?.name ?? 'Weltmeister')}</h3><ol>${slots.join('')}</ol></div>`);
  }
  const note = columns[0].includes('is-pair') ? '<p class="note tree-pairs">Zwei Namen auf einem Platz spielen noch gegeneinander.</p>' : '';
  return `<section class="tree-part${part === FINALS ? ' is-finals' : ''}" data-part="${part}" aria-label="${partName(part)}"><p class="tree-title" aria-hidden="true">${partName(part)}</p>${columns.join('')}${note}</section>`;
}

function wayStep({ match, opponents }) {
  const score = match.status === 'open' ? null : scoreFor(match, ui.way);
  let text = opponents.length > 2 ? `${seeded(opponents[0])} oder ${opponents.length - 1} weitere` : opponents.map(seeded).join(' oder ');
  if (score) text = `${score.own}:${score.other} gegen ${text}${match.status === 'live' ? ', läuft gerade' : ''}`;
  return `<div><dt>${esc(match.roundName)}</dt><dd>${esc(text)}</dd></div>`;
}

// A player in the tree leads to his slot, anyone else to his profile.
function treeTarget(name) {
  const slot = firstSlot(name);
  return slot < 0
    ? { attribute: `data-player="${esc(name)}"`, place: `${IN_ROUND[playerPath(tournament, name).lostIn?.round]} ausgeschieden` }
    : { attribute: `data-jump="${esc(name)}"`, place: partName(slot >> 3) };
}

function renderTreeSearch() {
  const query = foldText(ui.treeQuery.trim());
  $('#treeResults').hidden = !query;
  $('#treeFavorites').hidden = Boolean(query) || !favorites.length;
  if (!query) return;
  const names = [...tournament.players].sort((x, y) => x.localeCompare(y, 'de')).filter(name => foldText(name).includes(query));
  paint('#treeResults', names.map(name => {
    const { attribute, place } = treeTarget(name);
    return `<button type="button" ${attribute}>${esc(name)} <span>${esc(place)}</span></button>`;
  }).join('') || '<p role="status">Kein Spieler mit diesem Namen.</p>');
}

function renderTreeFavorites() {
  const chips = favorites.map(name => ({ name, label: shortName(name), out: firstSlot(name) < 0 }))
    .sort((x, y) => x.out - y.out || x.label.localeCompare(y.label, 'de'));
  paint('#treeFavorites', chips.map(({ name, label, out }) => {
    const { attribute, place } = treeTarget(name);
    return `<button type="button" class="chip${out ? ' is-out' : ''}" ${attribute}>${esc(label)}${out ? `<span class="vh">, ${esc(place)}</span>` : ''}</button>`;
  }).join(''));
  for (const chip of $$('#treeFavorites [data-jump]')) chip.setAttribute('aria-pressed', String(chip.dataset.jump === ui.way));
}

function jumpToPlayer(name) {
  const slot = firstSlot(name);
  if (slot < 0) return;
  ui.way = name;
  ui.part = slot >> 3;
  ui.treeQuery = '';
  $('#treeSearch').value = '';
  renderBracket();
  const place = $(`[data-slot="${TREE_FROM}-${slot}"]`);
  place.focus({ preventScroll: true });
  place.scrollIntoView({ block: 'nearest' });
}

function renderBracket() {
  ui.part ??= currentRound(tournament) >= TREE_FROM + 3 ? FINALS : 0;
  const steps = ui.way ? wayToFinal(tournament, ui.way) : [];
  // Nobody chosen yet, or the chosen player lost before the tree begins.
  if (ui.way === null || (ui.way && !steps.length)) {
    ui.way = quarterLeader(ui.part === FINALS ? 0 : ui.part);
    renderBracket();
    return;
  }
  // The best seed left and the best favorite, or else the next seed, tell the quarters apart.
  const tabs = [0, 1, 2, 3].map(quarter => {
    const [leader, ...others] = quarterPlayers(quarter);
    const second = others.find(name => favorites.includes(name)) ?? others[0];
    return [partName(quarter), shortName(leader), ...(second ? [shortName(second)] : [])];
  });
  paint('#treeTabs', [...tabs, ['Finale', 'und', 'Halbfinale']].map(([title, ...lines], part) => `<button type="button" data-part="${part}" aria-pressed="false">${esc(title)} ${lines.map(line => `<span>${esc(line)}</span>`).join(' ')}</button>`).join(''));
  for (const button of $('#treeTabs').children) button.setAttribute('aria-pressed', String(Number(button.dataset.part) === ui.part));
  paint('#tree', [0, 1, 2, 3, FINALS].map(treePart).join(''));
  $$('.tree-part').forEach(part => part.classList.toggle('is-shown', Number(part.dataset.part) === ui.part));

  let html = '<p>Tippe auf einen Namen, dann siehst du seinen Weg ins Finale und die möglichen Gegner.</p>';
  if (ui.way) {
    const path = playerPath(tournament, ui.way);
    const title = { out: `${IN_ROUND[path.lostIn?.round]} ausgeschieden`, champion: 'Weltmeister 2027' }[path.state] ?? 'Weg ins Finale';
    html = `<header><h3>${esc(ui.way)}: ${esc(title)}</h3><button type="button" class="way-profile" data-player="${esc(ui.way)}">Profil<span class="vh"> von ${esc(ui.way)}</span></button></header><dl>${steps.map(wayStep).join('')}</dl>`;
  }
  paint('#way', html);
  renderTreeFavorites();
  renderTreeSearch();
}

/* ---------- my players ---------- */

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

const FOCUSABLE_IN_LIST = '[data-seen], [data-player], [data-slot], [data-jump], [data-fold], [data-reset-filters]';

// Lists are rebuilt with innerHTML; put keyboard focus back on the same control in the new markup.
// The same match can sit in the spotlight and in the list, so the n-th control with the same data wins.
function keepFocus(update) {
  const active = document.activeElement;
  const scope = $(`#view-${ui.view}`);
  if (!scope.contains(active) || !active.matches(FOCUSABLE_IN_LIST)) return update();
  const key = ['seen', 'player', 'slot', 'jump', 'fold'].find(name => name in active.dataset);
  const selector = key ? `[data-${key}="${CSS.escape(active.dataset[key])}"]` : '[data-reset-filters]';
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
let planOpenedOn = null;

// The schedule opens at the next match day, every other view at the top.
function goToStart() {
  if (ui.view === 'spielplan') jumpToDay(nextMatchDay());
  else window.scrollTo({ top: 0 });
}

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
  const today = berlinDay(new Date());
  if (ui.view === 'spielplan' && planOpenedOn !== today) {
    planOpenedOn = today;
    goToStart();
  } else {
    window.scrollTo({ top: scrollPositions[ui.view] ?? 0 });
    if (ui.view === 'spielplan') markDay(ui.day); // a hidden strip forgets its position
  }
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
    if (event.target.closest(`a[href="#${ui.view}"]`)) goToStart();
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
    const day = event.target.closest('[data-day]');
    if (day) {
      jumpToDay(day.dataset.day);
      return;
    }
    const jump = event.target.closest('[data-jump]');
    if (jump) {
      jumpToPlayer(jump.dataset.jump);
      return;
    }
    const way = event.target.closest('[data-way]');
    if (way) {
      ui.way = way.dataset.way;
      keepFocus(renderBracket);
      return;
    }
    if (event.target.closest('[data-reset-filters]')) {
      resetSearch();
      showSearch(false);
      toggleMine(false);
      applySearch();
    }
  });

  // toggle does not bubble, hence the capture phase.
  $('#todayList').addEventListener('toggle', event => {
    const { fold } = event.target.querySelector('[data-fold]').dataset;
    if (event.target.open) ui.unfolded.add(fold);
    else ui.unfolded.delete(fold);
  }, true);

  $('#search').addEventListener('input', event => { ui.query = event.target.value; applySearch(); });
  $('#roundFilter').addEventListener('change', event => { ui.round = event.target.value; applySearch(); });
  $('#planSearchToggle').addEventListener('click', () => {
    const open = $('#planSearch').hidden;
    const { day } = ui;
    showSearch(open);
    if (open) $('#search').focus({ preventScroll: true });
    if (!open && (ui.query || ui.round !== 'all')) {
      resetSearch();
      applySearch();
    } else jumpToDay(day); // the bar changed its height
  });
  $('#planMine').addEventListener('click', () => {
    const { day } = ui;
    toggleMine(!ui.mine);
    renderPlan();
    jumpToDay(day);
  });
  window.addEventListener('scroll', followScroll, { passive: true });
  new ResizeObserver(() => document.documentElement.style.setProperty('--plan-bar', `${planBarHeight()}px`)).observe($('#planBar'));

  $('#treeSearch').addEventListener('input', event => { ui.treeQuery = event.target.value; renderTreeSearch(); });
  $('#treeSearch').addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault(); // or the same key press would also tap the slot that gets the focus
    $('#treeResults:not([hidden]) button')?.click();
  });
  $('#treeTabs').addEventListener('click', event => {
    const button = event.target.closest('[data-part]');
    if (!button) return;
    ui.part = Number(button.dataset.part);
    if (ui.part !== FINALS) ui.way = quarterLeader(ui.part);
    renderBracket();
  });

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

function fillRoundControls() {
  $('#roundFilter').insertAdjacentHTML('beforeend', schedule.rounds.map(r => `<option value="${r.round}">${esc(r.name)}</option>`).join(''));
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
