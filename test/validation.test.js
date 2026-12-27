const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isValidIsoDate,
  normalizePhone,
  normalizeRegistration,
  parseExpiryDate
} = require('../server/validation');
const { daysBetween, todayInTimezone } = require('../server/dates');

test('calendar date validation rejects normalized and impossible dates', () => {
  assert.equal(isValidIsoDate('2028-02-29'), true);
  assert.equal(isValidIsoDate('2027-02-29'), false);
  assert.equal(isValidIsoDate('2027-02-30'), false);
  assert.equal(isValidIsoDate('2027-13-01'), false);
});

test('expiry date parsing accepts supported text and Excel serial date values', () => {
  assert.equal(parseExpiryDate('31-03-2027'), '2027-03-31');
  assert.equal(parseExpiryDate('2027-03-31'), '2027-03-31');
  assert.equal(parseExpiryDate('31/02/2027'), null);
  assert.equal(parseExpiryDate(46387), '2026-12-31');
});

test('phone and registration values are normalized without accepting malformed data', () => {
  assert.equal(normalizePhone('+91 98765-43210'), '9876543210');
  assert.equal(normalizePhone('079 1234567'), '0791234567');
  assert.equal(normalizePhone('12345'), null);
  assert.equal(normalizeRegistration('gj 05-ab 1234'), 'GJ05AB1234');
  assert.equal(normalizeRegistration('@@'), null);
});

test('date-only reminder calculations use the configured timezone', () => {
  assert.equal(todayInTimezone('Asia/Kolkata', new Date('2026-12-31T20:00:00.000Z')), '2027-01-01');
  assert.equal(daysBetween('2027-01-01', '2026-12-31'), 1);
});
