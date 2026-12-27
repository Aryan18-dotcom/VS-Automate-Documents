function todayInTimezone(timezone = process.env.APP_TIMEZONE || 'Asia/Kolkata', now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function daysBetween(date, referenceDate) {
  const toUtc = (value) => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    return date.getTime();
  };
  return Math.round((toUtc(date) - toUtc(referenceDate)) / 86400000);
}

module.exports = { todayInTimezone, daysBetween };
