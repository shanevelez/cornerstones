import { quoteBooking, usesOccupancyTariff } from '../src/lib/bookingPricing.js';

export async function bookingPriceForSave(db, booking) {
  const rates = usesOccupancyTariff(booking.check_in) ? [] : (await db.query(
    `SELECT guest_type, rate_per_night, is_family, start_date::text, end_date::text
     FROM rates WHERE is_family = $1 AND start_date <= $2
     AND (end_date IS NULL OR end_date >= $2) ORDER BY start_date`,
    [booking.family_member === true, booking.check_in],
  )).rows;
  return quoteBooking(booking, rates);
}
