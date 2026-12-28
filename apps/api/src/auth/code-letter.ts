const messages = {
  login: ['Код для входа', 'Введите код на странице входа в Лига Лайв.'],
  staff: ['Подтвердите служебную почту', 'Введите код в кабинете сотрудника Лига Лайв.'],
  owner: ['Подтвердите почту для Лига Лайв', 'Этот код нужен для привязки организации к вашему профилю.'],
  resume: ['Подтвердите вход', 'Введите код на том устройстве, где вы продолжаете работу.'],
  device: ['Подтвердите устройство', 'Этот код обновит срок доверия вашему устройству.'],
  backup: ['Резервные коды', 'Подтвердите выпуск нового набора резервных кодов.'],
  change: ['Смена почты', 'Подтвердите запрос на смену адреса вашего профиля.'],
  address: ['Подтвердите новую почту', 'Введите код, чтобы привязать новый адрес к вашему профилю.'],
} as const;

export type CodePurpose = keyof typeof messages;

export function codeLetter(purpose: CodePurpose, code: string, now: Date) {
  const [title, intro] = messages[purpose];
  const subject = purpose === 'login' ? 'Код для входа в Лига Лайв' : title;
  const time = now.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const notice = 'Код действует пять минут. Никому его не сообщайте. Сотрудники Лига Лайв никогда не просят назвать код.';
  const warning = purpose === 'login'
    ? 'Если вы не пытались войти, откройте сайт Лига Лайв самостоятельно и смените пароль.'
    : 'Если вы не запрашивали код, проигнорируйте это письмо.';
  // В шаблон попадают только статические строки, серверное время и шесть цифр.
  const text = [title, intro, notice, code, warning, time].join('\n\n');
  const html = `<!doctype html><html lang="ru"><head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><style>
@media(prefers-color-scheme:dark){body,.bg{background:#12151d!important}.card{background:#202531!important;color:#fafafa!important}.note{color:#c3ccda!important}}
</style></head>
<body style="margin:0;background:#f1f3f8;font:16px/1.5 Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${intro} ${notice}${'&nbsp;&zwnj;'.repeat(70)}</div>
<div class="bg" style="padding:24px 12px">
<div class="card" style="max-width:440px;margin:auto;background:#fff;color:#152139;border-radius:20px;padding:24px">
<div style="font-size:17px;font-weight:900;letter-spacing:1px">ЛИГА <span style="color:#e73646">● LIVE</span></div>
<h1 style="font-size:24px;margin:26px 0 8px">${title}</h1>
<p style="margin:0 0 20px">${intro}</p>
<div dir="ltr" style="white-space:nowrap;text-align:center;border-radius:14px;background:#17233d;color:#fff;padding:18px 0;font:bold 32px monospace;letter-spacing:5px">${code}</div>
<p style="font-size:15px">${notice}</p>
<div class="note" style="border-top:1px solid #c8d0dd;color:#526078;padding-top:16px;font-size:13px">${warning}<br><br>${time}</div>
</div></div></body></html>`;
  return { subject, text, html };
}
