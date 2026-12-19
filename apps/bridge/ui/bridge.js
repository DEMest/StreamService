const el = selector => document.querySelector(selector);
const fail = error => { el('#error').textContent = error.message; };
const values = form => Object.fromEntries(new FormData(form));
let previous;
let version = 0;
const cards = new Map();

function badge(node, ok, text) {
  node.className = ok ? 'ok' : 'wait';
  node.textContent = text;
}

function card(mat, state) {
  const box = el('#mat').content.firstElementChild.cloneNode(true);
  box.querySelector('strong').textContent = 'Ковёр ' + mat.name;
  const form = box.querySelector('form');
  for (const ip of state.interfaces) form.elements.address.add(new Option(ip === '0.0.0.0' ? 'Все сети · приём рассылки' : ip, ip));
  for (const [k, v] of Object.entries(mat.options || {})) form.elements[k].value = v || '';
  form.onsubmit = e => {
    e.preventDefault();
    const data = values(form);
    request({ op: 'channel', id: mat.id, ...data, port: +data.port, requestPort: +data.requestPort }).catch(fail);
  };
  form.querySelector('button[type="button"]').onclick = () => request({ op: 'request', id: mat.id }).catch(fail);
  if (!mat.options) box.querySelector('details').open = true;
  cards.set(mat.id, box);
  el('#mats').append(box);
  return box;
}

function updateMat(mat, state) {
  const box = cards.get(mat.id) || card(mat, state);
  const { venue, fight, state: s, lastAt } = mat;
  const online = lastAt && Date.now() - lastAt < 20000;
  badge(box.querySelector('small'), online, online ? 'На связи' : lastAt ? 'Задержка' : 'Ожидание');
  const mode = venue?.source === 'uww' && state.connected ? 'Публикация' : 'Предпросмотр';
  box.querySelector('.mapping').textContent = [mode, venue && (venue.name || 'Площадка ' + venue.number),
    fight && '№' + fight.number].filter(Boolean).join(' · ');
  box.querySelector('.match span').textContent = fight?.red?.lastName || 'Красный';
  box.querySelector('.match span:last-child').textContent = fight?.blue?.lastName || 'Синий';
  box.querySelector('b').textContent = s?.redScore == null ? '—' : s.redScore + ' : ' + s.blueScore;
  const seconds = s?.clock?.remainingMs / 1000;
  box.querySelector('.clock').textContent = [
    s?.break ? 'Перерыв' : s?.period && 'Период ' + s.period, s?.clock && Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'),
    s?.winner && 'Победитель · ' + fight[s.winner].lastName,
  ].filter(Boolean).join(' · ');
  box.querySelector('.hint').textContent = [mat.message, lastAt && new Date(lastAt).toLocaleTimeString('ru-RU'),
    mat.options?.source, mat.options?.port].filter(Boolean).join(' · ');
  return online;
}

async function request(data) {
  const id = ++version;
  const response = await fetch(data ? '/command' : '/status', data && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const state = await response.json();
  if (!response.ok) throw new Error(state.error);
  if (id !== version) return;
  if (data) el('#error').textContent = '';
  if (!previous) {
    el('#settings').open = !state.paired;
    el('#arena').elements.url.value = state.url;
  }
  el('#simulator').hidden = !state.demo;
  el('#arena').hidden = state.demo;
  el('#run').textContent = state.running ? 'Остановить синхронизацию' : 'Возобновить синхронизацию';
  el('#title').textContent = state.title || 'Введите код подключения';
  badge(el('#ligaStatus'), state.connected, !state.running ? 'Синхронизация остановлена' : state.issue ||
    (state.connected ? 'Подключена' : state.paired ? 'Подключаем…' : 'Нет подключения'));
  badge(el('#arenaStatus'), state.arenaOnline, state.arenaIssue || (state.arenaOnline ? 'Подключена' : 'Проверяем…'));
  const select = el('#event').elements.id;
  if (JSON.stringify(previous?.events) !== JSON.stringify(state.events) || previous?.eventId !== state.eventId) {
    select.replaceChildren(...state.events.map(e => new Option(e.name, e.id)));
    if (state.eventId) select.value = state.eventId;
  }
  select.disabled = state.locked;
  el('#event button').disabled = state.locked || !state.events.length;
  const matIds = s => JSON.stringify(s?.mats.map(m => m.id));
  if (matIds(previous) !== matIds(state)) { el('#mats').replaceChildren(); cards.clear(); }
  const online = state.mats.filter(m => updateMat(m, state)).length;
  badge(el('#boards'), online > 0 && online === state.mats.length, online + ' из ' + state.mats.length);
  el('#diagnostics').textContent = [state.events.find(e => e.id === state.eventId)?.name,
    state.count + ' схваток', state.skipped && 'Пропущено пар · ' + state.skipped,
    state.unconfirmed && 'Уточните итоги в Arena · ' + state.unconfirmed].filter(Boolean).join(' · ');
  previous = state;
}
el('#run').onclick = () => request({ op: 'run' }).catch(fail);
for (const form of document.forms) {
  form.onsubmit = event => {
    event.preventDefault();
    request({ op: form.id, ...values(form) }).catch(fail);
    for (const input of form.querySelectorAll('input[type="password"], input[name="code"]')) input.value = '';
  };
}
request().catch(fail);
setInterval(() => request().catch(fail), 1000);
