// Daily wall-clock boundaries use the host machine's local timezone. Calendar
// arithmetic (not +24 hours) preserves the chosen hour across DST transitions.
export function isDailyTime(value) {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function nextDailyAt(value, now = Date.now()) {
  if (!isDailyTime(value) || !Number.isFinite(now)) return 0;
  const [hour, minute] = value.split(':').map(Number);
  const date = new Date(now);
  date.setHours(hour, minute, 0, 0);
  if (date.getTime() <= now) {
    date.setDate(date.getDate() + 1);
    date.setHours(hour, minute, 0, 0);
  }
  return date.getTime();
}
