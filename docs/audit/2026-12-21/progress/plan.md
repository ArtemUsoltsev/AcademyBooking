# plan: проміжний стан (для відновлення)

Агент plan: Calendar.tsx, Placement.tsx, .ab-ev*/.ab-cal* (components.css), .cal-*/.place-*/.chip/.week/.lg (app.css), server/src/domain/placement.ts, server/test/placement.test.ts.
Звіти прочитано (5 + phones.md). Скіли impeccable (craft-floor: без смуги збоку картки) і ux-heuristics завантажено.

## План
1. placement.ts: dayPlacement(db,a,day,{keep,pin}) — перерахунок; порядок за поданням (submitted_at); options (вільні зали) у moves; причини людською мовою; unplaced з «хто зайняв». applyPlacement(db,a,moves,{approve}) + moves[].date (перенесення на інший день); повертає approved/still_pending.
2. openapi.yaml: /placement query keep[], pin[] ("slot:room"); /placement/apply body approve, moves[].date; response approved, still_pending. Handlers.ts (server) — передати нові аргументи (у «Для інших»).
3. Placement.tsx: перерахунок при знятті позначки/виборі залу, select залу, кнопки «Перенести на пт 25.12, X», confirmAction + announce, опція «Погодити ті, що стали без конфлікту», картки на телефоні з ціллю 44px, порожні стани, HR без права, невалідна дата, тексти ux-copy.
4. Calendar.tsx/CSS: .cal-tight left/width, світлі підтверджені (біле тло + суцільна 2px рамка), конфлікт (.ab-ev--conflict + «Конфлікт»), via контраст, is-dim без opacity, «Резерв сплив» текст+легенда, клавіатура/ролі grid, фокус, фільтри (видимий підпис, один список), тексти, телефон.

## Зроблено
(оновлюється)
- [x] placement.ts переписано (keep/pin, порядок за submitted_at, options, taken_by, apply approve + date). Тести placement 11/11.
- [x] openapi.yaml /placement*: keep, pin, approve, moves[].date, approved/still_pending, kept/pinned/options/taken_by.
- [x] Повідомлено main: handlers.ts два рядки (getPlacement з placementOptions(ctx.query), applyPlacement з {approve}) + gen:api.
- [ ] Placement.tsx  - [ ] Calendar.tsx  - [ ] CSS
- [x] Placement.tsx переписано (keep/pin, select залу, кнопки інших днів, confirmAction/announce, approve, картки на телефоні, порожні стани, HR без права, невалідна дата).
- [x] Calendar.tsx: export nextWorkday, DayGrid conflicts/tightMin, overlap=конфлікт, sr-only, ролі grid прибрано, cal-new (клавіатура), фільтри (підпис, «Хто замовив», люди без дублів, role=status, телефон — кнопка «Фільтри»), Links днів тижня, легенда ul.
- [x] CSS: components.css .ab-ev* (світле підтверджене, via контраст, flag, is-review, focus, is-dim); app.css cal/chip/lg/week + блок «/* plan: ... */» у кінці.
- [x] typecheck web чистий. Далі: перевірка наживо 8814/5184 (pw.mjs), npm test placement.
- [x] Перевірено наживо (8814/5184): перерахунок keep/pin, підтвердження, погодження 3 з 3, картки на телефоні 44px, scrollWidth 375, невалідна дата, порожній день. Тести placement 11/11, typecheck web/server чисті.
- ГОТОВО. Лишилось лише звіт.
