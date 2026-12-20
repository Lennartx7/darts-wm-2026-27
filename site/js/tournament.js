// Copyright (c) 2026 Lennartx7. Alle Rechte vorbehalten. Siehe LICENSE.
// Pure tournament model: schedule + results feed -> bracket with derived state.
// No DOM access here, so node --test can cover it.

// shortcut: the whole tournament (11.12.–3.1.) runs in CET, so +01:00 is fixed; a summer event would need a real tz lookup.
const BERLIN_OFFSET = '+01:00';

export function startsAt(match) {
  return new Date(`${match.date}T${match.time}:00${BERLIN_OFFSET}`);
}

export function surname(name) {
  const parts = String(name).trim().split(/\s+/);
  const particles = new Set(['van', 'de', 'der', 'den', 'von', 'da']);
  let start = parts.length - 1;
  while (start > 1 && particles.has(parts[start - 1].toLowerCase())) start -= 1;
  return parts.slice(start).join(' ');
}

export function foldText(value) {
  return String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function validFeed(results) {
  return results && results.status === 'ok' && Array.isArray(results.rounds) ? results.rounds : [];
}

// Start times from the published order of play. schedule.json only knows each
// day's timetable; which bracket slot plays in which time slot comes from the feed.
function feedTimes(results) {
  const times = new Map();
  if (!results || results.status !== 'ok' || !Array.isArray(results.times)) return times;
  for (const t of results.times) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(t?.date) && /^\d{2}:\d{2}$/.test(t?.time)) times.set(`${t.round}-${t.slot}`, t);
  }
  return times;
}

export function createTournament(schedule, results) {
  const rounds = schedule.rounds.map(r => ({ ...r, wins: (r.bestOf + 1) / 2 }));
  const feed = validFeed(results);
  const times = feedTimes(results);
  const grid = rounds.map(() => []);

  for (const planned of schedule.matches) {
    const when = times.get(`${planned.round}-${planned.slot}`);
    const entry = when ? { ...planned, date: when.date, time: when.time } : planned;
    const round = rounds[entry.round - 1];
    const result = feed[entry.round - 1]?.[entry.slot] || {};
    const status = ['open', 'live', 'finished'].includes(result.status) ? result.status : 'open';
    grid[entry.round - 1][entry.slot] = {
      ...entry,
      roundName: round.name,
      bestOf: round.bestOf,
      wins: round.wins,
      start: startsAt(entry),
      a: entry.round === 1 ? entry.a : result.a || null,
      b: entry.round === 1 ? entry.b : result.b || null,
      sa: Number.isInteger(result.sa) ? result.sa : 0,
      sb: Number.isInteger(result.sb) ? result.sb : 0,
      status,
      winner: status === 'finished' ? result.winner || null : null,
      feeders: null,
      next: null,
    };
  }

  grid.forEach((list, index) => {
    list.forEach(match => {
      if (index > 0) match.feeders = [grid[index - 1][match.slot * 2], grid[index - 1][match.slot * 2 + 1]];
      if (index < grid.length - 1) match.next = grid[index + 1][Math.floor(match.slot / 2)];
    });
  });

  const matches = grid.flat().sort((x, y) => x.start - y.start || x.round - y.round || x.slot - y.slot);
  const players = grid[0].flatMap(m => [m.a, m.b]);
  return { rounds, grid, matches, players, results: feed.length ? results : null };
}

// Players who can still reach this side of the match.
export function possiblePlayers(match, side) {
  const confirmed = side === 0 ? match.a : match.b;
  if (confirmed) return [confirmed];
  const feeder = match.feeders?.[side];
  if (!feeder) return [];
  if (feeder.winner) return [feeder.winner];
  return [...possiblePlayers(feeder, 0), ...possiblePlayers(feeder, 1)];
}

export function involves(match, name) {
  return possiblePlayers(match, 0).includes(name) || possiblePlayers(match, 1).includes(name);
}

export function isConfirmed(match) {
  return Boolean(match.a && match.b);
}

// Short label for an undecided side: "Littler oder Kist" while two remain,
// otherwise the feeding match's slot in the schedule.
export function sideLabel(match, side) {
  const confirmed = side === 0 ? match.a : match.b;
  if (confirmed) return confirmed;
  const options = possiblePlayers(match, side);
  if (options.length === 2) return `${surname(options[0])} oder ${surname(options[1])}`;
  const feeder = match.feeders?.[side];
  if (!feeder) return 'offen';
  const day = feeder.start.toLocaleDateString('de-DE', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Berlin' });
  return `Sieger vom ${day}, ${feeder.time} Uhr`;
}

export function matchSearchText(match) {
  return foldText([...possiblePlayers(match, 0), ...possiblePlayers(match, 1)].join(' '));
}

// Relevance for a favorites list: 'confirmed' when a favorite plays for sure,
// 'possible' when one can still get there, otherwise null.
export function favoriteRelevance(match, favorites) {
  const set = new Set(favorites);
  if ([match.a, match.b].some(name => name && set.has(name))) return 'confirmed';
  if (match.status === 'finished') return null;
  return [...possiblePlayers(match, 0), ...possiblePlayers(match, 1)].some(name => set.has(name)) ? 'possible' : null;
}

export function scoreFor(match, name) {
  if (match.a === name) return { own: match.sa, other: match.sb, opponent: match.b };
  if (match.b === name) return { own: match.sb, other: match.sa, opponent: match.a };
  return null;
}

// The player's way through the bracket: played matches plus the next possible ones.
export function playerPath(tournament, name) {
  const first = tournament.grid[0].find(m => m.a === name || m.b === name);
  if (!first) return { matches: [], state: 'unknown' };
  const path = [];
  let match = first;
  while (match) {
    path.push(match);
    if (match.status !== 'finished') break;
    if (match.winner !== name) return { matches: path, state: 'out', lostIn: match };
    match = match.next;
  }
  const last = path[path.length - 1];
  const champion = last.status === 'finished' && last.winner === name && !last.next;
  return { matches: path, state: champion ? 'champion' : 'in' };
}

export function currentRound(tournament, now = new Date()) {
  const upcoming = tournament.matches.find(m => m.status !== 'finished' && m.start.getTime() + 3 * 3600e3 > now.getTime());
  return upcoming ? upcoming.round : tournament.rounds.length;
}

export function berlinDay(date) {
  return date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
}

export function session(match) {
  return Number(match.time.slice(0, 2)) < 18 ? 'Nachmittag' : 'Abend';
}
