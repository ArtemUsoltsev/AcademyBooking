// Блок C1, C3–C5: матриця переходів і одночасні дії. База в пам'яті. Запуск: node --no-warnings c-states.mjs (з теки server)
const R = 'file:///C:/Claude/AcademyBooking/server/';
const { freshDb, actor, admin, at, slot } = await import(R + 'test/helpers.ts');
const B = await import(R + 'src/domain/bookings.ts');
const S = await import(R + 'src/domain/services.ts');
const { tick } = await import(R + 'src/domain/jobs.ts');
const { clock, kyiv } = await import(R + 'src/domain/time.ts');
const D = '2027-01-20', LATER = '2027-01-21';
const TABLES = ['bookings', 'booking_slots', 'service_requests', 'notifications', 'audit_log', 'booking_events', 'change_requests'];
const setup = (status) => {
  const db = freshDb(), hr = actor(db, 'u-hr-trading', 'customer'), a = admin(db);
  const id = B.createBooking(db, hr, { title: 'Захід', event_format: 'Тренінг', participants: 20, slots: [slot('room-unity', D, '10:00', '17:00')], items: [{ service_item_id: 'si-lunch', quantity: 20, serve_at: at(D, '13:00') }] });
  if (status !== 'draft') B.submitBooking(db, hr, id, { acknowledge_warnings: true });
  if (status === 'tentative') B.holdBooking(db, a, id);
  if (['confirmed', 'completed'].includes(status)) B.approveBooking(db, a, id, { acknowledge_warnings: true });
  if (status === 'rejected') B.rejectBooking(db, a, id, 'ні');
  if (status === 'cancelled') B.cancelBooking(db, a, id, db.get('SELECT id FROM cancellation_reasons LIMIT 1').id);
  if (status === 'completed') { clock.set(at(LATER, '09:00')); tick(db); }
  const got = B.getBooking(db, id).status; if (got !== status) throw new Error(`${status} ≠ ${got}`);
  return { db, hr, a, id, reason: db.get('SELECT id FROM cancellation_reasons LIMIT 1').id };
};
const tables = (db) => db.all("SELECT name FROM sqlite_master WHERE type='table'").map((t) => t.name);
const dump = (db) => JSON.stringify(tables(db).map((t) => [t, db.all(`SELECT * FROM "${t}"`)]));
const ACT = {
  'надіслати': (c) => B.submitBooking(c.db, c.hr, c.id, { acknowledge_warnings: true }),
  'погодити': (c) => B.approveBooking(c.db, c.a, c.id, { acknowledge_warnings: true }),
  'відхилити': (c) => B.rejectBooking(c.db, c.a, c.id, 'причина'),
  'резерв': (c) => B.holdBooking(c.db, c.a, c.id),
  'продовжити': (c) => B.extendHold(c.db, c.a, c.id),
  'скасувати (замовник)': (c) => B.cancelBooking(c.db, c.hr, c.id, c.reason),
  'змінити час (замовник)': (c) => B.updateBooking(c.db, c.hr, c.id, { slots: [slot('room-unity', LATER, '10:00', '17:00')], acknowledge_warnings: true }),
  'змінити час (адмін)': (c) => B.updateBooking(c.db, c.a, c.id, { slots: [slot('room-unity', LATER, '10:00', '17:00')], acknowledge_warnings: true }),
  'запит на зміну': (c) => B.requestChange(c.db, c.hr, c.id, { participants: 25 }),
};
const st = ['draft', 'pending', 'tentative', 'confirmed', 'completed', 'rejected', 'cancelled'];
console.log('=== Матриця: статус × дія → новий статус (запити службам; лист кому) або код відмови'); let dirty = 0;
for (const [name, fn] of Object.entries(ACT)) { const row = [];
  for (const s of st) { const c = setup(s); const before = dump(c.db), n0 = c.db.get('SELECT COUNT(*) n FROM notifications').n;
    try { fn(c); const rq = c.db.all('SELECT status, COUNT(*) n FROM service_requests GROUP BY status').map((r) => r.status + ':' + r.n).join(',');
      const to = c.db.all(`SELECT DISTINCT user_id u, template t FROM notifications ORDER BY rowid LIMIT -1 OFFSET ${n0}`).map((x) => x.t + '>' + x.u);
      row.push(`${s} → ${B.getBooking(c.db, c.id).status} [${rq}] ${to.join(' ')}`);
    } catch (e) { const same = dump(c.db) === before; if (!same) dirty++; row.push(`${s} ✗ ${e.status ?? '???'} ${e.code ?? e.message}${same ? '' : ' БАЗА ЗМІНИЛАСЬ'}`); } }
  console.log('\n' + name + '\n  ' + row.join('\n  ')); }
