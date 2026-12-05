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
 * Suppresses the native browser right-click context menu across the entire application
 * (all screens, overlays, HUD, pause/result modals, `?view=char`) while preserving it
 * inside editable text inputs and allowing right-drag camera/model rotation to proceed.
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

  target.addEventListener('contextmenu', onContextMenu);

  return {
    dispose(): void {
      target.removeEventListener('contextmenu', onContextMenu);
    },
  };
}
