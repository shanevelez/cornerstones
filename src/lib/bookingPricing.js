export const LAST_AVAILABLE_NIGHT = '2027-12-31';
export const TARIFF_START = '2027-01-01';
export const TARIFF_VERSION = '2027-occupancy';
export const CLEANING_FEE = 100;
export const OCCUPANCY_BANDS = [
  { min: 1, max: 3, label: '1–3' },
  { min: 4, label: '4+' },
];
export const SEASONS = [
  { id: 'peak', label: 'Peak', months: 'April–September', family: [60, 90], standard: [120, 160] },
  { id: 'offPeak', label: 'Off-peak', months: 'October–March', family: [50, 60], standard: [85, 105] },
];

const DAY = 86400000;
const GBP = new Intl.NumberFormat('en-GB', {
  style: 'currency', currency: 'GBP', trailingZeroDisplay: 'stripIfInteger',
});
export const formatGBP = amount => amount == null ? 'Not recorded' : GBP.format(amount);
const legacyFields = ['adults', 'grandchildren_over21', 'children_16plus', 'students'];

export class BookingPricingError extends Error {}

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
}

export function bookingNights(checkIn, checkOut) {
  const nights = (calendarDate(checkOut) - calendarDate(checkIn)) / DAY;
  if (!Number.isInteger(nights) || nights < 1) {
    throw new BookingPricingError('Check-out must be after check-in.');
  }
  return nights;
}

export const usesOccupancyTariff = checkIn => typeof checkIn === 'string' && checkIn >= TARIFF_START && checkIn <= LAST_AVAILABLE_NIGHT;
export const includes2027 = (start, end) => start <= LAST_AVAILABLE_NIGHT && end > TARIFF_START;
export const legacyGuestCount = booking => legacyFields.reduce((sum, field) => sum + Number(booking[field] ?? 0), 0);
export const hasOccupancySnapshot = booking => booking.breakdown?.version === TARIFF_VERSION;
export const guestsAged5Plus = booking => hasOccupancySnapshot(booking)
  ? booking.breakdown.guestsAged5Plus : legacyGuestCount(booking);

export function seasonForMonth(month) {
  return month >= 4 && month <= 9 ? SEASONS[0] : SEASONS[1];
}

export const validGuestCount = count => Number.isSafeInteger(count) && count >= OCCUPANCY_BANDS[0].min;

