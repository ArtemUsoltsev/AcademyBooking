/**
 * Табло біля залу (docs/20-screens.md, 4.8): без входу, читається з 3 м. Біле, назва 56 px, жовта позначка «Зараз».
 * Оновлюється щохвилини. Кнопка внизу — повідомити про несправність.
 */
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, ApiError, call } from '../api/client';
import { hm, kyiv, nowKyiv } from '../lib/format';
import { Btn, ErrorNotice, Icon, LoadError, Notice } from '../ui/ui';
import { MAX } from '../lib/limits';

export function DisplayPage() {
  const { code = '' } = useParams();
  const q = useQuery({ queryKey: ['display', code], queryFn: () => call(api.GET('/display/{room_code}', { params: { path: { room_code: code } } })), refetchInterval: 60_000 });
  const [clock, setClock] = useState(nowKyiv());
  const [report, setReport] = useState(false);
  useEffect(() => { const t = setInterval(() => setClock(nowKyiv()), 15_000); return () => clearInterval(t); }, []);
  useEffect(() => { document.title = q.data ? `Табло · ${q.data.room.name}` : 'Табло'; }, [q.data]);

  const reportBtn = useRef<HTMLButtonElement>(null);
  const closeReport = () => { setReport(false); requestAnimationFrame(() => reportBtn.current?.focus()); };
  // короткий збій зв'язку не прибирає розклад: лишаємо останній відомий і кажемо, коли його оновлено
  if (!q.data && q.error) return (
    <main className="sign-page"><h1 className="sr-only">Табло</h1>
      {q.error instanceof ApiError && q.error.status === 404 ? <ErrorNotice error={q.error} title="Зал не знайдено. Перевірте код залу в адресі табло" />
        : <LoadError error={q.error} title="Немає зв'язку із сервісом. Спробуємо ще раз за хвилину" busy={q.isFetching} onRetry={() => { void q.refetch(); }} />}
    </main>
  );
  if (!q.data) return <main className="sign-page" aria-busy="true"><h1 className="sr-only">Табло</h1></main>;
  const d = q.data;
  // на табло може висіти відповідь хвилинної давнини або старіша (без зв'язку): стан рахуємо за годинником, а не за нею
  const now = clock.toMillis();
  const ms = Date.parse; // порівнюємо мить, а не рядок: інший бекенд може писати час зі зсувом
  const current = d.today.find((x) => ms(x.start_at!) <= now && now < ms(x.end_at!)) ?? (d.current && now < ms(d.current.end_at!) ? d.current : null);
  const next = d.today.find((x) => ms(x.start_at!) >= (current ? ms(current.end_at!) : now) && x !== current);
  const freeUntil = next?.start_at ?? null;
  const rest = d.today.filter((x) => ms(x.end_at!) > now && x !== current && x.start_at !== current?.start_at);
  return (
    <main className="sign-page">
      <section className="ab-sign">
        <header className="ab-sign__room"><h1>{d.room.name} · до{'\u00A0'}{d.room.capacity}{'\u00A0'}осіб</h1><time className="ab-num">{clock.toFormat('HH:mm')}</time></header>
        <div className="ab-sign__now">
          {current ? (
            <>
              <span className="ab-sign__label">Зараз</span>
              <div className="ab-sign__title">{current.title}</div>
              <div className="ab-sign__time ab-num">{hm(current.start_at)}–{hm(current.end_at)}</div>
            </>
          ) : (
            <>
              <span className="ab-sign__label ab-sign__label--quiet">Вільно</span>
              <div className="ab-sign__title">{freeUntil ? `Вільно до ${hm(freeUntil)}` : 'Вільно до кінця дня'}</div>
            </>
          )}
        </div>
        <div className="ab-sign__next">
          {next ? <span>Далі: <b>{next.title}</b> <span className="ab-num">{hm(next.start_at)}–{hm(next.end_at)}</span></span> : <span className="muted">Більше заходів сьогодні немає</span>}
        </div>
        {rest.length > 1 && (
          <ol className="sign-day">
            {rest.map((x, i) => <li key={i}><time className="ab-num">{hm(x.start_at)}–{hm(x.end_at)}</time><span>{x.title}</span></li>)}
          </ol>
        )}
      </section>
      <div className="sign-foot">
        {q.error && <span className="danger-text" role="status">Немає зв'язку, розклад станом на {kyiv(d.now).toFormat('HH:mm')}</span>}
        <span className="muted">{kyiv(d.now).setLocale('uk').toFormat('cccc, d MMMM')} · Академія ДТЕК</span>
        <Btn ref={reportBtn} icon="warning" aria-expanded={report} onClick={() => setReport(true)}>Повідомити про несправність</Btn>
      </div>
      {report && <ReportIssue code={code} equipment={d.equipment ?? []} onClose={closeReport} />}
    </main>
  );
}

/** Однакові назви техніки нумеруються: «Проєктор 1», «Проєктор 2». */
function numbered(list: { id?: string; name?: string }[]) {
  const total = new Map<string, number>();
  list.forEach((e) => total.set(e.name ?? '', (total.get(e.name ?? '') ?? 0) + 1));
  const seen = new Map<string, number>();
  return list.map((e) => {
    const n = e.name ?? '';
    if ((total.get(n) ?? 0) < 2) return { ...e, label: n };
    const k = (seen.get(n) ?? 0) + 1;
    seen.set(n, k);
    return { ...e, label: `${n} ${k}` };
  });
}

function ReportIssue({ code, equipment, onClose }: { code: string; equipment: { id?: string; name?: string; status?: string }[]; onClose: () => void }) {
  const [eq, setEq] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const m = useMutation({ mutationFn: () => call(api.POST('/display/{room_code}/issues', { params: { path: { room_code: code } }, body: { equipment_item_id: eq, comment: comment.trim() || undefined } })) });
  const head = useRef<HTMLHeadingElement>(null);
  // панель у потоці сторінки, не модальна: фокус на заголовок, Esc закриває
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    head.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, []);
  if (m.isSuccess) return (
    <section className="sign-report" aria-label="Повідомлення надіслано"><Notice tone="success" title="Дякуємо, передали технічній службі">Адміністратор теж отримав повідомлення.</Notice><div><Btn onClick={onClose}>Закрити</Btn></div></section>
  );
  return (
    <form className="sign-report" aria-labelledby="report-h" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <h2 id="report-h" ref={head} tabIndex={-1}>Що не працює?</h2>
      <div className="ab-choices" role="group" aria-labelledby="report-h">
        {numbered(equipment).map((e) => <button key={e.id} type="button" className="ab-choice sign-choice" aria-pressed={eq === e.id} onClick={() => setEq(e.id!)}>{e.label}</button>)}
        <button type="button" className="ab-choice sign-choice" aria-pressed={eq === null} onClick={() => setEq(null)}>Інше</button>
      </div>
      <label className="ab-input ab-input--area"><span className="sr-only">Коментар</span><textarea maxLength={MAX.issue} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Коротко, що сталося (необов'язково)" /></label>
      <ErrorNotice error={m.error} />
      <div className="row gap-2 wrap">
        <Btn type="submit" kind="primary" size="lg" busy={m.isPending}><Icon name="mail" size="sm" />Надіслати повідомлення</Btn>
        <Btn size="lg" kind="ghost" onClick={onClose}>Закрити</Btn>
      </div>
    </form>
  );
}
