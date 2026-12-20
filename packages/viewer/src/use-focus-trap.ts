import { useEffect, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Some input methods report 229 on the key that ends composition.
export function isCompositionKey(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') {
    return true;
  }
  // Range inputs keep single-key shortcuts working; text-like inputs capture typing.
  return target instanceof HTMLInputElement && target.type !== 'range';
}

/**
 * The key a single-key shortcut should match. A Korean or other non-Latin input method reports
 * its own character in `key`, so the physical key decides there. Latin layouts keep `key`, which
 * respects layouts such as Dvorak. Letters come back in lower case; Shift is read separately.
 */
export function shortcutKey(event: KeyboardEvent): string {
  const { key } = event;
  if (key.length === 1 && key.charCodeAt(0) < 128) {
    return key.toLowerCase();
  }
  const physical = /^Key([A-Z])$/.exec(event.code);
  return physical?.[1] ? physical[1].toLowerCase() : key;
}

/**
 * Keeps Tab focus inside the container while active, moves focus in on activation, and
 * returns it to the previously focused element on deactivation.
 */
export function useFocusTrap(containerRef: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    const container = containerRef.current;
    if (!active || !container) {
      return;
    }

    const previous = document.activeElement;
    // Elements opted out of the Tab order (tabindex="-1") must not become the wrap-around ends.
    const focusables = () =>
      Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.tabIndex >= 0,
      );
    if (!container.contains(previous)) {
      focusables()[0]?.focus();
    }
    // A click on plain text inside the dialog must leave focus in the dialog, where this
    // listener still sees Tab, and not on the page behind it.
    const hadTabIndex = container.hasAttribute('tabindex');
    if (!hadTabIndex) {
      container.tabIndex = -1;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') {
        return;
      }
      const items = focusables();
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      const current = document.activeElement;
      const outside = current === container || !container.contains(current);
      if (event.shiftKey && (current === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };

    container.addEventListener('keydown', handleKeyDown);
    return () => {
      container.removeEventListener('keydown', handleKeyDown);
      if (!hadTabIndex) {
        container.removeAttribute('tabindex');
      }
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus();
      }
    };
  }, [containerRef, active]);
}
