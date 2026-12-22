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

// schedule.json holds hand-checked start times up to this round. Later rounds only have
// the day's timetable there, filled in slot order, until the feed names the real times.
const CONFIRMED_ROUNDS = 2;

// When every match of a round is played, as far as it is known. A match without a published
// time gets the days that still have a free slot; one match and one free slot belong together.
function roundTimes(planned, times, taken) {
  const confirmed = m => m.round <= CONFIRMED_ROUNDS || times.has(`${m.round}-${m.slot}`);
  const open = planned.filter(m => !confirmed(m));
  let free = planned.filter(m => !taken.has(`${m.date} ${m.time}`));
  if (free.length < open.length) free = planned;
  free = [...free].sort((x, y) => startsAt(x) - startsAt(y));
  const days = [...new Set(free.map(m => m.date))];
  const single = open.length === 1 && free.length === 1;
  const last = free[free.length - 1];
  return m => {
    const { date, time } = single && !confirmed(m) ? last : times.get(`${m.round}-${m.slot}`) || m;
    if (confirmed(m) || single) return { date, time, timeOpen: false, days: [date], start: startsAt({ date, time }) };
    return { date: days.length === 1 ? days[0] : null, time: null, timeOpen: true, days, start: startsAt(last) };
  };
}

export function createTournament(schedule, results) {
  const rounds = schedule.rounds.map(r => ({
    ...r,
    wins: (r.bestOf + 1) / 2,
    days: [...new Set(schedule.matches.filter(m => m.round === r.round).map(m => m.date))].sort(),
  }));
  const feed = validFeed(results);
  const times = feedTimes(results);
  const taken = new Set([...times.values()].map(t => `${t.date} ${t.time}`));
  const when = rounds.map(r => roundTimes(schedule.matches.filter(m => m.round === r.round), times, taken));
  const grid = rounds.map(() => []);

  for (const planned of schedule.matches) {
    const entry = { ...planned, ...when[planned.round - 1](planned) };
    const round = rounds[entry.round - 1];
    const result = feed[entry.round - 1]?.[entry.slot] || {};
    const status = ['open', 'live', 'finished'].includes(result.status) ? result.status : 'open';
    grid[entry.round - 1][entry.slot] = {
      ...entry,
      roundName: round.name,
      bestOf: round.bestOf,
      wins: round.wins,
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
  const days = [...new Set(schedule.matches.map(m => m.date))].sort();
  const seeds = new Map((schedule.seeds || []).map((name, index) => [name, index + 1]));
  return { rounds, grid, matches, players, seeds, days, results: feed.length ? results : null };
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

export function mayPlayOn(match, day) {
  return match.days.includes(day);
}

// "29. Dezember", "29. und 30. Dezember", "27. bis 29. Dezember"
export function daySpan(days) {
  const part = (day, options) => new Date(`${day}T12:00:00${BERLIN_OFFSET}`).toLocaleDateString('de-DE', { ...options, timeZone: 'Europe/Berlin' });
  const full = { day: 'numeric', month: 'long' };
  const first = days[0];
  const last = days[days.length - 1];
  if (first === last) return part(first, full);
  const from = part(first, first.slice(0, 7) === last.slice(0, 7) ? { day: 'numeric' } : full);
  return `${from.replace(/^(\d+)$/, '$1.')} ${days.length === 2 ? 'und' : 'bis'} ${part(last, full)}`;
}

export function isConfirmed(match) {
  return Boolean(match.a && match.b);
}

// Short label for an undecided side: "Littler oder Kist" while two remain,
// otherwise the feeding match's start time, or its round while that time is open.
export function sideLabel(match, side) {
  const confirmed = side === 0 ? match.a : match.b;
  if (confirmed) return confirmed;
  const options = possiblePlayers(match, side);
  if (options.length === 2) return `${surname(options[0])} oder ${surname(options[1])}`;
  const feeder = match.feeders?.[side];
  if (!feeder) return 'offen';
  if (feeder.timeOpen) return `Sieger aus ${/Runde/.test(feeder.roundName) ? 'der' : 'dem'} ${feeder.roundName}`;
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

const bySeed = (tournament, names) => [...names].sort((x, y) => (tournament.seeds.get(x) ?? 99) - (tournament.seeds.get(y) ?? 99));

// Everyone who can still stand in this slot of a round, best seed first. The round after the final is the champion's.
export function slotPlayers(tournament, round, slot) {
  const { grid } = tournament;
  if (round <= grid.length) return bySeed(tournament, possiblePlayers(grid[round - 1][slot >> 1], slot % 2));
  const final = grid[grid.length - 1][0];
  return final.winner ? [final.winner] : bySeed(tournament, [...possiblePlayers(final, 0), ...possiblePlayers(final, 1)]);
}

// The player's matches from round three to the final with all possible opponents, up to a defeat.
export function wayToFinal(tournament, name) {
  const way = [];
  let match = tournament.grid[0].find(m => m.a === name || m.b === name);
  while (match) {
    const other = possiblePlayers(match, 0).includes(name) ? 1 : 0;
    if (match.round >= 3) way.push({ match, opponents: bySeed(tournament, possiblePlayers(match, other)) });
    if (match.status === 'finished' && match.winner !== name) break;
    match = match.next;
  }
  return way;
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
