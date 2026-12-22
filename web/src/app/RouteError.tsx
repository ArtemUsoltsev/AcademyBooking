import { useRouteError } from 'react-router';

export function RouteError() {
  const e = useRouteError() as Error | undefined;
  return (
    <div className="page">
      <div className="ab-empty">
        <h1>Сторінка не відкрилась</h1>
        <p>Сталася помилка в інтерфейсі. Оновіть сторінку; якщо не допоможе — напишіть адміністратору стенду.</p>
        {e?.message && <code className="muted">{e.message}</code>}
        <a className="ab-btn" href={import.meta.env.BASE_URL}>На головну</a>
      </div>
    </div>
  );
}
