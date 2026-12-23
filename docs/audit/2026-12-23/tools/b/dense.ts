// node dense.ts <розкладів> <seed> — щільні розклади; незалежний оракул «чи вільно» проти check / submit / approve / alternatives / placement
import { B,R,P,T,M,freshDb,admin,customer,at,clock,attempt,occupancy,rng,atKyiv,kyivDate,addMinutes } from './lib.ts';
const N=+process.argv[2]||60,S0=+process.argv[3]||1,DAYS=(process.argv[4]??'2027-01-20,2027-01-21').split(',');
const AT:any={'room-218':['a1','a2','a3'],'room-218-1':['a1'],'room-218-2':['a2'],'room-218-3':['a3'],'room-unity':['u1','u2'],'room-unity-1':['u1'],'room-unity-2':['u2']};
const ROOMS=['room-218','room-218-1','room-218-2','room-218-3','room-unity','room-unity-1','room-unity-2','room-cinema','room-terrace','room-zen','room-zen','room-zen'];
const ms=Date.parse,HB=30*60000;
const st:any={schedules:0,requests:0,free:0,busy:0,altRooms:0,altTimes:0,altMeals:0,approvals:0,placements:0,placedMoves:0,mealFree:0,mealBusy:0},bad=new Map<string,any>();
const fail=(k:string,d:any,seed:number)=>{const b=bad.get(k);if(b)b.n++;else bad.set(k,{n:1,seed,d});};
const tm=(m:number)=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
function rows(db:any,ex?:string){return db.all(`SELECT s.room_id,s.start_at,s.end_at,COALESCE(s.participants,b.participants) p,b.id bid FROM booking_slots s JOIN bookings b ON b.id=s.booking_id WHERE b.status IN ('pending','tentative','confirmed') AND s.room_id IS NOT NULL`).filter((x:any)=>x.bid!==ex);}
function free(rs:any[],s:any,ppl:number){const f=ms(s.start_at),t=ms(s.end_at);
  if(s.room_id==='room-zen'){const z=rs.filter(x=>x.room_id==='room-zen');for(let m=f;m<t;m+=5*60000){const n=z.filter(x=>ms(x.start_at)<=m&&ms(x.end_at)>m);if(n.length>=3||n.reduce((q,x)=>q+x.p,0)+ppl>80)return false;}return ppl<=80;}
  return !rs.some(x=>x.room_id!=='room-zen'&&(AT[x.room_id]??[x.room_id]).some((a:string)=>(AT[s.room_id]??[s.room_id]).includes(a))&&ms(x.start_at)-HB<t+HB&&f-HB<ms(x.end_at)+HB);}
