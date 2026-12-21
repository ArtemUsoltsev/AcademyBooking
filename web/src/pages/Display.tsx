/**
 * Табло біля залу (docs/20-screens.md, 4.8): без входу, читається з 3 м. Біле, назва 56 px, жовта позначка «Зараз».
 * Оновлюється щохвилини. Кнопка внизу — повідомити про несправність.
 */
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, call } from '../api/client';
import { hm, kyiv, nowKyiv } from '../lib/format';
import { Btn, ErrorNotice, Icon, Notice } from '../ui/ui';

export function DisplayPage() {
  const { code = '' } = useParams();
  const q = useQuery({ queryKey: ['display', code], queryFn: () => call(api.GET('/display/{room_code}', { params: { path: { room_code: code } } })), refetchInterval: 60_000 });
  const [clock, setClock] = useState(nowKyiv());
  const [report, setReport] = useState(false);
  useEffect(() => { const t = setInterval(() => setClock(nowKyiv()), 15_000); return () => clearInterval(t); }, []);
  useEffect(() => { document.title = q.data ? `Табло · ${q.data.room.name}` : 'Табло'; }, [q.data]);

  if (q.error) return <div className="sign-page"><ErrorNotice error={q.error} title="Табло не знайшло зал" /></div>;
  if (!q.data) return <div className="sign-page" aria-busy="true" />;
  const d = q.data;
  const next = d.today.find((x) => x.start_at! > (d.current?.end_at ?? d.now));
  const rest = d.today.filter((x) => x.end_at! > d.now && x !== d.current && x.start_at !== d.current?.start_at);
  return (
    <div className="sign-page">
      <section className="ab-sign">
        <div className="ab-sign__room"><span>{d.room.name} · до {d.room.capacity} осіб</span><time className="ab-num">{clock.toFormat('HH:mm')}</time></div>
        <div className="ab-sign__now">
          {d.current ? (
            <>
              <span className="ab-sign__label">ЗАРАЗ</span>
              <div className="ab-sign__title">{d.current.title}</div>
              <div className="ab-sign__time ab-num">{hm(d.current.start_at)}–{hm(d.current.end_at)}</div>
            </>
          ) : (
            <>
              <span className="ab-sign__label ab-sign__label--quiet">ВІЛЬНО</span>
              <div className="ab-sign__title">{d.free_until ? `Вільно до ${hm(d.free_until)}` : 'Вільно до кінця дня'}</div>
            </>
          )}
        </div>
        <div className="ab-sign__next">
          {next ? <span>Далі: <b>{next.title}</b> <span className="ab-num">{hm(next.start_at)}–{hm(next.end_at)}</span></span> : <span className="muted">Більше заходів сьогодні немає</span>}
        </div>
        {rest.length > 1 && (
          <ol className="sign-day">
            {rest.map((x, i) => <li key={i}><time className="ab-num">{hm(x.start_at)}–{hm(x.end_at)}</time>{x.title}</li>)}
          </ol>
        )}
      </section>
      <div className="sign-foot">
        <span className="muted">{kyiv(d.now).setLocale('uk').toFormat('cccc, d MMMM')} · Академія ДТЕК</span>
        <Btn icon="warning" onClick={() => setReport(true)}>Повідомити про несправність</Btn>
      </div>
      {report && <ReportIssue code={code} equipment={d.equipment ?? []} onClose={() => setReport(false)} />}
    </div>
  );
}

function ReportIssue({ code, equipment, onClose }: { code: string; equipment: { id?: string; name?: string; status?: string }[]; onClose: () => void }) {
  const [eq, setEq] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const m = useMutation({ mutationFn: () => call(api.POST('/display/{room_code}/issues', { params: { path: { room_code: code } }, body: { equipment_item_id: eq, comment: comment.trim() || undefined } })) });
  if (m.isSuccess) return (
    <div className="sign-report"><Notice tone="success" title="Дякуємо, передали технічній службі">Адміністратор теж отримав повідомлення.</Notice><Btn onClick={onClose}>Закрити</Btn></div>
  );
  return (
    <div className="sign-report" role="dialog" aria-label="Повідомити про несправність">
      <h2>Що не працює?</h2>
      <div className="ab-choices">
        {equipment.map((e) => <button key={e.id} type="button" className="ab-choice sign-choice" aria-pressed={eq === e.id} onClick={() => setEq(e.id!)}>{e.name}</button>)}
        <button type="button" className="ab-choice sign-choice" aria-pressed={eq === null} onClick={() => setEq(null)}>Інше</button>
      </div>
      <label className="ab-input ab-input--area"><span className="sr-only">Коментар</span><textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Коротко, що сталося (необов'язково)" /></label>
      <ErrorNotice error={m.error} />
      <div className="row gap-2">
        <Btn kind="primary" size="lg" busy={m.isPending} onClick={() => m.mutate()}><Icon name="mail" size="sm" />Надіслати</Btn>
        <Btn size="lg" kind="ghost" onClick={onClose}>Скасувати</Btn>
      </div>
    </div>
  );
}
