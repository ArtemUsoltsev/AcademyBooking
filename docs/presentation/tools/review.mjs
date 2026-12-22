import { chromium } from 'file:///C:/Claude/AcademyBooking/docs/audit/2026-12-21/tools/pw.mjs';
const OUT=process.env.OUT || 'C:/Claude/AcademyBooking/docs/presentation/img/review/';
import fs from 'node:fs'; fs.mkdirSync(OUT,{recursive:true});
const b = await chromium.launch();
const p = await b.newPage({ viewport:{width:1920,height:1080} });
const file = process.argv[2] || 'index.html';
await p.goto('file:///C:/Claude/AcademyBooking/docs/presentation/'+file+'#1'); await p.waitForTimeout(800);
const n = await p.locator('.slide').count();
const only = process.argv[3] ? process.argv[3].split(',').map(Number) : null;
for (let i=1;i<=n;i++){ if(only && !only.includes(i)) continue;
  await p.evaluate(i=>{location.hash='#'+i},i); await p.waitForTimeout(300);
  // переповнення: елементи, що виходять за межі слайда або перекривають колонтитул
  const over = await p.evaluate(()=>{ const s=document.querySelector('.slide.on'); const r=s.getBoundingClientRect(); const out=[];
    s.querySelectorAll('*').forEach(e=>{ if(e.closest('.foot')) return; const q=e.getBoundingClientRect(); if(q.width===0) return;
      if(q.bottom>r.bottom-100.5 || q.right>r.right+0.5) out.push(e.tagName+'.'+e.className+' b='+Math.round(q.bottom)+' r='+Math.round(q.right)); });
    return out.slice(0,6); });
  await p.screenshot({ path: OUT+String(i).padStart(2,'0')+'.png' }); console.log(i, over.join(' | '));
}
await b.close();
