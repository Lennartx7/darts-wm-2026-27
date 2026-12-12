// Copyright (c) 2026 Lennart (Lennartx7). Alle Rechte vorbehalten. Siehe LICENSE.
// iCalendar export (RFC 5545) with UTC times, so no VTIMEZONE block is needed.

const MATCH_MINUTES = { 5: 75, 7: 100, 9: 120, 11: 150, 13: 180 };

function utcStamp(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function escapeText(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

// Lines longer than 75 octets are folded with CRLF + space.
export function foldLine(line) {
  const bytes = new TextEncoder();
  const out = [];
  let current = '';
  for (const char of line) {
    const limit = out.length ? 74 : 75;
    if (bytes.encode(current + char).length > limit) {
      out.push(current);
      current = char;
    } else {
      current += char;
    }
  }
  out.push(current);
  return out.join('\r\n ');
}

export function buildCalendar(entries, now = new Date()) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Darts WM 2026-27//Spielplan//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Darts-WM 2026/27',
  ];
  for (const { match, title, description } of entries) {
    const end = new Date(match.start.getTime() + (MATCH_MINUTES[match.bestOf] || 90) * 60e3);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${match.id}@darts-wm-2026-27`,
      `DTSTAMP:${utcStamp(now)}`,
      `DTSTART:${utcStamp(match.start)}`,
      `DTEND:${utcStamp(end)}`,
      `SUMMARY:${escapeText(title)}`,
      `DESCRIPTION:${escapeText(description)}`,
      'LOCATION:Alexandra Palace\\, London',
      'BEGIN:VALARM',
      'TRIGGER:-PT30M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeText(title)}`,
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
