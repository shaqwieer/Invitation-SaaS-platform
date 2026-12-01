/**
 * A single-event iCalendar file with reminders («تذكير بالمناسبة»).
 *
 * Hand-built rather than a dependency: one VEVENT with two VALARMs is a few
 * lines, and every rule that matters is below — CRLF line ends, escaped text,
 * and lines folded at 75 octets without splitting an Arabic letter in half.
 */

export interface CalendarEvent {
  uid: string;
  title: string;
  startsAt: Date;
  endsAt: Date | null;
  location: string | null;
  url: string;
}

/** 20261120T173000Z — UTC, so the calendar app converts to the guest's own zone. */
function stamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

/** RFC 5545 §3.3.11: backslash, semicolon, comma and newline are escaped. */
function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/**
 * Fold a content line at 75 octets (RFC 5545 §3.1).
 *
 * Counted in UTF-8 bytes, not characters: an Arabic letter is two bytes, and a
 * fold that lands between them produces a line some calendar apps reject.
 */
function fold(line: string): string {
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  // Continuation lines start with a space, which itself counts toward 75.
  let limit = 75;

  for (const char of line) {
    const size = Buffer.byteLength(char, 'utf8');
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
      limit = 74;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);

  return parts.join('\r\n ');
}

export function buildIcs(event: CalendarEvent, now = new Date()): string {
  // An event with no end gets three hours, the same default the Google
  // Calendar link on the invitation uses.
  const endsAt = event.endsAt ?? new Date(event.startsAt.getTime() + 3 * 3600_000);
  const title = escapeText(event.title);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Yahla//Invitation//AR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(event.startsAt)}`,
    `DTEND:${stamp(endsAt)}`,
    `SUMMARY:${title}`,
    ...(event.location ? [`LOCATION:${escapeText(event.location)}`] : []),
    `DESCRIPTION:${escapeText(event.url)}`,
    `URL:${event.url}`,
    // The day before, to plan; three hours before, to leave.
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${title}`,
    'TRIGGER:-P1D',
    'END:VALARM',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${title}`,
    'TRIGGER:-PT3H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.map(fold).join('\r\n')}\r\n`;
}
