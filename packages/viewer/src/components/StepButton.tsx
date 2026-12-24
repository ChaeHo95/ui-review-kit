import type { ButtonHTMLAttributes } from 'react';

/**
 * A button that moves one step and can reach the end while it has the focus. A `disabled` button
 * would lose the focus there, so the end is only marked, and a further click does nothing.
 */
export function StepButton({
  atEnd,
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { atEnd: boolean }) {
  return (
    <button
      type="button"
      {...props}
      aria-disabled={atEnd || undefined}
      onClick={atEnd ? undefined : onClick}
    />
  );
}
