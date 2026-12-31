import { FormLoading } from '@/components/FormLoading';

export function AdminStatus({ pending, error, retry, children }: {
  pending: boolean;
  error: Error | null;
  retry: () => void;
  children?: React.ReactNode;
}) {
  if (pending) return <FormLoading>Загрузка…</FormLoading>;
  if (error) return (
    <div role="alert" className="admin-status">
      <p>Не удалось загрузить данные.</p>
      <button type="button" className="studio-button" onClick={() => retry()}>Повторить</button>
    </div>
  );
  return children ? <div className="admin-status">{children}</div> : null;
}
