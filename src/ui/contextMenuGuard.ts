function isEditableTextTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    type?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
    closest?: (sel: string) => unknown;
  };
  if (el.isContentEditable) return true;
  if (typeof el.getAttribute === 'function') {
    const ce = el.getAttribute('contenteditable');
    if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true;
  }
  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]')) {
    return true;
  }
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const inputType = typeof el.type === 'string' ? el.type.toLowerCase() : 'text';
    return (
      inputType === 'text' ||
      inputType === 'search' ||
      inputType === 'email' ||
      inputType === 'url' ||
      inputType === 'password' ||
      inputType === 'tel' ||
      inputType === 'number' ||
      inputType === ''
    );
  }
  return false;
}

export interface GlobalContextMenuGuardHandle {
  dispose(): void;
}

/**
 * Suppresses the native browser right-click context menu and accidental text selection
 * (drag-select, double-click select, long-press callout, Ctrl/Cmd+A, dragstart) across the
 * entire application while preserving them inside editable text inputs.
 */
export function attachGlobalContextMenuGuard(
  target: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined = typeof window !==
  'undefined'
    ? window
    : undefined
): GlobalContextMenuGuardHandle {
  if (!target) {
    return { dispose() {} };
  }

  const onContextMenu = (e: Event): void => {
    if (isEditableTextTarget(e.target)) {
      return;
    }
    e.preventDefault();
  };

  const onSelectStart = (e: Event): void => {
    if (isEditableTextTarget(e.target)) {
      return;
    }
    e.preventDefault();
  };

  const onDragStart = (e: Event): void => {
    if (isEditableTextTarget(e.target)) {
      return;
    }
    e.preventDefault();
  };

  const onKeyDown = (e: Event): void => {
    const ke = e as KeyboardEvent;
    if (!(ke.ctrlKey || ke.metaKey)) return;
    if (typeof ke.key === 'string' && ke.key.toLowerCase() === 'a') {
      if (isEditableTextTarget(ke.target)) return;
      ke.preventDefault();
    }
  };

  target.addEventListener('contextmenu', onContextMenu, true);
  target.addEventListener('selectstart', onSelectStart, true);
  target.addEventListener('dragstart', onDragStart, true);
  target.addEventListener('keydown', onKeyDown, true);

  return {
    dispose(): void {
      target.removeEventListener('contextmenu', onContextMenu, true);
      target.removeEventListener('selectstart', onSelectStart, true);
      target.removeEventListener('dragstart', onDragStart, true);
      target.removeEventListener('keydown', onKeyDown, true);
    },
  };
}
