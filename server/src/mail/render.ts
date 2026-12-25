// Лист без ознак фішингу (docs/30-demo-stand.md, розділ 5): одна кнопка на наш домен,
// під нею та сама адреса звичайним текстом (без <a>), проста розмітка, текстова частина, чесний підвал.
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export interface RenderInput {
  subject: string;
  lines: string[];
  button?: { label: string; url: string };
  personal?: boolean; // посилання особисте — попередити не пересилати
}

const FOOTER = 'Це лист демо-стенду сервісу бронювання Академії ДТЕК. Питання — відповідайте на цей лист.';
const PERSONAL = 'Посилання особисте: не пересилайте його іншим.';

export function renderMail(m: RenderInput): { html: string; text: string } {
  const text = [
    ...m.lines,
    '',
    ...(m.button ? [`${m.button.label}: ${m.button.url}`, ''] : []),
    ...(m.personal ? [PERSONAL] : []),
    FOOTER,
  ].join('\n');

  const para = m.lines
    .map((l) => (l ? `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#000">${esc(l)}</p>` : ''))
    .join('');
  const button = m.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 8px"><tr><td style="background:#FFE500;border-radius:3px">
<a href="${esc(m.button.url)}" style="display:inline-block;padding:12px 20px;font-size:15px;font-weight:600;color:#000;text-decoration:none">${esc(m.button.label)}</a>
</td></tr></table>
<p style="margin:0 0 16px;font-size:13px;color:#626466">Якщо кнопка не працює, скопіюйте адресу в браузер:<br><span style="word-break:break-all">${esc(m.button.url)}</span></p>`
    : '';
  const html = `<!DOCTYPE html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.subject)}</title></head>
<body style="margin:0;padding:0;background:#F4F4F5;font-family:Segoe UI,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#FFFFFF;border:1px solid #DCDDDE;border-radius:4px">
<tr><td style="padding:16px 24px;border-bottom:4px solid #FFE500;font-size:14px;font-weight:600;color:#000">Академія ДТЕК · Бронювання (демо)</td></tr>
<tr><td style="padding:24px">${para}${button}
${m.personal ? `<p style="margin:0 0 8px;font-size:13px;color:#626466">${PERSONAL}</p>` : ''}
<p style="margin:0;font-size:13px;color:#626466">${FOOTER}</p></td></tr></table>
</td></tr></table></body></html>`;
  return { html, text };
}
