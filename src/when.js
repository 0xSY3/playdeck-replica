// Times as the owner reads them. The Sprite's clock is UTC; the owner's browser tells us their zone.

const UTC = 'UTC';

// An IANA zone name the runtime knows ("Asia/Kolkata"), or UTC.
export function zoneOf(value) {
  if (typeof value !== 'string' || !value || value.length > 64) return UTC;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    // Kept as given: the runtime would turn "Asia/Kolkata" back into its older name "Asia/Calcutta".
    return value;
  } catch (error) {
    if (error instanceof RangeError) return UTC; // an unknown zone name
    throw error;
  }
}

function offset(date, zone) {
  const part = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(date).find((p) => p.type === 'timeZoneName');
  return part?.value === 'GMT' ? 'UTC+00:00' : (part?.value ?? 'GMT').replace('GMT', 'UTC');
}

// For the model: the whole date in words, so "tomorrow" and "Friday" are counted from the owner's day, not the server's.
export function spelledOut(date, zone) {
  const z = zoneOf(zone);
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: z, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date).replace(',', '');
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: z, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
  return `${day}, ${clock} in ${z} (${offset(date, z)})`;
}

// For people: "Fri 28 Nov, 10:00".
export function friendly(iso, zone) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  return new Intl.DateTimeFormat('en-GB', { timeZone: zoneOf(zone), weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
}
