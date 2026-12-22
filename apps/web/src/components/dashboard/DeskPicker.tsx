import { CaretDown } from '@phosphor-icons/react';

// Нативный выбор занимает всё поле. Подпись переносится даже при крупном шрифте.
// Над кнопками начисления очков резервируем место под самый высокий вариант.
export function DeskPicker({ label, className, options, value, onChange, fixedHeight }: {
  label: string;
  className?: string;
  options: { id: string; text: string }[];
  value: string;
  onChange: (id: string) => void;
  fixedHeight?: boolean;
}) {
  const title = options.find(item => item.id === value)?.text;
  return <label className={className} data-long={(title?.length ?? 0) > 22}>
    <span>{label}</span>
    <span className="studio-desk-picker">
      <span aria-hidden>
        {fixedHeight ? options.map(option => <span key={option.id} className={value === option.id ? '' : 'invisible'}>
          {option.text}
        </span>) : title}
      </span>
      <CaretDown aria-hidden size={17} weight="bold" />
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(item => <option key={item.id} value={item.id}>{item.text}</option>)}
      </select>
    </span>
  </label>;
}
