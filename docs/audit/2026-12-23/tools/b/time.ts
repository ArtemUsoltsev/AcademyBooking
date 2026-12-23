import { B,R,J,V,P,T,M,freshDb,admin,customer,at,clock,attempt,reqs,rng,atKyiv,kyiv,kyivDate,addMinutes } from './lib.ts';
const r=rng(77),bad:any={},st:any={};const f=(k:string,d:any)=>{(bad[k]??={n:0,d}).n++;};const c=(k:string)=>st[k]=(st[k]??0)+1;
const db=freshDb();db.run(`INSERT INTO work_calendar(date,is_working,name) VALUES ('2027-03-29',0,'x'),('2027-03-27',1,'y'),('2027-03-28',1,'z'),('2027-11-01',0,'w'),('2027-10-31',1,'q')`);
const fmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const loc=(m:number)=>{const s=fmt.format(new Date(m));return{d:s.slice(0,10),h:s.slice(11,16)}};
const OVR:any={'2027-03-29':0,'2027-03-27':1,'2027-03-28':1,'2027-11-01':0,'2027-10-31':1};
const wd=(d:string)=>d in OVR?!!OVR[d]:![0,6].includes(new Date(d+'T00:00:00Z').getUTCDay());
const cal=new T.WorkCalendar(db);
const nextD=(d:string,n:number)=>new Date(Date.parse(d+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
for(let i=0;i<1500;i++){const base=r.pick(['2027-03-24','2027-10-27']);const t=Date.parse(base+'T00:00:00Z')+r.int(0,7*24*4)*15*60000;const h=r.pick([1,4,8,16]);c('addWorkingHours');
  let left=h*60,m=t;while(true){const l=loc(m);if(wd(l.d)&&l.h>='09:00'&&l.h<'17:00'){left--;if(!left){m+=60000;break;}}m+=60000;}
  const got=Date.parse(cal.addWorkingHours(new Date(t).toISOString(),h));if(got!==m)f('addWorkingHours',{t:new Date(t).toISOString(),h,got:new Date(got).toISOString(),want:new Date(m).toISOString()});}
for(let i=0;i<3000;i++){const d=nextD(r.pick(['2027-03-20','2027-10-22']),r.int(0,16));const n=r.int(-6,6);c('shiftWorkingDays');let x=d,k=Math.abs(n);while(k){x=nextD(x,Math.sign(n));if(wd(x))k--;}if(cal.shiftWorkingDays(d,n)!==x)f('shift',{d,n});
  const h=r.int(0,23),mi=r.pick([0,15,30,45]);const hh=String(h).padStart(2,'0')+':'+String(mi).padStart(2,'0');c('atKyiv');const iso=atKyiv(d,hh);const l=loc(Date.parse(iso));if(l.d!==d||l.h!==hh)f('atKyiv '+d+' '+hh.slice(0,2),{iso,l});}
// багатоденні заходи через переведення годинника
for(let i=0;i<150;i++){const db=freshDb();const base=r.pick(['2027-03-26','2027-10-29']);const n=r.int(2,4);const h=r.int(8,14);const pp=r.int(10,60);
  const ss=Array.from({length:n},(_,k)=>H(nextD(base,k),h));function H(d:string,h:number){return{room_id:'room-unity',start_at:atKyiv(d,`${String(h).padStart(2,'0')}:00`),end_at:atKyiv(d,`${h+3}:00`)}}
  const serve=ss.map(s=>({service_item_id:'si-coffee',quantity:pp,serve_at:addMinutes(s.start_at,60)}));
  clock.set(at(nextD(base,-14),'10:00'));const id=B.createBooking(db,admin(db),{title:'б',event_format:'Т',company_id:'co-trading',participants:pp,slots:ss,items:serve});B.submitBooking(db,admin(db),id,{acknowledge_warnings:true});c('multi-day');
  B.getSlots(db,id).forEach((s:any)=>{const d=kyivDate(s.start_at);if(loc(Date.parse(s.blocked_from)).h!==String(h-1).padStart(2,'0')+':30'||loc(Date.parse(s.blocked_to)).h!==`${h+3}:30`)f('blocked',{d,s});});
  const z=ss.map(s=>M.mealSchedule(db,kyivDate(s.start_at)).zones.flatMap((z:any)=>z.meals));z.forEach((ms:any)=>{if(ms.length!==1||loc(Date.parse(ms[0].start_at)).h!==String(h+1).padStart(2,'0')+':00')f('meal',{ms});});
  const other=nextD(base,r.int(0,n-1));const chk=(m:number)=>new R.Rules(db).check({slots:[{room_id:'room-unity',start_at:addMinutes(atKyiv(other,`${h+3}:00`),m),end_at:addMinutes(atKyiv(other,`${h+3}:00`),m+60)}],participants:5}).ok;if(chk(59)||!chk(60))f('gap',{other});
  const cat=reqs(db,id).find((x:any)=>x.code==='catering');const l=loc(Date.parse(cat.scheduled_send_at));if(l.h!=='09:00')f('send',l);const cl=loc(Date.parse(reqs(db,id).find((x:any)=>x.code==='cleaning').scheduled_send_at));if(cl.h!=='08:00'||cl.d!==base)f('clean',cl);
  P.dayPlacement(db,admin(db),r.pick(['2027-03-28','2027-10-31']));
  clock.set(ss.at(-1)!.end_at);J.tick(db);if(B.getBooking(db,id).status!=='completed')f('completed',{});db.close();}
// резерв через переведення
for(const [now,want] of [['2027-03-25','2027-04-01'],['2027-10-28','2027-11-04']] as any){const db=freshDb();clock.set(at(now,'10:00'));const id=B.createBooking(db,customer(db),{title:'р',event_format:'Т',participants:5,slots:[{room_id:'room-unity',start_at:at('2027-11-20','10:00'),end_at:at('2027-11-20','11:00')}]});B.submitBooking(db,customer(db),id,{acknowledge_warnings:true});B.holdBooking(db,admin(db),id);console.log('hold',B.getBooking(db,id).hold_until===at(want,'18:00'));
 for(const h of [24,23,25]){}const hu=B.getBooking(db,id).hold_until;clock.set(addMinutes(hu,-1440));console.log('remind',J.tick(db).holds_reminded,J.tick(db).holds_reminded);}
// межі
{const db=freshDb();const bk=(s:any,p=10)=>{const id=B.createBooking(db,admin(db),{title:'м',event_format:'Т',company_id:'co-trading',participants:p,slots:[s]});B.submitBooking(db,admin(db),id,{acknowledge_warnings:true});return id;};const D='2027-01-20';const s=(room:string,a:string,b:string)=>({room_id:room,start_at:at(D,a),end_at:at(D,b)});bk(s('room-cinema','10:00','12:00'));
const codes=(x:any,p=10,o:any={})=>new R.Rules(db).check({slots:[x],participants:p,...o}).violations.map((v:any)=>v.code+':'+v.level);
for(const t of ['12:59','13:00','13:01','13:59','14:00','14:01'])console.log('gap',t,codes({...s('room-cinema',t,'17:00')}).filter((x:string)=>!x.startsWith('ALT')));
for(const p of [69,70,71])console.log('cap',p,codes(s('room-cinema','15:00','16:00'),p));
console.log('zero-len',codes(s('room-cinema','15:00','15:00')),'noslots',new R.Rules(db).check({slots:[],participants:1}).violations.map((v:any)=>v.code),'noroom',new R.Rules(db).check({slots:[{...s('x','10:00','11:00')}],participants:1}).violations.map((v:any)=>v.code));
clock.set(at(D,'15:00'));console.log('start now',codes(s('room-unity','15:00','16:00')),'1 min ago',codes(s('room-unity','14:59','16:00')));clock.set(at('2027-01-11','09:00'));
db.update('rooms','room-unity',{status:'maintenance',maintenance_from:at(D,'12:00'),maintenance_to:at(D,'14:00')});console.log('maint',codes(s('room-unity','11:00','12:00')),codes(s('room-unity','14:00','15:00')),codes(s('room-unity','13:59','15:00')),'half unity',codes(s('room-unity-1','12:30','13:00')));
const x={...s('room-relax','10:00','12:00')};const it=(o:any)=>({items:[o]});console.log('meal+oversize',codes(x,90,it({service_item_id:'si-lunch',serve_at:at(D,'11:00')})),'layout',codes(x,5,{layout_type:'u_shape'}),'noitem',codes(x,5,it({service_item_id:'nope'})));
console.log('late cancel:',['2027-01-12','2027-01-13','2027-01-14','2027-01-18'].map(d=>{const id=bk({room_id:'room-relax',start_at:at(d,'10:00'),end_at:at(d,'11:00')});return d+':'+B.cancelBooking(db,admin(db),id,'cr-moved').is_late;}));
db.update('rooms','room-218',{status:'maintenance',maintenance_from:null,maintenance_to:null});console.log('218 maintenance → 218.1',codes(s('room-218-1','10:00','11:00')));
}
console.log(st);console.log(JSON.stringify(bad,null,0).slice(0,3000));
