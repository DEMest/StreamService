import { useEffect, useState } from 'react';

type InvitationKey = 'executorInvitation' | 'secretaryInvitation' | 'secretaryApplication';

export function useInvitationLink(key: InvitationKey) {
  const [token, setToken] = useState('');
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Подтверждение почты во второй вкладке перезагружает профиль в первой.
  // Не передаём одноразовую ссылку в адрес входа или в общий кэш запросов.
  function remember(value: string, name = '') {
    setToken(value);
    setNickname(name);
    setError('');
    setNotice('');
    try {
      if (value) sessionStorage.setItem(key, value);
      else sessionStorage.removeItem(key);
      if (name) sessionStorage.setItem(key + ':nickname', name);
      else sessionStorage.removeItem(key + ':nickname');
    } catch { /* Пока вкладка открыта, достаточно состояния формы. */ }
  }

  useEffect(() => {
    function readInvitation() {
      const params = new URLSearchParams(window.location.hash?.slice(1));
      if (!params.has(key)) return;
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
      const value = params.get(key) ?? '';
      const actions = ['secretaryInvitation', 'secretaryApplication', 'executorInvitation', 'verifyEmail', 'resetPassword'];
      if (!/^[A-Za-z0-9_-]{43}$/.test(value) || actions.flatMap(action => params.getAll(action)).length !== 1) {
        remember('');
        setError('Ссылка приглашения повреждена. Откройте её ещё раз.');
        return;
      }
      remember(value, key === 'executorInvitation' ? params.get('nickname')?.trim().slice(0, 80) : '');
    }
    try {
      const saved = sessionStorage.getItem(key);
      if (saved) {
        setToken(saved);
        setNickname(sessionStorage.getItem(key + ':nickname') ?? '');
      }
    } catch { /* Хранилище недоступно. */ }
    readInvitation();
    window.addEventListener('hashchange', readInvitation);
    return () => window.removeEventListener('hashchange', readInvitation);
  }, [key]);

  return { token, nickname, error, setError, notice, setNotice, close: () => remember('') };
}
