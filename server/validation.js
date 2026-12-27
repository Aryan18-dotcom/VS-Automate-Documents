const DOCUMENT_TYPES = [
  'Insurance',
  'PUC',
  'Fitness Certificate',
  'Permit',
  'Road Tax',
  'Registration / RC',
  'National Permit',
  'Other'
];

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12) return false;
  const lastDay = new Date(0);
  lastDay.setUTCFullYear(year, month, 0);
  const daysInMonth = lastDay.getUTCDate();
  return day >= 1 && day <= daysInMonth;
}

function parseExpiryDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`;
  }

  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return parseExpiryDate(date);
  }

  if (typeof value !== 'string') return null;
  const date = value.trim();
  let iso = date;
  const dayFirst = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(date);
  if (dayFirst) iso = `${dayFirst[3]}-${dayFirst[2]}-${dayFirst[1]}`;
  return isValidIsoDate(iso) ? iso : null;
}

function normalizePhone(value) {
  if (typeof value !== 'string' || !/^\+?[\d\s().-]+$/.test(value.trim())) return null;
  let digits = value.replace(/\D/g, '');
  if (value.trim().startsWith('+91') && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^(?!0{10})\d{10}$/.test(digits) ? digits : null;
}

function normalizeRegistration(value) {
  if (typeof value !== 'string') return null;
  const registration = value.trim().toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z0-9]{4,15}$/.test(registration) ? registration : null;
}

function normalizeDocumentType(value) {
  if (typeof value !== 'string') return null;
  return DOCUMENT_TYPES.find((type) => type.toLowerCase() === value.trim().toLowerCase()) || null;
}

function isValidEmail(value) {
  return !value || (typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()));
}

module.exports = {
  DOCUMENT_TYPES,
  isValidIsoDate,
  isValidEmail,
  normalizeDocumentType,
  normalizePhone,
  normalizeRegistration,
  parseExpiryDate
};
