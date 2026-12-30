import assert from 'node:assert/strict';
import test from 'node:test';
import process from 'node:process';
import { readFileSync } from 'node:fs';

const response = () => ({ status(code) { this.code=code; return this; }, json(data) { this.data=data; } });

test('new requests and legacy pending bookings agree with confirmation and reminder (offline)', async t => {
  let booking;
  const sent=[], queried=[];
  const query = async (sql, args=[]) => {
    queried.push(sql);
    if (sql.includes('INSERT INTO bookings')) {
      booking = {id:7, status:'pending', guest_name:args[0],guest_email:args[1],check_in:args[2],check_out:args[3],
        adults:args[4],grandchildren_over21:args[5],children_16plus:args[6],students:args[7],
        family_member:args[8],cancel_token:'fixture',total_paid:args[10],breakdown:JSON.parse(args[11])};
      return {rows:[booking]};
    }
    if (sql.includes('FROM rates')) throw new Error('No rates lookup needed for entirely 2027 booking');
    if (sql.includes('FOR UPDATE')) return {rows:[booking]};
    if (sql.includes('UPDATE bookings')) {
      booking.status=args[0];
      if (sql.includes('total_paid=')) [booking.total_paid,booking.breakdown]=args.slice(1,3);
      return {rows:[booking]};
    }
    if (sql.includes('INSERT INTO approvals')) return {rows:[{id:1}]};
    if (['BEGIN','COMMIT','ROLLBACK'].includes(sql)) return {rows:[]};
    throw new Error('Unexpected SQL');
  };
  t.mock.module('pg', {namedExports:{Pool:class {
    query=query;
    async connect(){return {query,release(){}};}
  }}});
  t.mock.module('resend', {namedExports:{Resend:class {
    emails={send:async message=>{sent.push(message);return {data:{id:1}};}};
  }}});
  t.mock.module('@supabase/supabase-js',{namedExports:{createClient:()=>({
    from(table){
      const filters={};
      assert.ok(['bookings','users'].includes(table));
      return {
        select(){return this;},eq(key,value){filters[key]=value;return this;},
        single(){return {data:booking};},
        then(resolve){return resolve({data:table==='bookings' &&
          Object.entries(filters).every(([key,value])=>booking?.[key]===value) ? [booking] : []});},
      };
    },
  })}});
  const {default:submit}=await import('../api/bookings.js');
  const {default:approve}=await import('../api/approvals.js');
  const {default:confirm}=await import('../api/send-booking-status.js');
  const {default:cron}=await import('../api/daily-tasks.js');
  process.env.NEXT_PUBLIC_SITE_URL='https://fixture.invalid';
  process.env.CRON_SECRET='fixture';
  t.mock.method(globalThis,'fetch',async (url,req)=>{
    if (url.endsWith('/api/notify-approvers')) return {ok:true};
    assert.ok(url.endsWith('/api/send-booking-status'));
    const res=response();
    await confirm({method:'POST',body:JSON.parse(req.body)},res);
    assert.equal(res.code,200);
    return {ok:true};
  });
  const body={guest_name:'Fixture Guest',guest_email:'guest@example.invalid',check_in:'2027-09-30',
    check_out:'2027-10-02',family_member:true};
  const missing=response();
  await submit({method:'POST',body},missing);
  assert.equal(missing.code,400);
  const request=response();
  await submit({method:'POST',body:{...body,guests_aged_5_plus:8,total_paid:1,breakdown:{cleaning:0}}},request);
  assert.deepEqual(request.data,{success:true,booking:{id:7}});
  assert.equal(booking.total_paid,250);
  assert.equal(booking.breakdown.band,'4+');
  // Represent an existing request saved before the tariff, with no new count.
  Object.assign(booking,{adults:2,grandchildren_over21:1,children_16plus:1,students:4,total_paid:99,breakdown:{cleaning:40}});
  const approval=response();
  await approve({method:'POST',body:{booking_id:7,user_id:'staff',action:'approved'}},approval);
  assert.equal(approval.code,200);
  assert.equal(booking.breakdown.guestsAged5Plus,8);
  assert.equal(booking.total_paid,250);
  assert.equal(booking.breakdown.cleaning,100);
  assert.equal(sent[0].subject,'Your Cornerstones Booking Confirmation');
  assert.equal(queried.filter(sql=>sql.includes('UPDATE bookings')).length,1);
  for (const text of ['Total Balance','Please transfer payment at least two weeks before your visit:','Keys are in a key-safe']) {
    assert.ok(sent[0].html.includes(text), text);
  }
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2027-09-23T09:00:00Z')});
  const reminder=response();
  await cron({query:{},headers:{authorization:'Bearer fixture'}},reminder);
  assert.equal(reminder.code,200);
  assert.equal(sent.length,2);
  for (const email of sent) {
    assert.doesNotMatch(email.html, /total cost is calculated based on|add or subtract their costs/i);
    assert.match(email.html,/Peak: 1 × £90\/night/);
    assert.match(email.html,/Off-peak: 1 × £60\/night/);
    assert.match(email.html,/Cleaning charge: £100/);
    assert.match(email.html,/Total for 2 nights: £250/);
  }
  const before=queried.length;
  await confirm({method:'POST',body:{bookingId:7,status:'approved'}},response());
  assert.equal(queried.length,before,'re-sending must not write or reprice');
});

test('the public form retains the existing availability query and does not show pricing',()=>{
  const form=readFileSync(new URL('../src/components/BookingForm.jsx',import.meta.url),'utf8');
  assert.match(form,/\.from\("booking_availability"\)/);
  assert.match(form,/isFamily \? "Family" : "Non-family"/);
  assert.doesNotMatch(form,/£|booking-pricing|estimated total|cleaning fee|rate per night|estimate_only/i);
});
