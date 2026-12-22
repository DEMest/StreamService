const el = selector => document.querySelector(selector);
let matId = 'A';
let previous;
let version = 0;
for (const [i, color] of ['red', 'blue'].entries()) {
  const box = document.createElement('section');
  box.id = color;
  box.dataset.corner = i + 1;
  box.innerHTML = `<strong>${i ? 'Синий угол' : 'Красный угол'}</strong>
    <input aria-label="Имя и фамилия" maxlength="81"><b class="score"></b>
    <div class="row">${[1, 2, 4, -1].map(n => '<button data-op="points" data-value="' + n + '">' + (n > 0 ? '+' : '') + n + '</button>').join('')}</div>
    <div class="row"><button data-op="warning"></button><button data-op="advantage">Преимущество</button>
    <button data-op="winner">Победитель</button></div>`;
  el('#athletes').append(box);
}

async function refresh(body) {
  const id = ++version;
  const response = await fetch(body ? '/command' : '/status', body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  if (id !== version) return;
  if (body) el('#error').textContent = '';
  if (!el('#mats').children.length) for (const state of result) {
    const btn = document.createElement('button');
    btn.dataset.mat = state.mat.id;
    el('#mats').append(btn);
  }
  for (const state of result) {
    const button = el('[data-mat="' + state.mat.id + '"]');
    button.classList.toggle('selected', state.mat.id === matId);
    button.textContent = 'Ковёр ' + state.mat.name + ' · ' + (state.offline ? 'пауза' : state.score.join(' : '));
  }
  const s = result.find(x => x.mat.id === matId);
  const f = s.fight;
  el('#fight').textContent = '№' + f.fightNumber + ' · ' + f.weightCategoryName + ' · Порт ' + s.mat.port + (f.isCompleted ? ' · Итог подтверждён' : '');
  el('#time').textContent = Math.floor(s.seconds / 60) + ':' + String(s.seconds % 60).padStart(2, '0');
  el('#period').textContent = s.break ? 'ПЕРЕРЫВ' : 'ПЕРИОД ' + s.period;
  el('[data-op="clock"]').textContent = s.running ? 'Стоп' : 'Старт';
  el('[data-op="mode"]').textContent = s.countUp ? 'Считать назад' : 'Считать вперёд';
  el('[data-op="auto"]').textContent = s.auto != null ? 'Остановить сценарий' : 'Автоигра';
  el('[data-op="reverse"]').textContent = s.reversed ? 'Вернуть порядок углов' : 'Поменять порядок углов в UDP';
  el('[data-op="offline"]').textContent = s.offline ? 'Восстановить связь' : 'Отключить связь';
  for (const [i, box] of [...el('#athletes').children].entries()) {
    const key = 'fighter' + (i + 1);
    if (previous !== f.id) box.querySelector('input').value = f[key + 'GivenName'] + ' ' + f[key + 'FamilyName'];
    box.querySelector('b').textContent = s.score[i];
    box.querySelector('[data-op="warning"]').textContent = 'Предупреждения · ' + s.warnings[i];
    for (const k of ['advantage', 'winner']) box.querySelector('[data-op="' + k + '"]').classList.toggle('selected', s[k] === i + 1);
  }
  previous = f.id;
}
const fail = error => { el('#error').textContent = error.message; };
document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { mat, op, value } = button.dataset;
  if (mat) { matId = mat; refresh().catch(fail); return; }
  const corner = button.closest('[data-corner]')?.dataset.corner;
  refresh({ matId, op, corner: corner && +corner, value: op === 'names'
    ? [el('#red input').value, el('#blue input').value] : op === 'time' ? +el('#seconds').value : value && +value }).catch(fail);
});
refresh().catch(fail);
setInterval(() => refresh().catch(fail), 1000);
