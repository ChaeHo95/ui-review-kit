import { useEffect, useRef } from 'react';
import { useFocusTrap } from '../use-focus-trap';

const SHORTCUT_GROUPS: Array<{ title: string; items: Array<[string, string]> }> = [
  {
    title: 'Checks',
    items: [
      ['J / K', 'Next / previous check in the list'],
      ['N / Shift+N', 'Next / previous check with an issue'],
      ['/', 'Filter routes'],
      ['S', 'Show or hide the check list'],
      ['1 to 5', 'Visual, Issues, Layout, Console, Network'],
    ],
  },
  {
    title: 'Visual comparison',
    items: [
      ['[ / ]', 'Previous / next changed region'],
      ['+ / - / 0', 'Zoom in, zoom out, fit to width'],
      ['B', 'Blink between base and head'],
      ['F', 'Expand the comparison to the full window'],
      ['Arrow keys', 'Move the slider by 1px (Shift: 10px) when it has focus'],
    ],
  },
  {
    title: 'General',
    items: [
      ['?', 'Show this help'],
      ['Esc', 'Close a dialog or the expanded comparison'],
    ],
  },
];

export function HelpDialog({
  onClose,
  shortcutsEnabled,
  onShortcutsEnabledChange,
}: {
  onClose: () => void;
  shortcutsEnabled: boolean;
  onShortcutsEnabledChange: (enabled: boolean) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="help-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="help-dialog-header">
          <h2>Keyboard shortcuts</h2>
          <button type="button" className="tool-button" onClick={onClose}>
            Close
          </button>
        </div>
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.title} className="help-group">
            <h3>{group.title}</h3>
            <dl>
              {group.items.map(([keys, description]) => (
                <div key={keys} className="help-row">
                  <dt>
                    <kbd>{keys}</kbd>
                  </dt>
                  <dd>{description}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <div className="help-setting">
          <span>
            Single-key shortcuts are {shortcutsEnabled ? 'on' : 'off'}. Turn them off if they clash
            with speech input or other assistive tools. <kbd>Esc</kbd> and slider arrow keys keep
            working.
          </span>
          <button
            type="button"
            className={`toggle-button ${shortcutsEnabled ? 'toggle-button--active' : ''}`}
            aria-pressed={shortcutsEnabled}
            onClick={() => onShortcutsEnabledChange(!shortcutsEnabled)}
          >
            Single-key shortcuts
          </button>
        </div>
      </div>
    </div>
  );
}
