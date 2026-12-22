import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  createTournament, currentRound, daySpan, favoriteRelevance, mayPlayOn, playerPath, possiblePlayers, sideLabel, slotPlayers, startsAt, surname, wayToFinal,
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
  assert.equal(sideLabel(final, 0), 'Sieger aus dem Halbfinale'); // the semi-final's start time is not known yet
  const timed = createTournament(schedule, { ...results, times: [{ round: 6, slot: 0, date: '2027-01-02', time: '20:45' }] });
  assert.equal(sideLabel(timed.grid[6][0], 0), 'Sieger vom 2.1., 20:45 Uhr');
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

const planned = (round, slots) => schedule.matches.filter(m => m.round === round && slots.includes(m.slot))
  .map(({ slot, date, time }) => ({ round, slot, date, time }));
const upTo = (round, count) => planned(round, [...Array(count).keys()]);

test('from round three on a start time is open until the order of play names it', () => {
  const t = createTournament(schedule, results);
  assert.ok(t.grid.slice(0, 2).flat().every(m => !m.timeOpen && m.date && m.time));
  const third = t.grid[2][0];
  assert.deepEqual([third.timeOpen, third.date, third.time], [true, null, null]);
  assert.deepEqual(third.days, ['2026-12-27', '2026-12-28', '2026-12-29']);
  assert.equal(third.start.toISOString(), '2026-12-29T19:15:00.000Z'); // last free slot, so it never counts as over too early
  const quarter = t.grid[4][0];
  assert.deepEqual([quarter.timeOpen, quarter.date, quarter.time], [true, '2027-01-01', null]); // the whole round is on one day
  const final = t.grid[6][0];
  assert.deepEqual([final.timeOpen, final.date, final.time], [false, '2027-01-03', '21:15']); // one match, one slot
});

test('published times narrow down the days left for the other matches', () => {
  const t = createTournament(schedule, { ...results, times: upTo(3, 12) });
  assert.deepEqual([t.grid[2][0].timeOpen, t.grid[2][0].time], [false, '13:45']);
  assert.deepEqual([t.grid[2][15].timeOpen, t.grid[2][15].date], [true, '2026-12-29']);
  const last = createTournament(schedule, { ...results, times: upTo(3, 15) }).grid[2][15];
  assert.deepEqual([last.timeOpen, last.date, last.time], [false, '2026-12-29', '20:15']); // only one slot is left
});

test('a match with an open time may be played on every day still free', () => {
  const t = createTournament(schedule, { ...results, times: upTo(3, 6) });
  assert.equal(mayPlayOn(t.grid[2][0], '2026-12-27'), true);
  assert.equal(mayPlayOn(t.grid[2][8], '2026-12-27'), false);
  assert.equal(mayPlayOn(t.grid[2][8], '2026-12-29'), true);
  assert.equal(mayPlayOn(t.grid[3][0], '2026-12-28'), false);
});

test('all days of the tournament stay known while times are open', () => {
  assert.equal(createTournament(schedule, null).days.length, 20);
});

test('day spans read naturally', () => {
  assert.equal(daySpan(['2026-12-29']), '29. Dezember');
  assert.equal(daySpan(['2026-12-29', '2026-12-30']), '29. und 30. Dezember');
  assert.equal(daySpan(['2026-12-27', '2026-12-28', '2026-12-29']), '27. bis 29. Dezember');
  assert.equal(daySpan(['2026-12-30', '2027-01-01']), '30. Dezember und 1. Januar');
});

// Littler's part of the bracket up to the quarter-final, played to the end.
const LATE = feedWith([
  [2, 0, { a: 'Luke Littler', b: 'Adam Sevada', status: 'finished', sa: 3, sb: 0, winner: 'Luke Littler' }],
  [2, 1, { a: 'Scott Williams', b: 'Joe Cullen', status: 'finished', sa: 3, sb: 1, winner: 'Scott Williams' }],
  [3, 0, { a: 'Luke Littler', b: 'Scott Williams', status: 'finished', sa: 2, sb: 4, winner: 'Scott Williams' }],
]);

test('seeds come from the schedule', () => {
  const t = createTournament(schedule, results);
  assert.equal(t.seeds.get('Luke Littler'), 1);
  assert.equal(t.seeds.get('Joe Cullen'), 32);
  assert.equal(t.seeds.get('Christian Kist'), undefined);
});

test('a bracket slot lists everyone who can still hold it, best seed first', () => {
  const t = createTournament(schedule, results);
  assert.deepEqual(slotPlayers(t, 3, 0), ['Luke Littler', 'Maik Kuivenhoven', 'Adam Sevada']);
  assert.equal(slotPlayers(t, 6, 0)[0], 'Luke Littler');
  assert.equal(slotPlayers(t, 8, 0).length, 124); // the champion's slot: 128 minus four finished matches
  const late = createTournament(schedule, LATE);
  assert.deepEqual(slotPlayers(late, 3, 0), ['Luke Littler']);
  assert.deepEqual(slotPlayers(late, 4, 0), ['Scott Williams']);
});

test('the way to the final names the possible opponents of every round from round three on', () => {
  const t = createTournament(schedule, results);
  const way = wayToFinal(t, 'Luke Littler');
  assert.deepEqual(way.map(step => step.match.round), [3, 4, 5, 6, 7]);
  assert.ok(way[0].opponents.includes('Joe Cullen'));
  assert.ok(!way.some(step => step.opponents.includes('Luke Littler')));
  assert.equal(way[4].opponents[0], 'Gian van Veen');
});

test('the way to the final stops at a defeat', () => {
  const late = createTournament(schedule, LATE);
  assert.deepEqual(wayToFinal(late, 'Luke Littler').map(step => [step.match.round, step.opponents]), [[3, ['Scott Williams']]]);
  assert.equal(wayToFinal(late, 'Scott Williams').length, 5);
  assert.deepEqual(wayToFinal(late, 'Christian Kist'), []);
});
