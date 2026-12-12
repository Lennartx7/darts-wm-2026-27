import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCalendar, escapeText, foldLine } from '../../site/js/ics.js';

const match = { id: 'r1-01', bestOf: 5, start: new Date('2026-12-11T19:15:00Z') };

test('events use UTC times and a stable UID', () => {
  const ics = buildCalendar([{ match, title: 'Darts-WM: Joe Cullen gegen Tommy Morris', description: 'Test' }], new Date('2026-12-01T10:00:00Z'));
  assert.match(ics, /DTSTART:20261211T191500Z\r\n/);
  assert.match(ics, /DTEND:20261211T203000Z\r\n/);
  assert.match(ics, /UID:r1-01@darts-wm-2026-27\r\n/);
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('text values are escaped', () => {
  assert.equal(escapeText('a, b; c\\d\ne'), 'a\\, b\\; c\\\\d\\ne');
});

test('long lines are folded at 75 octets', () => {
  const folded = foldLine('SUMMARY:' + 'ä'.repeat(60));
  for (const line of folded.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75);
  assert.equal(folded.replace(/\r\n /g, ''), 'SUMMARY:' + 'ä'.repeat(60));
});
