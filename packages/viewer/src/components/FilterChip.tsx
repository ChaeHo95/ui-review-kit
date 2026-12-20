import type { ReactNode } from 'react';

export function FilterChip({
  selected,
  onSelect,
  title,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button type="button" className="chip" aria-pressed={selected} title={title} onClick={onSelect}>
      {children}
    </button>
  );
}