const t0=Date.now();
for(let seed=S0;seed<S0+N;seed++){if(Date.now()-t0>55000){console.log('time stop',seed);break;}
  const r=rng(seed),db=freshDb();clock.set(atKyiv(DAYS[0],'06:00'));clock.set(addMinutes(T.nowIso(),-5*1440));const ad=admin(db),hr=customer(db);st.schedules++;
  for(let i=0;i<30;i++){st.requests++;
    const d=r.pick(DAYS),s=r.int(84,216)*5,l=r.pick([30,55,60,90,120,240]);const room=r.pick(ROOMS);const S0={room_id:room,start_at:atKyiv(d,tm(s)),end_at:atKyiv(d,tm(s+l))};
    const ss=room==='room-terrace'?[S0,{...S0,room_id:'room-zen'}]:[S0];const ppl=r.int(5,45);
    const lunch=r.chance(.3)?[{service_item_id:'si-lunch',quantity:ppl,serve_at:S0.start_at}]:[];
    const zone=ppl<=20?'c':'z';const ml=db.all(`SELECT items_json,participants FROM bookings WHERE status IN ('pending','tentative','confirmed')`).flatMap((b:any)=>JSON.parse(b.items_json));
    const mealOk=!lunch.length||!ml.some((m:any)=>(m.quantity<=20?'c':'z')===zone&&ms(m.serve_at)<ms(S0.start_at)+75*60000&&ms(S0.start_at)<ms(m.serve_at)+75*60000);
    if(lunch.length)st[mealOk?'mealFree':'mealBusy']++;
    const rs=rows(db);const roomOk=ss.every(x=>free(rs,x,ppl));const want=roomOk&&mealOk;st[want?'free':'busy']++;
    const chk=new R.Rules(db).check({slots:ss,participants:ppl,items:lunch});
    if(chk.ok!==want)fail(`CHECK want=${want}`,{ss,ppl,c:chk.violations.filter((v:any)=>v.level==='block').map((v:any)=>v.code)},seed);
    for(const v of chk.violations.filter((v:any)=>v.code==='ALTERNATIVES')){const sl=ss[v.slot_index];
      for(const a of v.alternatives.rooms){st.altRooms++;const x={...sl,room_id:a.room_id};if(!free(rs,x,ppl)||a.capacity<ppl)fail('ALT-ROOM',{x,ppl},seed);
        const full=ss.map((q,i)=>i===v.slot_index?x:q);const c=new R.Rules(db).check({slots:full,participants:ppl}).violations.filter((y:any)=>y.level==='block'&&(y.slot_index===v.slot_index)).map((y:any)=>y.code);if(c.length)fail('ALT-ROOM-CHECK '+c,{full,ppl},seed);}
      for(const a of v.alternatives.times){st.altTimes++;if(!free(rs,{...sl,...a},ppl))fail('ALT-TIME',{sl,a},seed);
        const full=ss.map((q)=>({...q,...a}));const c=new R.Rules(db).check({slots:full,participants:ppl}).violations.filter((y:any)=>y.level==='block').map((y:any)=>y.code);if(c.length&&ss.length===1)fail('ALT-TIME-CHECK '+c,{full},seed);}}
    for(const v of chk.violations.filter((v:any)=>v.code==='MEAL_CONFLICT'))for(const a of v.alternatives.times){st.altMeals++;const c=new R.Rules(db).check({slots:ss,participants:ppl,items:[{...lunch[0],serve_at:a.start_at}]}).violations.map((y:any)=>y.code);if(c.includes('MEAL_CONFLICT'))fail('ALT-MEAL',a,seed);}
    const byHr=r.chance(.4);const a=byHr?hr:ad;const id=B.createBooking(db,a,{title:'x',event_format:'Т',company_id:'co-trading',participants:ppl,slots:ss,items:lunch});
    const res=attempt(()=>B.submitBooking(db,a,id,{acknowledge_warnings:true}));
    if(!byHr&&res.ok!==want)fail('SUBMIT-ADMIN',{want,res},seed);if(byHr&&!res.ok)fail('SUBMIT-HR',res,seed);
    if(byHr&&res.value==='pending'&&r.chance(.7)){st.approvals++;const ap=attempt(()=>B.approveBooking(db,ad,id,{acknowledge_warnings:true}));if(ap.ok!==want)fail('APPROVE',{want,ap},seed);}
    if(byHr&&res.value==='confirmed'&&!want)fail('AUTO-CONFIRMED-CONFLICT',res,seed);
    const oc=occupancy(db);if(oc.length)fail('OCC',oc.slice(0,2),seed);
  }
  // розміщення дня: застосувати всю пропозицію, потім погодити
  for(const d of DAYS){st.placements++;const p=P.dayPlacement(db,ad,d);if(p.moves.length){st.placedMoves+=p.moves.length;
    const r1=attempt(()=>P.applyPlacement(db,ad,p.moves.map((m:any)=>({slot_id:m.slot_id,room_id:m.to_room_id})),{approve:false}));if(!r1.ok){fail('PLACE-APPLY '+r1.code+' '+r1.viol,{d,m:p.moves.length},seed);continue;}
    const rs=rows(db);for(const m of p.moves){const x=rs.find((q:any)=>q.bid===m.booking_id&&q.room_id===m.to_room_id);if(!x)continue;if(!free(rs.filter((q:any)=>q!==x),x,x.p))fail('PLACE-CONFLICT',{m},seed);}
    if(occupancy(db).length)fail('PLACE-OCC',occupancy(db).slice(0,2),seed);}}
  db.close();}
console.log(JSON.stringify(st));for(const[k,v]of bad)console.log(k,'n='+v.n,'seed='+v.seed,JSON.stringify(v.d).slice(0,500));
