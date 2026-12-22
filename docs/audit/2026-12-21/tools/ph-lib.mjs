// Аудит «телефони»: спільні вимірювання для WebKit (iPhone) і Chromium.
export const PORT = 8807;
export const BASE = `http://localhost:${PORT}/booking`;
export const SHOTS = 'C:/Claude/AcademyBooking/docs/audit/2026-12-21/shots';

/** Що на сторінці не так для телефона: горизонтальна прокрутка, вилізлі елементи, дрібні цілі дотику, обрізаний текст. */
export async function measure(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const de = document.documentElement;
    const desc = (el) => {
      const t = (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 50);
      const cls = (el.className && typeof el.className === 'string') ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
      return `${el.tagName.toLowerCase()}${cls}${t ? ` «${t}»` : ''}`;
    };
    const vis = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return null;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity === 0) return null;
      if (el.closest('.app__side') && !document.querySelector('.app[data-menu="open"]')) return null;
      if (el.closest('[hidden],[aria-hidden="true"]')) return null;
      return r;
    };
    const clippedByScroller = (el) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return true;
      }
      return false;
    };
    const out = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = vis(el); if (!r) continue;
      if ((r.right > vw + 1 || r.left < -1) && !clippedByScroller(el) && getComputedStyle(el).position !== 'fixed') out.push(`${desc(el)} [${Math.round(r.left)}..${Math.round(r.right)}]`);
    }
    const small = [];
    const sel = 'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=tab],summary';
    for (const el of document.querySelectorAll(sel)) {
      const r = vis(el); if (!r) continue;
      // для прихованих нативних полів беремо обгортку-лейбл
      let box = r;
      const wrap = el.closest('label.ab-input, .ab-input, label.ab-check, label.ab-choice, label.keep, label.ab-switch');
      if (wrap && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) box = wrap.getBoundingClientRect();
      const inline = el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.closest('p,li,small,.small,div.small');
      if (box.height < 43.5 || box.width < 43.5) small.push({ el: desc(el), w: Math.round(box.width), h: Math.round(box.height), inline: !!inline });
    }
    const clipped = [];
    for (const el of document.querySelectorAll('body *')) {
      const r = vis(el); if (!r) continue;
      const s = getComputedStyle(el);
      if (el.children.length > 3) continue;
      if (/(hidden|clip)/.test(s.overflowX) && el.scrollWidth > el.clientWidth + 2 && el.innerText && el.innerText.trim()) clipped.push(desc(el));
    }
    return {
      url: location.pathname + location.search, vw, vh: window.innerHeight,
      hScroll: de.scrollWidth - de.clientWidth, bodyScroll: document.body.scrollWidth - vw,
      overflowing: [...new Set(out)].slice(0, 25),
      smallTargets: small,
      clippedText: [...new Set(clipped)].slice(0, 25),
      coarse: matchMedia('(pointer:coarse)').matches, docH: de.scrollHeight,
      rootFs: getComputedStyle(de).fontSize,
    };
  });
}

export function summarize(tag, m) {
  const nonInline = m.smallTargets.filter((s) => !s.inline);
  const lines = [`== ${tag}  ${m.url}  vw=${m.vw}x${m.vh} docH=${m.docH} coarse=${m.coarse} hScroll=${m.hScroll}`];
  if (m.overflowing.length) lines.push('  overflowing: ' + m.overflowing.join(' | '));
  const g = new Map();
  for (const s of nonInline) { const k = s.el.replace(/«.*»/, (x) => /^(a|button\.ab-btn)/.test(s.el) && !/ab-tab|ab-btn/.test(s.el) ? '«…»' : x) + ` ${s.w}x${s.h}`; const key = s.el.startsWith('a «') ? `a (text link) h=${s.h}` : k; g.set(key, (g.get(key) ?? 0) + 1); }
  if (nonInline.length) lines.push(`  small targets (${nonInline.length}): ` + [...g].map(([k, n]) => n > 1 ? `${k} x${n}` : k).join(' | '));
  if (m.clippedText.length) lines.push('  clipped: ' + m.clippedText.join(' | '));
  return lines.join('\n');
}
