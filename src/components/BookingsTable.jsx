import { formatGBP, guestsAged5Plus, includes2027, quoteBooking, usesOccupancyTariff, hasOccupancySnapshot } from '../lib/bookingPricing.js';
import { useEffect, useState, useRef } from 'react';
import { supabase } from '../supabaseClient';
import BookingCalendar from './BookingCalendar';

// --- HELPERS ---
const dateOnly = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const sameDay = (a, b) =>
  a && b && dateOnly(a).getTime() === dateOnly(b).getTime();

// Physics check
const overlapsExceptEdges = (r, b) => {
  const start = dateOnly(r.from);
  const end = dateOnly(r.to);
  const bStart = dateOnly(b.from);
  const bEnd = dateOnly(b.to);
  
  const overlaps = start < bEnd && end > bStart;
  if (!overlaps) return false;
  if (sameDay(start, bEnd) || sameDay(end, bStart)) return false;
  return true;
};

const formatLocalYMD = (d) => {
    if (!d) return null;
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

function BookingsTable({ deepLinkId, setDeepLinkId, userRole }) {
  const [bookings, setBookings] = useState([]);
  const [filter, setFilter] = useState('pending');
  const [loading, setLoading] = useState(true);
  
  const [selected, setSelected] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [currentUserId, setCurrentUserId] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [cancelInput, setCancelInput] = useState('');
  
  // --- EDIT MODES ---
  const [editMode, setEditMode] = useState(null); // 'check_in', 'check_out', or 'guests'
  const [editRange, setEditRange] = useState({ from: undefined, to: undefined });
  const [blockedRanges, setBlockedRanges] = useState([]);
  const [dateError, setDateError] = useState(''); 

  // LOCAL STATES FOR VISITOR COUNTS EDITING
  const [editAge5Plus, setEditAge5Plus] = useState("");
  const [legacyRates, setLegacyRates] = useState(null);
  const [editAdults, setEditAdults] = useState(0);
  const [editGrandchildren, setEditGrandchildren] = useState(0);
  const [editChildren16Plus, setEditChildren16Plus] = useState(0);
  const [editStudents, setEditStudents] = useState(0);

  const hasOpenedFromDeepLink = useRef(false);
  const [familyOverride, setFamilyOverride] = useState(null);

  const modern = !!selected && includes2027(selected.check_in, selected.check_out);
  const legacy = !!selected && !usesOccupancyTariff(selected.check_in);
  const mixedPending = modern && legacy && selected.status === 'pending';

  useEffect(() => {
    if (mixedPending) supabase.from('rates').select('*').order('start_date').then(({ data }) => setLegacyRates(data));
  }, [mixedPending]);

  let displayedTotal = selected?.total_paid;
  if (modern && selected.status === 'pending') {
    try {
      displayedTotal = legacy && !legacyRates ? null : quoteBooking({
        ...selected, family_member: familyOverride ?? selected.family_member,
      }, legacyRates ?? []).total_paid;
    } catch { displayedTotal = null; }
  }

  // 1. Fetch User
  useEffect(() => {
    const getUser = async () => {
      const { data } = await supabase.auth.getUser();
      if (data?.user) setCurrentUserId(data.user.id);
    };
    getUser();
  }, []);

  // 2. Fetch Bookings List
  useEffect(() => {
    const fetchBookings = async () => {
      setLoading(true);
      const { data, error } = await supabase
        .from('bookings')
        .select('*')
        .eq('status', filter)
        .order('check_in', { ascending: true });

      if (error) console.error(error);
      else setBookings(data || []);
      setLoading(false);
    };
    fetchBookings();
  }, [filter]);

  // 3. Deep Link Handler
  useEffect(() => {
    if (!deepLinkId || hasOpenedFromDeepLink.current || bookings.length === 0) return;
    const match = bookings.find((b) => b.id === Number(deepLinkId));
    if (match) {
      handleSelectBooking(match);
      hasOpenedFromDeepLink.current = true;
      if (typeof setDeepLinkId === 'function') setDeepLinkId(null);
      const newUrl = new URL(window.location);
      newUrl.searchParams.delete('booking');
      window.history.replaceState({}, '', newUrl);
    }
  }, [deepLinkId, bookings, setDeepLinkId]);

  const handleSelectBooking = (booking) => {
    setSelected(booking);
    setFamilyOverride(booking.family_member);
    setShowCancel(false);
    setCancelInput('');
    setEditMode(null);
    setDateError('');
    setEditRange({
        from: new Date(booking.check_in),
        to: new Date(booking.check_out)
    });
    
    setEditAdults(booking.adults || 0);
    setEditGrandchildren(booking.grandchildren_over21 || 0);
    setEditChildren16Plus(booking.children_16plus || 0);
    setEditStudents(booking.students || 0);
  };

  // 4. Calculate Blocked Dates
  useEffect(() => {
    if (!selected) return;
    const fetchBlockedDates = async () => {
        const { data, error } = await supabase
            .from('bookings')
            .select('id, check_in, check_out')
            .eq('status', 'approved');

        if (!error && data) {
            const others = data.filter(b => b.id !== selected.id);
            const mapped = others.map(b => ({
                from: new Date(b.check_in),
                to: new Date(b.check_out)
            }));
            setBlockedRanges(mapped);
        }
    };
    fetchBlockedDates();
  }, [selected]);

  // 5. Load Cancel Reason
  useEffect(() => {
    const loadReason = async () => {
      if (selected?.status === 'cancelled') {
        const { data } = await supabase
          .from('cancellations')
          .select('reason')
          .eq('booking_id', selected.id)
          .single();
        if (data) setCancelReason(data.reason);
        else setCancelReason('No reason recorded.');
      } else setCancelReason('');
    };
    loadReason();
  }, [selected]);

  const startEditing = (mode) => {
      setEditMode(mode);
      setDateError('');
      setEditRange({
          from: new Date(selected.check_in + 'T12:00:00'),
          to: new Date(selected.check_out + 'T12:00:00')
      });
      if (mode === 'guests') {
          setEditAge5Plus(String(guestsAged5Plus(selected)));
          setEditAdults(selected.adults || 0);
          setEditGrandchildren(selected.grandchildren_over21 || 0);
          setEditChildren16Plus(selected.children_16plus || 0);
          setEditStudents(selected.students || 0);
      }
  };

  const handleSingleDateSelect = (range, selectedDay) => {
      const clickDate = selectedDay;
      if (!clickDate) return; 

      let proposedRange = { from: undefined, to: undefined };

      if (editMode === 'check_in') {
          proposedRange = { from: clickDate, to: new Date(selected.check_out + 'T12:00:00') };
      } else if (editMode === 'check_out') {
          proposedRange = { from: new Date(selected.check_in + 'T12:00:00'), to: clickDate };
      }

      if (proposedRange.from >= proposedRange.to) {
          setEditRange(proposedRange); 
          setDateError(editMode === 'check_in' 
              ? "Check-in must be before Check-out." 
              : "Check-out must be after Check-in.");
          return;
      }

      const illegal = blockedRanges.some((b) => overlapsExceptEdges(proposedRange, b));
      if (illegal) {
          setEditRange(proposedRange);
          setDateError("Overlap detected with another booking.");
          return;
      }

      setDateError('');
      setEditRange(proposedRange);
  };

  // RECALCULATE REVENUE METRICS BASED ON RATES TABLE SOURCING
  const saveBookingModifications = async (type) => {
      setActionLoading(true);

      const targetFrom = type === 'dates' ? editRange.from : new Date(selected.check_in + 'T12:00:00');
      const targetTo = type === 'dates' ? editRange.to : new Date(selected.check_out + 'T12:00:00');
      
      const checkInStr = formatLocalYMD(targetFrom);
      const checkOutStr = formatLocalYMD(targetTo);

      const currentAdults = type === 'guests' ? editAdults : (selected.adults || 0);
      const currentGrandchildren = type === 'guests' ? editGrandchildren : (selected.grandchildren_over21 || 0);
      const currentChildren16Plus = type === 'guests' ? editChildren16Plus : (selected.children_16plus || 0);
      const currentStudents = type === 'guests' ? editStudents : (selected.students || 0);

      try {
        const targetModern = includes2027(checkInStr, checkOutStr);
        const targetLegacy = !usesOccupancyTariff(checkInStr);
        if (type === 'dates' && targetLegacy && hasOccupancySnapshot(selected) && !legacy) {
          throw new Error('A stay moved into 2026 needs legacy guest counts. Please make a new request for those dates.');
        }
        if (type === 'dates' && targetModern && !modern) {
          throw new Error('A stay moved into 2027 needs the age-5+ count. Please make a new request for those dates.');
        }
        let rateRecords = [];
        if (targetLegacy) {
          const { data, error } = await supabase.from('rates').select('*').eq('is_family', selected.family_member).order('start_date');
          if (error || !data) throw new Error('Could not pull active configuration records.');
          rateRecords = data;
        }
        const updatePayload = quoteBooking({
          ...selected, check_in: checkInStr, check_out: checkOutStr,
          adults: currentAdults, grandchildren_over21: currentGrandchildren,
          children_16plus: currentChildren16Plus, students: currentStudents,
          guests_aged_5_plus: targetModern && type === 'guests' ? Number(editAge5Plus) : undefined,
        }, rateRecords);
        const newGrandTotalPaid = updatePayload.total_paid;

        const auditChanges = {};

        if (type === 'dates') {
          updatePayload.check_in = checkInStr;
          updatePayload.check_out = checkOutStr;

          auditChanges.before = { check_in: selected.check_in, check_out: selected.check_out, total_paid: selected.total_paid };
          auditChanges.after = { check_in: checkInStr, check_out: checkOutStr, total_paid: newGrandTotalPaid };
        } else if (type === 'guests') {
          if (targetModern) {
            auditChanges.before = { guests_aged_5_plus: guestsAged5Plus(selected), total_paid: selected.total_paid };
            auditChanges.after = { guests_aged_5_plus: updatePayload.breakdown.guestsAged5Plus, total_paid: newGrandTotalPaid };
          }
          if (targetLegacy) {
          updatePayload.adults = currentAdults;
          updatePayload.grandchildren_over21 = currentGrandchildren;
          updatePayload.children_16plus = currentChildren16Plus;
          updatePayload.students = currentStudents;

          auditChanges.before = { 
            adults: selected.adults, 
            grandchildren_over21: selected.grandchildren_over21, 
            children_16plus: selected.children_16plus, 
            students: selected.students,
            total_paid: selected.total_paid
          };
          auditChanges.after = { 
            adults: currentAdults, 
            grandchildren_over21: currentGrandchildren, 
            children_16plus: currentChildren16Plus, 
            students: currentStudents,
            total_paid: newGrandTotalPaid
          };
          if (targetModern) {
            auditChanges.before.guests_aged_5_plus = guestsAged5Plus(selected);
            auditChanges.after.guests_aged_5_plus = updatePayload.breakdown.guestsAged5Plus;
          }
          }
        }

        // 4. Update row transaction statement
        const { error: updateError } = await supabase
          .from('bookings')
          .update(updatePayload)
          .eq('id', selected.id);

        if (updateError) throw updateError;

        // 5. Fire audit record insert statement
        if (currentUserId) {
          await supabase
            .from('audit_logs')
            .insert({
              booking_id: selected.id,
              user_id: currentUserId,
              action_type: type === 'dates' ? 'update_dates' : 'update_guests',
              changes: auditChanges
            });
        }

        setSelected(prev => ({
            ...prev,
            ...updatePayload,
            check_in: targetFrom.toISOString(),
            check_out: targetTo.toISOString()
        }));
        
        setEditMode(null);

        const updated = await supabase
          .from('bookings')
          .select('*')
          .eq('status', filter)
          .order('check_in', { ascending: true });
        if (!updated.error) setBookings(updated.data);

      } catch (err) {
        console.error(err);
        alert("Failed to save changes and log transaction history records.");
      } finally {
        setActionLoading(false);
      }
  };

  const handleApproval = async (action) => {
    setActionLoading(true);
    try {
      if (selected.status === 'pending' && familyOverride !== null && familyOverride !== selected.family_member) {
        await supabase.from('bookings').update({ family_member: familyOverride }).eq('id', selected.id);
      }
      if (!currentUserId) {
        alert('Missing approver ID.');
        setActionLoading(false);
        return;
      }
      const comment = document.getElementById('comment')?.value || '';
      const res = await fetch('/api/approvals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ booking_id: selected.id, user_id: currentUserId, action, comment }),
      });
      if (!res.ok) throw new Error();
      
      setSelected(null);
      const updated = await supabase.from('bookings').select('*').eq('status', filter).order('check_in', { ascending: true });
      if (!updated.error) setBookings(updated.data);
    } catch (err) {
      alert('Error recording approval.');
    } finally {
      setActionLoading(false);
    }
  };

  const confirmCancel = async () => {
    if (!selected || !cancelInput.trim()) return;
    setActionLoading(true);
    try {
      await supabase.from('bookings').update({ status: 'cancelled' }).eq('id', selected.id);
      await supabase.from('cancellations').insert({ booking_id: selected.id, reason: cancelInput.trim() });
      setSelected((prev) => (prev ? { ...prev, status: 'cancelled' } : prev));
      setCancelReason(cancelInput.trim());
      setShowCancel(false);
      setCancelInput('');
      const refreshed = await supabase.from('bookings').select('*').eq('status', filter).order('check_in', { ascending: true });
      if (!refreshed.error) setBookings(refreshed.data);
    } catch (err) {
      alert('Error cancelling.');
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <section className="mt-8">
      <h3 className="text-2xl font-heading text-primary mb-4">Bookings</h3>
      <div className="mb-6 flex gap-3">
        {['pending', 'approved', 'rejected', 'cancelled'].map((s) => (
          <button key={s} onClick={() => setFilter(s)} className={`px-4 py-2 rounded-md border ${filter === s ? 'bg-primary text-white' : 'bg-white text-gray-700'}`}>
            {s.charAt(0).toUpperCase() + s.slice(1)}
          </button>
        ))}
      </div>

      {loading ? <p>Loading...</p> : bookings.length === 0 ? <p>No {filter} bookings.</p> : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left border border-gray-200">
            <thead className="bg-gray-100 text-gray-700">
              <tr>
                <th className="px-4 py-2">Guest</th>
                <th className="px-4 py-2">Check-in</th>
                <th className="px-4 py-2">Check-out</th>
                <th className="px-4 py-2">Status</th>
              </tr>
            </thead>
            <tbody>
              {bookings.map((b) => (
                <tr key={b.id} onClick={() => handleSelectBooking(b)} className="hover:bg-yellow-50 cursor-pointer border-b">
                  <td className="px-4 py-2">{b.guest_name}</td>
                  <td className="px-4 py-2">{new Date(b.check_in).toLocaleDateString('en-GB')}</td>
                  <td className="px-4 py-2">{new Date(b.check_out).toLocaleDateString('en-GB')}</td>
                  <td className="px-4 py-2 capitalize">{b.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-2xl w-full max-w-xl overflow-y-auto max-h-[90vh] border border-gray-200 relative">
            {actionLoading && <div className="absolute inset-0 bg-white/50 flex items-center justify-center z-50"><div className="w-8 h-8 border-4 border-primary border-t-transparent rounded-full animate-spin" /></div>}
            
            <div className="flex justify-between items-center bg-primary text-white px-6 py-4">
              <h4 className="text-xl font-heading">Booking Details</h4>
              <button onClick={() => setSelected(null)} className="text-white text-2xl">×</button>
            </div>

            <div className="p-6 space-y-4 text-gray-800">
              <div className="flex justify-between font-semibold">
                <span>{selected.guest_name}</span>
                <span className="text-gray-500 font-normal">{selected.guest_email}</span>
              </div>

              {/* DATE VIEW / DATE EDIT BLOCK */}
              <div className="bg-gray-50 p-4 rounded-md border border-gray-200">
                {editMode !== 'check_in' && editMode !== 'check_out' ? (
                  <div className="space-y-2">
                    <div className="flex justify-between items-center">
                        <div className="flex gap-2">
                           <span className="font-semibold w-24">Check-in:</span>
                           <span>{new Date(selected.check_in + 'T12:00:00').toLocaleDateString('en-GB')}</span>
                        </div>
                        {['Admin', 'Approver'].includes(userRole) && selected.status !== 'cancelled' && (
                            <button onClick={() => startEditing('check_in')} className="text-sm text-blue-600 hover:underline">Edit</button>
                        )}
                    </div>
                    <div className="flex justify-between items-center">
                        <div className="flex gap-2">
                            <span className="font-semibold w-24">Check-out:</span>
                            <span>{new Date(selected.check_out + 'T12:00:00').toLocaleDateString('en-GB')}</span>
                        </div>
                        {['Admin', 'Approver'].includes(userRole) && selected.status !== 'cancelled' && (
                            <button onClick={() => startEditing('check_out')} className="text-sm text-blue-600 hover:underline">Edit</button>
                        )}
                    </div>
                    
                    {/* Guarded financial metric block restricted to Admin credentials */}
                    {userRole === 'Admin' && (
                      <div className="flex justify-between items-center pt-2 border-t border-gray-100 mt-2">
                          <span className="font-semibold text-sm text-gray-500">Current Computed Cost:</span>
                          <span className="font-mono font-bold text-gray-900">{formatGBP(displayedTotal)}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center">
                    <h5 className="font-bold text-gray-700 mb-2">
                        {editMode === 'check_in' ? 'Change Check-in Date' : 'Change Check-out Date'}
                    </h5>
                    
                    <div className="scale-90 origin-top">
                        <BookingCalendar 
                            allowFinalCheckout={editMode === "check_out"}
                            bookings={blockedRanges}
                            range={editRange} 
                            onChange={handleSingleDateSelect}
                            defaultMonth={new Date(selected.check_in + 'T12:00:00')}
                        />
                    </div>

                    {dateError && ( <p className="text-red-600 text-sm font-semibold mt-2 text-center">{dateError}</p> )}

                    <div className="flex gap-3 mt-4 w-full justify-center">
                        <button onClick={() => setEditMode(null)} className="px-4 py-2 text-sm bg-gray-300 rounded hover:bg-gray-400">Cancel</button>
                        <button onClick={() => saveBookingModifications('dates')} disabled={!!dateError} className={`px-4 py-2 text-sm rounded text-white ${!!dateError ? 'bg-blue-300' : 'bg-blue-600 hover:bg-blue-700'}`}>Save</button>
                    </div>
                  </div>
                )}
              </div>

              {/* STATS & OCCUPANTS INFORMATION SECTION */}
              <div className="border-t pt-3 mt-3">
                {editMode !== 'guests' ? (
                  <div className="relative">
                    {['Admin', 'Approver'].includes(userRole) && selected.status !== 'cancelled' && (
                      <button onClick={() => startEditing('guests')} className="absolute top-0 right-0 text-sm text-blue-600 hover:underline">Edit Occupants</button>
                    )}
                    {modern && <p><span className="font-semibold">Guests aged 5+:</span> {guestsAged5Plus(selected)}</p>}
                    {legacy && <>
                    <p><span className="font-semibold w-48 inline-block">Adults:</span> {selected.adults}</p>
                    <p><span className="font-semibold w-48 inline-block">Grandchildren over 21:</span> {selected.grandchildren_over21}</p>
                    <p><span className="font-semibold w-48 inline-block">Children 16 +:</span> {selected.children_16plus}</p>
                    <p><span className="font-semibold w-48 inline-block">Students:</span> {selected.students}</p>
                    </>}
                  </div>
                ) : (
                  <div className="bg-blue-50/40 p-4 rounded-md border border-blue-100 space-y-3">
                    <h5 className="font-bold text-primary text-sm uppercase tracking-wider">Modify Occupant Headcounts</h5>
                    
                    <div className="grid grid-cols-2 gap-4 items-center text-sm">
                      {modern && <>
                        <label htmlFor="edit-age-5-plus" className="font-semibold">Guests aged 5+:</label>
                        <input id="edit-age-5-plus" type="number" min="1" step="1" value={editAge5Plus}
                          onChange={e => setEditAge5Plus(e.target.value)} className="border p-1.5 bg-white rounded text-center w-20 shadow-sm" />
                      </>}
                      {legacy && <>
                      <label className="font-semibold">Adults:</label>
                      <input type="number" min="0" value={editAdults} onChange={(e) => setEditAdults(parseInt(e.target.value) || 0)} className="border p-1.5 bg-white rounded text-center w-20 shadow-sm" />

                      <label className="font-semibold">Grandchildren (21+):</label>
                      <input type="number" min="0" value={editGrandchildren} onChange={(e) => setEditGrandchildren(parseInt(e.target.value) || 0)} className="border p-1.5 bg-white rounded text-center w-20 shadow-sm" />

                      <label className="font-semibold">Children (16+):</label>
                      <input type="number" min="0" value={editChildren16Plus} onChange={(e) => setEditChildren16Plus(parseInt(e.target.value) || 0)} className="border p-1.5 bg-white rounded text-center w-20 shadow-sm" />

                      <label className="font-semibold">Students:</label>
                      <input type="number" min="0" value={editStudents} onChange={(e) => setEditStudents(parseInt(e.target.value) || 0)} className="border p-1.5 bg-white rounded text-center w-20 shadow-sm" />
                      </>}
                    </div>

                    <div className="flex gap-2 justify-end pt-2">
                      <button onClick={() => setEditMode(null)} className="px-3 py-1.5 text-xs bg-gray-300 rounded hover:bg-gray-400">Cancel</button>
                      <button onClick={() => saveBookingModifications('guests')} className="px-3 py-1.5 text-xs bg-primary text-white rounded hover:bg-yellow-600">Apply New Metrics</button>
                    </div>
                  </div>
                )}

                <div className="mt-3 pt-2 border-t border-gray-100">
                  {selected.status === 'pending' && ['Admin', 'Approver'].includes(userRole) ? (
                    <label className="flex items-center gap-2 mt-2">
                      <input type="checkbox" checked={!!familyOverride} onChange={(e) => setFamilyOverride(e.target.checked)} />
                      Family member
                    </label>
                  ) : (
                    <p><span className="font-semibold">Family member:</span> {selected.family_member ? 'Yes' : 'No'}</p>
                  )}
                </div>
              </div>

              <div className="border-t pt-3 mt-3 flex justify-between items-center">
                <p className="font-semibold">Status:</p>
                <span className={`px-3 py-1 rounded-full text-sm font-medium capitalize ${
                    selected.status === 'approved' ? 'bg-green-100 text-green-700' :
                    selected.status === 'rejected' ? 'bg-red-100 text-red-700' :
                    selected.status === 'cancelled' ? 'bg-gray-200 text-gray-800' : 'bg-yellow-100 text-yellow-700'
                  }`}>
                  {selected.status}
                </span>
              </div>

              {selected.status === 'cancelled' && (
                <div className="mt-4 border-t pt-3">
                  <p className="font-semibold text-red-700">Cancellation Reason:</p>
                  <p className="bg-gray-50 border rounded-md p-2">{cancelReason}</p>
                </div>
              )}

              {/* ACTION BUTTONS */}
              {!editMode && selected.status === 'pending' && (
                <div className="border-t pt-4">
                  <textarea id="comment" placeholder="Comments..." className="w-full border p-2 rounded mb-3" />
                  <div className="flex justify-end gap-2">
                     <button onClick={() => handleApproval('rejected')} className="bg-red-600 text-white px-3 py-1 rounded">Reject</button>
                     <button onClick={() => handleApproval('approved')} className="bg-green-600 text-white px-3 py-1 rounded">Approve</button>
                  </div>
                </div>
              )}
               
              {!editMode && selected.status === 'approved' && ['Admin', 'Approver'].includes(userRole) && (
                 <div className="border-t pt-4 flex justify-end">
                     <button onClick={() => setShowCancel(true)} className="text-red-600 hover:underline text-sm">Cancel Booking</button>
                 </div>
              )}
              
              {showCancel && (
                  <div className="bg-red-50 p-4 rounded mt-2">
                      <textarea value={cancelInput} onChange={(e) => setCancelInput(e.target.value)} placeholder="Reason..." className="w-full border p-2 rounded mb-2" />
                      <button onClick={confirmCancel} className="bg-red-600 text-white px-3 py-1 rounded w-full">Confirm Cancellation</button>
                  </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export default BookingsTable;