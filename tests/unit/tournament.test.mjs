import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  createTournament, currentRound, favoriteRelevance, playerPath, possiblePlayers, sideLabel, startsAt, surname,
} from '../../site/js/tournament.js';

const schedule = JSON.parse(readFileSync(new URL('../../site/data/schedule.json', import.meta.url)));
// Frozen feed: the live site/data/results.json changes with every refresh and would break the expectations below.
const results = JSON.parse(readFileSync(new URL('../fixtures/results-2026-12-12.json', import.meta.url)));

function feedWith(changes) {
  const copy = structuredClone(results);
  for (const [round, slot, values] of changes) Object.assign(copy.rounds[round - 1][slot], values);
  return copy;
}

test('builds all 127 matches in chronological order', () => {
  const t = createTournament(schedule, results);
  assert.equal(t.matches.length, 127);
  assert.equal(t.players.length, 128);
  assert.deepEqual(t.grid.map(r => r.length), [64, 32, 16, 8, 4, 2, 1]);
  for (let i = 1; i < t.matches.length; i += 1) assert.ok(t.matches[i - 1].start <= t.matches[i].start);
});

test('match times are Berlin times regardless of the device time zone', () => {
  assert.equal(startsAt({ date: '2026-12-11', time: '20:15' }).toISOString(), '2026-12-11T19:15:00.000Z');
});

test('works without a results feed', () => {
  const t = createTournament(schedule, null);
  assert.ok(t.matches.every(m => m.status === 'open'));
  assert.equal(t.results, null);
});

test('finished first-round matches send their winner into round two', () => {
  const t = createTournament(schedule, results);
  const opener = t.grid[1][0];
  assert.equal(opener.a, 'Luke Littler');
  assert.deepEqual(possiblePlayers(opener, 1), ['Maik Kuivenhoven', 'Adam Sevada']);
  assert.equal(sideLabel(opener, 1), 'Kuivenhoven oder Sevada');
});

test('deeper rounds name the feeding match instead of a long list', () => {
  const t = createTournament(schedule, results);
  const final = t.grid[6][0];
  assert.match(sideLabel(final, 0), /^Sieger vom 2\.1\., 20:45 Uhr$/);
  assert.equal(possiblePlayers(final, 0).length, 61); // 64 in the top half minus Kist, Morris and Fidler
});

test('surnames keep Dutch and German particles', () => {
  assert.equal(surname('Jeffrey de Graaf'), 'de Graaf');
  assert.equal(surname('Raymond van Barneveld'), 'van Barneveld');
  assert.equal(surname('Luke Littler'), 'Littler');
});

test('favorite relevance separates confirmed and possible matches', () => {
  const t = createTournament(schedule, results);
  assert.equal(favoriteRelevance(t.grid[0][0], ['Luke Littler']), 'confirmed');
  assert.equal(favoriteRelevance(t.grid[1][0], ['Adam Sevada']), 'possible');
  assert.equal(favoriteRelevance(t.grid[1][0], ['Christian Kist']), null);
});

test('player path stops at the defeat', () => {
  const t = createTournament(schedule, results);
  const kist = playerPath(t, 'Christian Kist');
  assert.equal(kist.state, 'out');
  assert.equal(kist.matches.length, 1);
  const littler = playerPath(t, 'Luke Littler');
  assert.equal(littler.state, 'in');
  assert.deepEqual(littler.matches.map(m => m.round), [1, 2]);
});

test('a live score is kept as live with no winner', () => {
  const t = createTournament(schedule, feedWith([[1, 1, { sa: 2, sb: 1, status: 'live' }]]));
  const match = t.grid[0][1];
  assert.equal(match.status, 'live');
  assert.equal(match.winner, null);
});

test('current round follows the calendar', () => {
  const t = createTournament(schedule, results);
  assert.equal(currentRound(t, new Date('2026-12-12T20:00:00Z')), 1);
  assert.equal(currentRound(t, new Date('2026-12-28T12:00:00Z')), 3);
});

test('start times from the order of play override the planned slot times', () => {
  const feed = JSON.parse(readFileSync(new URL('../fixtures/results-2026-12-20.json', import.meta.url)));
  const t = createTournament(schedule, feed);
  const littler = t.grid[1][0];
  assert.deepEqual([littler.a, littler.date, littler.time], ['Luke Littler', '2026-12-20', '22:15']);
  const opener = t.matches.find(m => m.date === '2026-12-20');
  assert.deepEqual([opener.a, opener.b, opener.time], ['Cor Dekker', 'Ian White', '13:45']);
  const broken = { ...feed, times: [{ round: 2, slot: 0, date: 'morgen', time: '22:15' }] };
  assert.equal(createTournament(schedule, broken).grid[1][0].time, '22:15'); // invalid entry ignored, schedule value stays
});
