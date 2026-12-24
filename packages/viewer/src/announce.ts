let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * Speaks a message through the status element that `App` renders. A screen reader says nothing on
 * its own when content changes away from the focus.
 */
export function announce(message: string): void {
  const status = document.querySelector('.announcement');
  if (!status) return;
  // The same text twice is no change, so it needs an empty moment in between.
  status.textContent = '';
  clearTimeout(timer);
  timer = setTimeout(() => {
    status.textContent = message;
  }, 50);
}
