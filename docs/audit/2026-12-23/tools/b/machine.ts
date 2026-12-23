// node machine.ts <seeds> <startSeed> <avoid: через кому: slotp,ext,manual,mealmove>
import { B,R,J,V,P,T,SET,freshDb,admin,customer,actor,at,clock,attempt,reqs,occupancy,rng,addMinutes,kyivDate,kyiv,atKyiv,isApi } from './lib.ts';
const N=+process.argv[2]||100, S0=+process.argv[3]||1, AV=new Set((process.argv[4]??'').split(','));
const WEEK=process.argv[5]??'2027-01-18';
const ROOMS=['room-218','room-218-1','room-218-2','room-218-3','room-unity','room-unity-1','room-unity-2','room-zen','room-zen','room-cinema','room-professionalism'];
const stat:any={ops:0,okOps:0}, fails=new Map<string,any>();
const t0=Date.now();
for(let seed=S0;seed<S0+N;seed++){
  if(Date.now()-t0>55000){console.log('time stop at seed',seed);break;}
  const r=rng(seed);const db=freshDb();
  const start=T.kyiv(atKyiv(WEEK,'09:00')).minus({days:4}); clock.set(start.toJSDate());
  const days=[0,1,2].map(i=>kyiv(atKyiv(WEEK,'12:00')).plus({days:i}).toISODate());
  const tm=(m:number)=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
  const sl=(o:any={})=>{const d=r.pick(days),s=r.int(16,34)*30,l=r.int(1,6)*30;return{room_id:r.chance(.08)?null:r.pick(ROOMS),start_at:atKyiv(d,tm(s)),end_at:atKyiv(d,tm(s+l)),...(AV.has('slotp')||r.chance(.7)?{}:{participants:r.int(1,80)}),...o};};
  const slots=()=>{const a=[sl()];if(r.chance(.25))a.push(sl());if(r.chance(.12)){const z=sl({room_id:'room-zen'});a.length=0;a.push(z,{...z,room_id:'room-terrace'});}
    if(AV.has('zendup')){const z=a.filter(x=>x.room_id==='room-zen');for(let i=1;i<z.length;i++)z[i].room_id='room-cinema';}return a;};
  const items=(ss:any[])=>{const o:any[]=[];if(r.chance(.35)){const s=r.pick(ss);o.push({service_item_id:r.pick(['si-coffee','si-lunch']),quantity:r.int(5,70),serve_at:s.start_at});}if(r.chance(.2))o.push({service_item_id:'si-water',quantity:3});return o;};
  const body=()=>{const s=slots();return{title:'З'+r.int(1,999),event_format:'Тренінг',company_id:'co-trading',participants:r.int(2,90),slots:s,items:items(s),equipment:r.chance(.3)?[{equipment_type_id:'eq-laptop',quantity:r.int(1,3)}]:[],layout_type:r.chance(.3)?r.pick(['classroom','theater','islands']):null,...(AV.has('ext')||r.chance(.85)?{}:{buffer_extension_min:r.pick([30,60])})};};
  const ad=()=>admin(db), hr=()=>customer(db), who=()=>r.chance(.5)?ad():hr();
  const log:string[]=[];
  const ids=()=>db.all('SELECT id FROM bookings ORDER BY rowid').map((x:any)=>x.id);
  const any=(st?:string[])=>{const x=db.all(`SELECT id FROM bookings ${st?`WHERE status IN (${st.map(s=>`'${s}'`)})`:''} ORDER BY rowid`);return x.length?r.pick(x as any[]).id:null;};
  const TR:Record<string,string[]>={};
  const ops:Record<string,()=>any>={
    create:()=>{const a=who();const id=B.createBooking(db,a,body());return B.submitBooking(db,a,id,{acknowledge_warnings:true,hold_until:a.role==='admin'&&r.chance(.25)?addMinutes(T.nowIso(),r.int(1,96)*60):null});},
    create2:()=>ops.create(),
    approve:()=>B.approveBooking(db,ad(),any(['pending','tentative'])??any(),{acknowledge_warnings:true}),
    approveAny:()=>B.approveBooking(db,ad(),any(),{acknowledge_warnings:true}),
    reject:()=>B.rejectBooking(db,ad(),any(),'ні'),
    hold:()=>B.holdBooking(db,ad(),any(['pending'])??any(),r.chance(.5)?null:addMinutes(T.nowIso(),r.int(1,96)*60)),
    extend:()=>B.extendHold(db,ad(),any()),
    cancel:()=>B.cancelBooking(db,who(),any(),'cr-moved'),
    submitAgain:()=>B.submitBooking(db,who(),any(),{acknowledge_warnings:true}),
    update:()=>{const b=body() as any;const keys=['slots','participants','items','equipment','layout_type','title',...(AV.has('ext')?[]:['buffer_extension_min'])].filter(()=>r.chance(.4));const p:any={acknowledge_warnings:true};for(const k of keys)if(k in b)p[k]=b[k];if(AV.has('mealmove')&&p.slots)p.items=b.items;return B.updateBooking(db,who(),any(),p);},
    cr:()=>{const b=body() as any;return B.requestChange(db,hr(),any(['confirmed','tentative'])??any(),r.chance(.5)?{slots:b.slots,items:b.items}:{participants:b.participants},'');},
    decide:()=>{const c=db.all(`SELECT id FROM change_requests ORDER BY rowid`);if(!c.length)return;return B.decideChange(db,ad(),(r.pick(c) as any).id,r.chance(.8));},
    place:()=>{const p=P.dayPlacement(db,ad(),r.pick(days));const m=p.moves.filter(()=>r.chance(.7)).map((x:any)=>({slot_id:x.slot_id,room_id:x.to_room_id}));if(m.length)return P.applyPlacement(db,ad(),m,{approve:r.chance(.6)});},
    svc:()=>{const q=db.all(`SELECT r.id,t.code FROM service_requests r JOIN service_types t ON t.id=r.service_type_id`);if(!q.length)return;const x:any=r.pick(q as any[]);const k=r.pick(['accept','done','problem','cancel']);if(AV.has('done')&&k==='done')return;return db.tx(()=>k==='cancel'?V.cancelRequest(db,ad(),x.id,'',{byHand:true}):V.providerAction(db,ad(),x.id,k,'к'));},
    manual:()=>{if(AV.has('manual'))return;const id=any(['confirmed','tentative']);if(id)return db.tx(()=>V.createManualRequest(db,ad(),id,'after_hours',[{name:'О',quantity:1}],r.chance(.5)));},
    time:()=>{clock.set(addMinutes(T.nowIso(),r.pick([15,60,300,1440])));},
    tick:()=>J.tick(db), tick2:()=>J.tick(db),
  };
  const keys=Object.keys(ops);
  const nops=r.int(15,45);
  const ALLOWED:Record<string,string[]>={'-':['draft','pending','confirmed','tentative'],draft:['pending','confirmed','tentative','cancelled'],pending:['confirmed','rejected','tentative','cancelled'],tentative:['confirmed','rejected','cancelled'],confirmed:['completed','cancelled'],completed:[],rejected:[],cancelled:[]};
  const fail=(k:string,d:any)=>{const c=fails.get(k);if(!c||c.log.length>log.length)fails.set(k,{seed,n:(c?.n??0)+1,d,log:[...log]});else c.n++;};
  let stop=false;
  for(let i=0;i<nops&&!stop;i++){
    const k=r.pick(keys);const before=new Map(db.all('SELECT id,status FROM bookings').map((x:any)=>[x.id,x.status]));
    const nb=JSON.stringify(db.all('SELECT * FROM bookings'))+JSON.stringify(db.all('SELECT * FROM service_requests'))+JSON.stringify(db.all('SELECT id,room_id,start_at FROM booking_slots'))+db.get('SELECT COUNT(*) n FROM notifications').n;
    stat.ops++;stat[k]=(stat[k]??0)+1;let res;
    try{res=attempt(ops[k]);}catch(e:any){log.push(k);fail('CRASH '+String(e.message).slice(0,80),'');break;}
    log.push(k+(res.ok?'':'!'+res.code)); if(res.ok){stat.okOps++;}
    else if(k!=='create'&&k!=='create2'){const na=JSON.stringify(db.all('SELECT * FROM bookings'))+JSON.stringify(db.all('SELECT * FROM service_requests'))+JSON.stringify(db.all('SELECT id,room_id,start_at FROM booking_slots'))+db.get('SELECT COUNT(*) n FROM notifications').n;if(na!==nb)fail('ERR-CHANGED-DB '+k,res);}
    const occ=occupancy(db);if(occ.length){fail('OCC '+occ[0].split(' ')[0]+(occ.some(x=>x.startsWith('ZEN'))?'':''),occ.slice(0,2));stop=true;}
    for(const b of db.all('SELECT * FROM bookings') as any[]){
      const pr=(before.get(b.id)??'-') as string;if(pr!==b.status&&!ALLOWED[pr].includes(b.status))fail(`TRANS ${pr}->${b.status}`,k);
      if(b.status==='confirmed'&&!b.approved_at)fail('CONF-NO-APPROVED_AT',k);
      if(b.status==='tentative'&&!b.hold_until)fail('TENT-NO-HOLD',k);
      if(b.needs_review&&b.status!=='tentative')fail('NEEDS_REVIEW on '+b.status,k);
      const q=reqs(db,b.id);const act=q.filter((x:any)=>!['cancelled','done'].includes(x.status));
      if(['draft','pending','rejected','cancelled'].includes(b.status)&&act.length)fail('ACTIVE-REQ on '+b.status,k);
      const s=B.getSlots(db,b.id);
      if(b.status==='confirmed'){
        const des=V.desiredRequests(db,b,s);
        for(const [code,its] of des){const mine=q.filter((x:any)=>x.code===code&&!x.is_manual);const a=mine.filter((x:any)=>x.status!=='cancelled');
          if(a.length>1)fail('DUP-REQ '+code,k);
          if(!a.length&&!mine.some((x:any)=>x.cancelled_by_hand))fail('MISSING-REQ '+code,k);
          for(const x of a){const p=JSON.parse(x.payload_json);const cur=JSON.stringify(s.map((y:any)=>[y.start_at,y.end_at]));if(JSON.stringify(p.slots.map((y:any)=>[y.start_at,y.end_at]))!==cur||p.participants!==b.participants||x.items_json!==JSON.stringify(its))fail('STALE-REQ status='+x.status,k);
            const meal=JSON.parse(x.items_json).find((y:any)=>y.serve_at&&!s.some((z:any)=>z.start_at<=y.serve_at&&z.end_at>=y.serve_at));if(meal)fail('MEAL-OUTSIDE',k);
            if(x.status==='planned'){const d=kyivDate(s.map((y:any)=>y.start_at).sort()[0]);let c=d,n=({tech:2,furniture:1,catering:3,cleaning:0} as any)[code];const cal=new T.WorkCalendar(db);while(n>0){c=kyiv(atKyiv(c,'12:00')).minus({days:1}).toISODate()!;if(cal.isWorkingDay(c))n--;}if(x.scheduled_send_at!==atKyiv(c,code==='cleaning'?'08:00':'09:00'))fail('SCHED '+code,x.scheduled_send_at);}
          }}
        for(const x of act)if(!x.is_manual&&!des.has(x.code))fail('EXTRA-REQ',k);
      }
      for(const x of act.filter((x:any)=>x.is_manual)){const p=JSON.parse(x.payload_json);if(JSON.stringify(p.slots.map((y:any)=>y.start_at))!==JSON.stringify(s.map((y:any)=>y.start_at)))fail('STALE-MANUAL',k);}
      if(k.startsWith('tick')&&['cancelled','rejected','completed'].includes(b.status)){if(db.get(`SELECT 1 FROM change_requests WHERE booking_id=$b AND status='pending'`,{b:b.id}))fail('CR-PENDING on closed',k);if(b.status==='completed'&&act.some((x:any)=>x.status==='planned'))fail('PLANNED on completed',act.map((x:any)=>x.code));}
    }
  }
  stat.seeds=(stat.seeds??0)+1;
  for(const x of db.all('SELECT status,COUNT(*) n FROM bookings GROUP BY 1') as any[])stat['st_'+x.status]=(stat['st_'+x.status]??0)+x.n;
  db.close();
}
console.log(JSON.stringify(stat));
for(const [k,v] of fails)console.log(k,'n='+v.n,'seed='+v.seed,JSON.stringify(v.d)?.slice(0,300),'\n    ',v.log.slice(-10).join(' '));