export function quoteBooking(booking, legacyRates = []) {
  const { check_in, check_out, family_member } = booking;
  const nights = bookingNights(check_in, check_out);
  const family = family_member === true;

  if (includes2027(check_in, check_out)) {
    if (check_out > '2028-01-01') throw new BookingPricingError('Dates after 2027 are not covered by this tariff.');
    const guests = booking.guests_aged_5_plus ?? guestsAged5Plus(booking);
    if (!validGuestCount(guests)) {
      throw new BookingPricingError('Enter a positive whole number for guests aged 5 or over.');
    }
    const bandIndex = guests >= OCCUPANCY_BANDS[1].min ? 1 : 0;
    const charges = new Map();
    const start = Math.max(calendarDate(check_in), calendarDate(TARIFF_START));
    const modernNights = (calendarDate(check_out) - start) / DAY;
    for (let index = 0; index < modernNights; index++) {
      const season = seasonForMonth(new Date(start + index * DAY).getUTCMonth() + 1);
      const rate = season[family ? 'family' : 'standard'][bandIndex];
      const charge = charges.get(season.id) ?? { season: season.id, label: season.label, rate, nights: 0, total: 0 };
      charge.nights++;
      charge.total += rate;
      charges.set(season.id, charge);
    }
    const lines = [...charges.values()];
    let legacy;
    if (check_in < TARIFF_START) {
      if (guests < legacyGuestCount(booking)) throw new BookingPricingError('The age-5+ total must include everyone entered in the legacy categories.');
      const portion = quoteBooking({ ...booking, check_out: TARIFF_START }, legacyRates);
      const { cleaning, ...items } = portion.breakdown;
      legacy = items;
      const total = portion.total_paid - cleaning;
      const count = nights - modernNights;
      lines.unshift({ season: 'legacy', label: '2026 accommodation', nights: count, rate: total / count, total });
    }
    const accommodation = lines.reduce((sum, line) => sum + line.total, 0);
    return {
      total_paid: accommodation + CLEANING_FEE,
      breakdown: {
        version: TARIFF_VERSION, guestsAged5Plus: guests, band: OCCUPANCY_BANDS[bandIndex].label,
        family, nights, lines, ...(legacy ? { legacy } : {}), accommodation, cleaning: CLEANING_FEE,
      },
    };
  }

  for (const field of legacyFields) {
    const count = booking[field] ?? 0;
    if (!Number.isSafeInteger(count) || count < 0) throw new BookingPricingError('Legacy guest counts must be non-negative whole numbers.');
  }
  const rates = { adult: family ? 32 : 40, grandchild_over21: family ? 25 : 40, young_person: 12, cleaning: 40 };
  for (const row of legacyRates) {
    if (row.is_family === family && row.start_date <= check_in && (!row.end_date || row.end_date >= check_in)) {
      rates[row.guest_type] = Number(row.rate_per_night);
    }
  }
  const charge = (count, rate) => ({ count, rate, total: count * rate * nights });
  const breakdown = {
    cleaning: rates.cleaning,
    adults: charge(Number(booking.adults ?? 0), rates.adult),
    grandchildren: charge(Number(booking.grandchildren_over21 ?? 0), rates.grandchild_over21),
    young: charge(Number(booking.children_16plus ?? 0) + Number(booking.students ?? 0), rates.young_person),
  };
  return {
    total_paid: breakdown.adults.total + breakdown.grandchildren.total + breakdown.young.total + breakdown.cleaning,
    breakdown,
  };
}

export function pricingDetails(booking) {
  const nights = bookingNights(booking.check_in, booking.check_out);
  const breakdown = booking.breakdown;
  const total = booking.total_paid == null ? null : Number(booking.total_paid);
  if (hasOccupancySnapshot(booking)) {
    return {
      nights, total, cleaning: breakdown.cleaning,
      summary: `${breakdown.family ? 'Family' : 'Non-family'} · ${breakdown.guestsAged5Plus} aged 5+ · ${breakdown.band} guest band`,
      lines: breakdown.lines.map(line => ({
        ...line, calculation: `${line.nights} × ${formatGBP(line.rate)}/night`,
      })),
    };
  }
  const lines = [
    ['Adults', breakdown?.adults],
    ['Grandchildren 21+', breakdown?.grandchildren],
    ['16+ / Students', breakdown?.young],
  ].filter(([, line]) => line?.count > 0).map(([label, line]) => ({
    ...line, label, calculation: `${line.count} × ${formatGBP(line.rate)} × ${nights} nights`,
  }));
  return { nights, total, cleaning: breakdown?.cleaning ?? null, lines };
}

export function cleaningCharge(booking) {
  return booking.breakdown?.cleaning == null ? null : Number(booking.breakdown.cleaning);
}

export function accommodationCharge(booking) {
  if (hasOccupancySnapshot(booking)) return booking.breakdown.accommodation;
  const cleaning = cleaningCharge(booking);
  if (booking.total_paid != null && cleaning != null) return Number(booking.total_paid) - cleaning;
  const items = ['adults', 'grandchildren', 'young'].map(k => booking.breakdown?.[k]?.total);
  return items.every(n => n != null) ? items.reduce((sum, n) => sum + Number(n), 0) : null;
}

export function nightlyAccommodationRate(booking, date) {
  if (!hasOccupancySnapshot(booking)) return null;
  const season = date < TARIFF_START ? 'legacy' : seasonForMonth(Number(date.slice(5,7))).id;
  return booking.breakdown.lines.find(line => line.season === season)?.rate ?? null;
}
