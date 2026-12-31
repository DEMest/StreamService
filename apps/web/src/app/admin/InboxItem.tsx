import { ArrowCounterClockwise, CheckCircle } from '@phosphor-icons/react';
import { ConsentBadge } from '@/components/ConsentBadge';
import { RemoveButton } from './RemoveButton';

type InboxEntry = {
  status: string;
  createdAt: string;
  consentAt: string | null;
  consentVersion: string | null;
};

export function InboxItem({ item, title, status, action, question, onToggle, onRemove, error, children }: {
  item: InboxEntry;
  title: string;
  status: string;
  action: string;
  question: string;
  onToggle: () => void;
  onRemove: () => void;
  error?: Error | null;
  children: React.ReactNode;
}) {
  const isNew = item.status === 'new';
  return (
    <article className="studio-panel space-y-4">
      <div className="admin-row">
        <div className="flex items-center gap-3 flex-wrap min-w-0">
          <h2 className="admin-name">{title}</h2>
          <span className={isNew ? 'admin-tag new' : 'admin-tag'}>{status}</span>
        </div>
        <time dateTime={item.createdAt} className="text-sm text-studio-muted">
          {new Date(item.createdAt).toLocaleString('ru-RU', {
            day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
          })}
        </time>
      </div>
      {children}
      <div className="admin-row">
        <ConsentBadge consentAt={item.consentAt} consentVersion={item.consentVersion} />
        <div className="admin-actions">
          <button type="button" className={isNew ? 'studio-action' : 'studio-button'} onClick={onToggle}>
            {isNew ? <><CheckCircle size={18} />{action}</> : <><ArrowCounterClockwise size={18} />Вернуть в новые</>}
          </button>
          <RemoveButton question={question} onRemove={onRemove} />
        </div>
      </div>
      {error && <p role="alert">{error.message}</p>}
    </article>
  );
}
