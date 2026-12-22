import { Trash } from '@phosphor-icons/react';
import { useStudioConfirm } from '@/components/dashboard/StudioConfirm';

export function RemoveButton({ question, onRemove, label = 'Удалить', title }: {
  question: string;
  onRemove: () => void;
  label?: string;
  title?: string;
}) {
  const ask = useStudioConfirm();
  return (
    <button type="button" className="studio-button studio-remove" title={title} onClick={async () => {
      if (await ask(question, label)) onRemove();
    }}>
      <Trash size={17} />{label}
    </button>
  );
}
