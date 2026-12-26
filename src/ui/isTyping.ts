/** Whether a control has a use of its own for plain letters. A slider only needs the arrow, Home, End and Page keys. */
export const isTyping = (target: EventTarget | null): boolean =>
  (target instanceof HTMLInputElement && target.type !== 'range') ||
  target instanceof HTMLTextAreaElement ||
  target instanceof HTMLSelectElement
