import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accommodationCharge, bookingNights, cleaningCharge, guestsAged5Plus,
  pricingDetails, quoteBooking,
} from '../src/lib/bookingPricing.js';
import { bookingPricingEmail } from '../lib/bookingPricingEmail.js';

const booking = {
  check_in: '2027-03-31', check_out: '2027-04-02', family_member: true, guests_aged_5_plus: 3,
};

test('all eight tariff cells and weekly reference prices', () => {
  const fixtures = [
    ['04-01', '04-08', true, 1, 60], ['07-01', '07-08', true, 7, 90],
    ['09-01', '09-08', false, 3, 120], ['04-01', '04-08', false, 4, 160],
    ['10-01', '10-08', true, 3, 50], ['03-01', '03-08', true, 4, 60],
    ['01-01', '01-08', false, 1, 85], ['12-01', '12-08', false, 7, 105],
  ];
  for (const [from, to, family, guests, rate] of fixtures) {
    const price = quoteBooking({
      check_in: '2027-' + from, check_out: '2027-' + to, family_member: family, guests_aged_5_plus: guests,
    });
    assert.equal(price.breakdown.lines[0].rate, rate);
    assert.equal(price.breakdown.accommodation, rate * 7);
    assert.equal(price.total_paid, rate * 7 + 100);
    if (guests >= 4) {
      for (const upperGuests of [7, 8, 12]) {
        const upper = quoteBooking({
          check_in: '2027-' + from, check_out: '2027-' + to, family_member: family, guests_aged_5_plus: upperGuests,
        });
        assert.equal(upper.breakdown.band, '4+');
        assert.equal(upper.breakdown.guestsAged5Plus, upperGuests);
        assert.equal(upper.total_paid, price.total_paid);
      }
    }
  }
});

test('both season boundaries split by occupied night, not checkout, with one cleaning fee', () => {
  assert.equal(quoteBooking(booking).total_paid, 210);
  assert.equal(quoteBooking({ ...booking, check_out: '2027-04-01' }).total_paid, 150);
  const autumn = quoteBooking({ ...booking, check_in: '2027-09-30', check_out: '2027-10-02' });
  assert.deepEqual(autumn.breakdown.lines.map(line => [line.label, line.nights, line.rate]), [
    ['Peak', 1, 60], ['Off-peak', 1, 50],
  ]);
  assert.equal(autumn.total_paid, 210);
});

test('pending legacy requests use their existing counts and do not use their old quote', () => {
  const oldPending = {
    check_in: booking.check_in, check_out: booking.check_out, family_member: true,
    adults: 1, grandchildren_over21: 1, children_16plus: 1, students: 1, total_paid: 99,
    breakdown: { cleaning: 40 },
  };
  const price = quoteBooking(oldPending);
  assert.equal(price.breakdown.guestsAged5Plus, 4);
  assert.equal(price.total_paid, 250);
  assert.equal(quoteBooking({ ...oldPending, ...price, family_member: false }).total_paid, 365);
  assert.equal(quoteBooking({ ...oldPending, ...price, guests_aged_5_plus: 3 }).total_paid, 210);
});

test('New Year splits legacy and occupancy nights; only £100 cleaning is billed', () => {
  const input = { check_in: '2026-12-31', check_out: '2027-01-02', family_member: true, adults: 2, students: 1 };
  const rate = { guest_type: 'adult', rate_per_night: '50', is_family: true, start_date: '2026-01-01', end_date: '2026-12-31' };
  assert.equal(quoteBooking(input, [rate]).total_paid, 262);
  assert.equal(quoteBooking(input).total_paid, 226);
  const mixed = quoteBooking({...input, guests_aged_5_plus:4}, [rate]);
  assert.equal(mixed.total_paid,272);
  assert.deepEqual(mixed.breakdown.lines.map(l => l.rate), [112,60]);
  assert.equal(quoteBooking({...input,check_out:'2027-01-01'},[rate]).total_paid,152);
});

test('invalid dates and guest counts fail validation; last night can be booked', () => {
  for (const guests of [0, -1, 2.5, '3', Infinity]) {
    assert.throws(() => quoteBooking({ ...booking, guests_aged_5_plus: guests }), /positive whole number/);
  }
  assert.throws(() => bookingNights('2027-02-29', '2027-03-01'), /Check-out/);
  assert.throws(() => bookingNights('2027-04-01', '2027-04-01'), /Check-out/);
});

test('calendar nights stay whole across UK clock changes', () => {
  assert.equal(bookingNights('2027-03-27', '2027-03-29'), 2);
  assert.equal(bookingNights('2027-10-30', '2027-11-01'), 2);
});

test('email, payment details and ledger agree on the saved snapshot', () => {
  const saved = { ...booking, ...quoteBooking(booking), booking_payments:{is_paid:false} };
  assert.equal(guestsAged5Plus(saved), 3);
  assert.equal(accommodationCharge(saved), 110);
  assert.equal(cleaningCharge(saved), 100);
  const details = pricingDetails(saved);
  assert.equal(details.total, 210);
  assert.equal(details.lines[0].calculation, '1 × £50/night');
  const email = bookingPricingEmail(saved);
  assert.match(email, /Off-peak: 1 × £50\/night/);
  assert.match(email, /Peak: 1 × £60\/night/);
  assert.match(email, /Cleaning charge: £100/);
  assert.match(email, /Total for 2 nights: £210/);
  assert.doesNotMatch(email, /Students|Grandchildren/);
});

test('older records use their actual stored price and do not invent a breakdown', () => {
  const old = { check_in: '2026-12-21', check_out: '2026-12-22', total_paid: '123.50', booking_payments:[{is_paid:false}] };
  const email = bookingPricingEmail(old);
  assert.match(email, /£123.50/);
  assert.doesNotMatch(email, /£40|£100|Cleaning/);
});
