import { useEffect, useRef, useState } from 'react';
import { announce } from '../announce';

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection-based copy below.
  }

  // Reports are opened from file:// where the async clipboard API can be unavailable.
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

/** A list repeats the button. With `listed`, each name also holds the start of what it copies. */
export function CopyButton({
  value,
  label,
  listed = false,
}: {
  value: string;
  label: string;
  listed?: boolean;
}) {
  const name = `Copy ${label}${listed ? ` ${value.slice(0, 80)}` : ''}`;
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const handleClick = () => {
    void writeClipboard(value).then((copied) => {
      setState(copied ? 'copied' : 'failed');
      announce(copied ? `Copied ${label}` : 'Copy failed');
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setState('idle'), 1600);
    });
  };

  return (
    <button
      type="button"
      className={`copy-button ${state === 'copied' ? 'copy-button--done' : ''}`}
      aria-label={name}
      title={name}
      onClick={handleClick}
    >
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy'}
    </button>
  );
}
