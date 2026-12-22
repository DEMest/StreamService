'use client';

import { useState } from 'react';
import { ArrowsClockwise, Eye, EyeSlash, GlobeSimple, LockSimple } from '@phosphor-icons/react';
import { CopyButton } from './CopyButton';
import { useStudioConfirm } from './StudioConfirm';

export interface StreamAccessControlProps {
  isPublic: boolean;
  isLive: boolean;
  privateLink: string | null;
  onChange: (isPublic: boolean) => void;
  onRotate: () => void;
  pending: boolean;
  rotatePending: boolean;
}

export function StreamAccessControl({
  isPublic, isLive, privateLink, onChange, onRotate, pending, rotatePending,
}: StreamAccessControlProps) {
  const [shown, setShown] = useState(false);
  const busy = pending || rotatePending;
  const confirm = useStudioConfirm([busy, isPublic, isLive].join('|'));

  async function toggle() {
    if (busy) return;
    if (isPublic && isLive && !await confirm(
      'Сделать трансляцию приватной? Все текущие зрители отключатся. Смотреть можно будет только по новой ссылке-приглашению.',
      'Закрыть доступ',
    )) return;
    setShown(false);
    onChange(!isPublic);
  }

  async function rotate() {
    if (busy || !await confirm(
      'Сменить ссылку-приглашение? Старая перестанет работать сразу. Зрители со старой ссылкой отключатся.',
      'Сменить ссылку',
    )) return;
    setShown(false);
    onRotate();
  }

  return <div className="studio-privacy">
    <div>
      {isPublic ? <GlobeSimple size={22} /> : <LockSimple size={22} />}
      <div>
        <b>{isPublic ? 'Публичная трансляция' : 'Приватная трансляция'}</b>
        <p>{isPublic ? 'Видна всем в каталоге, поиске и архиве.' :
          'Доступна только по приглашению. В каталоге и поиске её нет.'}</p>
      </div>
      <button type="button" role="switch" aria-checked={isPublic} aria-label="Публичная трансляция"
        onClick={toggle} aria-disabled={busy}><span /></button>
    </div>
    {!isPublic && privateLink && <div>
      <label htmlFor="private-link">Ссылка-приглашение</label>
      <input id="private-link" readOnly value={shown ? privateLink : '••••••••••••••••'}
        onFocus={event => event.currentTarget.select()} />
      <button type="button" aria-label={shown ? 'Скрыть ссылку' : 'Показать ссылку'} aria-pressed={shown}
        onClick={() => setShown(!shown)}>{shown ? <EyeSlash size={19} /> : <Eye size={19} />}</button>
      <CopyButton label="Копировать ссылку-приглашение" value={privateLink} />
      <button type="button" onClick={rotate} aria-disabled={busy}><ArrowsClockwise size={18} /> Сменить ссылку</button>
    </div>}
  </div>;
}
