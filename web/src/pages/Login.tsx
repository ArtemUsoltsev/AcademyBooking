/**
 * Вхід на демо-стенд. У продукті тут буде корпоративний вхід (AD / Microsoft 365);
 * на стенді: особисте посилання учасника, посилання виконавця з листа або вигадана персона за роллю.
 */
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, call, type Role, type S } from '../api/client';
import { homeOf } from '../api/queries';
import { ROLE } from '../lib/labels';
import { ErrorNotice, Icon, Skeleton } from '../ui/ui';

const ORDER: Role[] = ['admin', 'admin_deputy', 'academy_staff', 'customer', 'provider', 'viewer'];
const ROLE_HINT: Record<Role, string> = {
  admin: 'Погоджує заявки, керує залами, правилами й заступником',
  admin_deputy: 'Погоджує заявки на час відпустки адміністратора',
  academy_staff: 'Бронює для програм Академії, бачить усі заходи',
  customer: 'Подає заявки свого бізнесу і стежить за статусом',
  provider: 'Отримує запити своєї служби і відповідає з телефона',
  viewer: 'Дивиться дешборд і вивантажує звіти',
};

export function Login() {
  const nav = useNavigate();
  const loc = useLocation();
  const qc = useQueryClient();
  const personas = useQuery({ queryKey: ['personas'], queryFn: () => call(api.GET('/demo/personas')) });
  const login = useMutation({
    mutationFn: (persona_id: string) => call(api.POST('/auth/guest', { body: { persona_id } })),
    onSuccess: (me) => {
      qc.clear();
      qc.setQueryData(['me'], me);
      const from = (loc.state as { from?: string } | null)?.from;
      nav(from && from !== '/' ? from : homeOf(me), { replace: true });
    },
  });
  const byRole = ORDER.map((r) => ({ role: r, list: (personas.data ?? []).filter((p) => p.role === r) })).filter((g) => g.list.length);

  return (
    <div className="login">
      <header className="ab-header">
        <span className="ab-logo"><span className="ab-dbox" aria-hidden /><span>Академія ДТЕК<small>Бронювання аудиторій</small></span></span>
        <span className="ab-badge ab-badge--plain demo-mark">Демо</span>
      </header>
      <main className="login__main">
        <div className="login__intro">
          <h1>Вхід на демо-стенд</h1>
          <p>Учасники показу заходять за особистим посиланням з листа. Без нього можна подивитися сервіс очима будь-якої ролі: оберіть вигадану людину нижче. Усі заявки, компанії й люди тут вигадані.</p>
          <p className="muted">У робочій версії вхід буде через корпоративний обліковий запис.</p>
        </div>
        <ErrorNotice error={login.error} title="Не вдалося увійти" />
        {personas.isPending && <Skeleton rows={6} />}
        <ErrorNotice error={personas.error} title="Не вдалося завантажити список" />
        <div className="login__roles">
          {byRole.map((g) => (
            <section key={g.role} className="login__role">
              <h2>{ROLE[g.role]}</h2>
              <p className="muted">{ROLE_HINT[g.role]}</p>
              <ul>
                {g.list.slice(0, g.role === 'customer' || g.role === 'provider' ? 4 : 3).map((p) => (
                  <li key={p.id}>
                    <PersonaButton p={p} busy={login.isPending && login.variables === p.id} onPick={() => login.mutate(p.id)} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}

function PersonaButton({ p, busy, onPick }: { p: S['Persona']; busy: boolean; onPick: () => void }) {
  return (
    <button className="persona" onClick={onPick} aria-busy={busy || undefined} disabled={busy}>
      <span className="persona__name">{p.full_name}</span>
      <span className="persona__meta">{[p.position, p.company].filter(Boolean).join(' · ')}</span>
      <Icon name="chevron-right" size="sm" />
    </button>
  );
}

/** /i/<токен> — особисте посилання учасника стенду. */
export function InviteLogin() {
  return <TokenLogin kind="invite" />;
}
/** /t/<токен>?next=… — посилання з листа виконавцю: одразу «Мої завдання» без пароля. */
export function LinkLogin() {
  return <TokenLogin kind="link" />;
}

function TokenLogin({ kind }: { kind: 'invite' | 'link' }) {
  const { token = '' } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const done = useRef(false);
  const m = useMutation({
    mutationFn: () => call(kind === 'invite' ? api.POST('/auth/invite', { body: { token } }) : api.POST('/auth/link', { body: { token } })),
    onSuccess: (me) => {
      qc.clear();
      qc.setQueryData(['me'], me);
      const next = sp.get('next');
      nav(next && next.startsWith('/') && !next.startsWith('//') ? next : homeOf(me), { replace: true });
    },
  });
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    m.mutate();
  }, [m]);
  return (
    <div className="login">
      <main className="login__main login__main--narrow">
        {m.isError ? (
          <div className="ab-empty">
            <h3>Посилання не спрацювало</h3>
            <p>{kind === 'invite' ? 'Можливо, вам уже надіслали нове посилання: старе тоді перестає діяти. Попросіть адміністратора стенду надіслати ще раз.' : 'Посилання з листа діє обмежений час. Попросіть адміністратора Академії надіслати запит ще раз.'}</p>
            <a className="ab-btn" href={`${import.meta.env.BASE_URL}vhid`}>Увійти без посилання</a>
          </div>
        ) : (
          <p className="muted" aria-live="polite">Входимо…</p>
        )}
      </main>
    </div>
  );
}
