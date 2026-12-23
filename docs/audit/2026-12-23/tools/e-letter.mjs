// Лист виконавцю таким, яким він пішов би поштою: той самий рендер і те саме посилання, що в черзі листів, але без надсилання.
// Працює з тією ж локальною базою, що й сервер 8824. Токен нікуди не записується, крім цієї бази.
import { Db } from '../../../../server/src/db/db.ts';
import { createAccessLink } from '../../../../server/src/domain/auth.ts';
import { mailConfigFromEnv, renderNotification } from '../../../../server/src/mail/queue.ts';
export function letterFor(userId, part, publicUrl, dbPath = new URL(process.env.E_DB ?? '../data/e.sqlite', import.meta.url)) {
  const db = new Db(decodeURIComponent(dbPath.pathname).replace(/^\/([A-Z]:)/i, '$1'));
  try {
    const n = db.raw.prepare(`SELECT * FROM notifications WHERE user_id = ? AND subject LIKE ? ORDER BY created_at DESC LIMIT 1`).get(userId, `%${part}%`);
    if (!n) return null;
    const { html, text } = renderNotification({ ...mailConfigFromEnv({}), publicUrl }, n, createAccessLink(db, userId, n.link_kind, { keepOld: true }));
    return { subject: n.subject, text, html, links: [...html.matchAll(/href="([^"]+)"[^>]*>([^<]*)</g)].map((m) => ({ url: m[1].replace(/&amp;/g, '&'), label: m[2] })) };
  } finally { db.raw.close(); }
}