console.log('\nВідмови, що змінили базу:', dirty);
const t = (n, f) => { try { console.log('\n#', n, '\n  ', f()); } catch (e) { console.log('\n#', n, '\n   ВІДМОВА', e.status, e.code, e.message.slice(0, 140)); } };
t('резерв із датою в минулому', () => { const c = setup('pending'); B.holdBooking(c.db, c.a, c.id, at('2027-01-04', '18:00')); const r = tick(c.db); const b = B.getBooking(c.db, c.id); return `прийнято: ${b.status}, до ${kyiv(b.hold_until).toFormat('dd.MM')}, одразу прострочений: ${r.holds_expired}`; });
t('резерв після початку заходу', () => { const c = setup('pending'); B.holdBooking(c.db, c.a, c.id, at('2027-02-10', '18:00')); clock.set(at('2027-01-25', '09:00')); const r = tick(c.db); const b = B.getBooking(c.db, c.id); return `захід 20.01 минув, 25.01 статус ${b.status}, needs_review ${b.needs_review}, сигналів ${r.holds_expired}`; });
t('заявка на погодженні, захід минув', () => { const c = setup('pending'); clock.set(at('2027-02-01', '09:00')); tick(c.db); tick(c.db); return 'статус ' + B.getBooking(c.db, c.id).status; });
t('погодити заявку, захід якої минув', () => { const c = setup('pending'); clock.set(at('2027-02-01', '09:00')); B.approveBooking(c.db, c.a, c.id, { acknowledge_warnings: true }); return 'погоджено: ' + B.getBooking(c.db, c.id).status + ', запитів службам ' + c.db.get('SELECT COUNT(*) n FROM service_requests').n; });
t('скасувати підтверджену після заходу, до тіка', () => { const c = setup('confirmed'); clock.set(at(D, '18:00')); const r = B.cancelBooking(c.db, c.hr, c.id, c.reason); return `скасовано, пізнє: ${r.is_late}`; });
t('скасувати під час заходу', () => { const c = setup('confirmed'); clock.set(at(D, '12:00')); const r = B.cancelBooking(c.db, c.hr, c.id, c.reason); return `скасовано, пізнє: ${r.is_late}`; });
t('скасування «На погодженні» напередодні', () => { const c = setup('pending'); clock.set(at('2027-01-19', '16:00')); return 'пізнє: ' + B.cancelBooking(c.db, c.hr, c.id, c.reason).is_late; });
t('двоє погоджують', () => { const c = setup('pending'); ACT['погодити'](c); try { ACT['погодити'](c); return 'друге погодження пройшло'; } catch (e) { return `друге: ${e.status} ${e.code}; запитів ${c.db.get('SELECT COUNT(*) n FROM service_requests').n}`; } });
t('стара картка: адмін А переніс, адмін Б зберіг стару форму з назвою і старими слотами', () => { const c = setup('confirmed'); const old = [slot('room-unity', D, '10:00', '17:00')]; ACT['змінити час (адмін)'](c); B.updateBooking(c.db, c.a, c.id, { title: 'Нова назва', slots: old, acknowledge_warnings: true }); return 'час повернувся на ' + kyiv(B.getSlots(c.db, c.id)[0].start_at).toFormat('dd.MM') + ' без попередження'; });
t('замовник змінив заявку, поки адмін читав стару', () => { const c = setup('pending'); B.updateBooking(c.db, c.hr, c.id, { participants: 100, slots: [slot('room-big-idea', LATER, '10:00', '17:00')].map((s) => ({ ...s, room_id: c.db.get("SELECT id FROM rooms WHERE code='218'").id })), acknowledge_warnings: true }); const n = c.db.get("SELECT COUNT(*) n FROM notifications WHERE template='booking_changed'").n; ACT['погодити'](c); const b = B.getBooking(c.db, c.id); return `погоджено інше: ${b.participants} осіб, ${kyiv(B.getSlots(c.db, c.id)[0].start_at).toFormat('dd.MM')}; листів адміну про зміну: ${n}`; });
t('запит на зміну зі старими слотами після перенесення адміном', () => { const c = setup('confirmed'); const cr = B.requestChange(c.db, c.hr, c.id, { slots: [slot('room-unity', D, '09:00', '16:00')] }); B.updateBooking(c.db, c.a, c.id, { slots: [slot('room-unity', LATER, '10:00', '17:00')], acknowledge_warnings: true }); B.decideChange(c.db, c.a, cr, true); return 'після погодження зміни: ' + kyiv(B.getSlots(c.db, c.id)[0].start_at).toFormat('dd.MM HH:mm'); });
t('запит на зміну: погодження приховує попередження', () => { const c = setup('confirmed'); const cr = B.requestChange(c.db, c.hr, c.id, { participants: 200 }); B.decideChange(c.db, c.a, cr, true); return 'Unity на ' + B.getBooking(c.db, c.id).participants + ' осіб (місткість ' + c.db.get("SELECT capacity FROM rooms WHERE id='room-unity'").capacity + '), попередження адміну не показано'; });
t('запит на зміну скасованої заявки', () => { const c = setup('confirmed'); const cr = B.requestChange(c.db, c.hr, c.id, { participants: 25 }); B.cancelBooking(c.db, c.hr, c.id, c.reason); try { B.decideChange(c.db, c.a, cr, true); return 'погоджено'; } catch (e) { return `погодити: ${e.status} ${e.code}`; } });
t('служба: матриця', () => { const out = []; for (const s of ['planned', 'sent', 'accepted', 'problem', 'done', 'cancelled']) for (const act of ['accept', 'done', 'problem']) { const c = setup('confirmed'); clock.set(at(D, '11:00')); const r = c.db.get("SELECT r.id FROM service_requests r JOIN service_types t ON t.id=r.service_type_id WHERE t.code='catering'"); c.db.run('UPDATE service_requests SET status=$s WHERE id=$i', { s, i: r.id }); const p = actor(c.db, 'u-catering', 'provider'); try { S.providerAction(c.db, p, r.id, act, 'є проблема'); out.push(`${s}+${act}→${c.db.get('SELECT status FROM service_requests WHERE id=$i', { i: r.id }).status}`); } catch (e) { out.push(`${s}+${act}✗${e.status}`); } } return out.join('  '); });
t('подвійне подання', () => { const c = setup('draft'); ACT['надіслати'](c); try { ACT['надіслати'](c); return 'пройшло двічі'; } catch (e) { return `друге: ${e.status} ${e.code}, листів адміну ${c.db.get("SELECT COUNT(*) n FROM notifications WHERE template='booking_submitted' AND user_id='u-admin'").n}`; } });
t('подвійне замовлення постачальнику', () => { const c = setup('confirmed'); const r = c.db.get("SELECT r.id FROM service_requests r JOIN service_types t ON t.id=r.service_type_id WHERE t.code='catering'"); for (let i = 0; i < 2; i++) S.orderRequest(c.db, c.a, r.id, { channel: 'supplier', supplier_id: 'sup-smak' }); return 'листів постачальнику: ' + c.db.all("SELECT subject FROM notifications WHERE template='supplier_order'").map((x) => x.subject.slice(0, 30)).join(' | '); });
