import { formatGBP, pricingDetails } from '../src/lib/bookingPricing.js';

export function bookingPricingEmail(booking) {
  const { nights, total, lines, cleaning } = pricingDetails(booking);
  return `
    <ul style="margin-left:20px; color:#333;">
      ${lines.map(line => `<li>${line.label}: ${line.calculation} = ${formatGBP(line.total)}</li>`).join('')}
      ${cleaning == null ? '' : `<li>Cleaning charge: ${formatGBP(cleaning)}</li>`}
      <li style="margin-top:10px; list-style:none;"><strong>${total == null
        ? 'Please contact us to confirm your booking total.'
        : `Total for ${nights} ${nights === 1 ? 'night' : 'nights'}: ${formatGBP(total)}`}</strong></li>
    </ul>
  `;
}
