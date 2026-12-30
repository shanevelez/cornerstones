import { bookingPriceForSave } from '../lib/bookingPriceForSave.js';
import { BookingPricingError, includes2027, usesOccupancyTariff, validGuestCount } from '../src/lib/bookingPricing.js';
import { Pool } from 'pg';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

let pool;

function getPool() {
  if (!pool) {
    const certPath = path.join(process.cwd(), 'certs', 'prod-ca-2021.crt');
    const caCert = fs.readFileSync(certPath).toString();

    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: {
        rejectUnauthorized: true,
        ca: caCert,
      },
    });
  }
  return pool;
}

export default async function handler(req, res) {
  if (req.method === 'POST') {
    try {
      const {
        seniors,
        guest_name,
        guest_email,
        check_in,
        check_out,
        adults,
        grandchildren_over21,
        children_16plus,
        students,
        family_member,
        guests_aged_5_plus
      } = req.body;
      
      if (seniors) {
        return res.status(200).json({ success: true });
      }

      if (!guest_name || !guest_email || !check_in || !check_out) {
        return res.status(400).json({ error: 'Missing required fields.' });
      }

      const db = getPool();

      const isFamily = family_member === true;
      const modernOnly = usesOccupancyTariff(check_in);
      const numAdults = modernOnly ? 0 : adults ?? 0;
      const numGrandchildren = modernOnly ? 0 : grandchildren_over21 ?? 0;
      const numChildren16Plus = modernOnly ? 0 : children_16plus ?? 0;
      const numStudents = modernOnly ? 0 : students ?? 0;
      const modern = includes2027(check_in, check_out);
      if (modern && !validGuestCount(guests_aged_5_plus)) {
        return res.status(400).json({ error: 'Enter a positive whole number for guests aged 5 or over.' });
      }
      const { total_paid: computedTotalPaid, breakdown: computedBreakdown } = await bookingPriceForSave(db, {
        check_in, check_out, family_member: isFamily, guests_aged_5_plus: modern ? guests_aged_5_plus : undefined,
        adults: numAdults, grandchildren_over21: numGrandchildren, children_16plus: numChildren16Plus, students: numStudents,
      });

      const cancelToken = crypto.randomBytes(24).toString('hex');

      // 3. Inject calculated values right inside the standard insertion sequence
      const query = `
        INSERT INTO bookings (
          guest_name,
          guest_email,
          check_in,
          check_out,
          adults,
          grandchildren_over21,
          children_16plus,
          students,
          family_member,
          cancel_token,
          total_paid,
          breakdown
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        RETURNING *;
      `;

      const values = [
        guest_name,
        guest_email,
        check_in,
        check_out,
        numAdults,
        numGrandchildren,
        numChildren16Plus,
        numStudents,
        isFamily,
        cancelToken,
        computedTotalPaid,
        JSON.stringify(computedBreakdown) // Cast to string to safely insert into JSONB
      ];

      const { rows } = await db.query(query, values);
      const newBooking = rows[0];

      try {
        await fetch(`${process.env.NEXT_PUBLIC_SITE_URL}/api/notify-approvers`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookingId: newBooking.id,
            guest_name: newBooking.guest_name,
            check_in: newBooking.check_in,
            check_out: newBooking.check_out
          })
        });
      } catch (emailErr) {
        console.error('Email notification failed');
      }

      return res.status(200).json({ success: true, booking: { id: newBooking.id } });
    } catch (error) {
      if (error instanceof BookingPricingError) return res.status(400).json({ error: error.message });
      console.error('Insert error:', error);
      return res.status(500).json({ error: 'Failed to save booking.' });
    }
  }

  res.setHeader('Allow', ['POST']);
  res.status(405).end(`Method ${req.method} Not Allowed`);
}