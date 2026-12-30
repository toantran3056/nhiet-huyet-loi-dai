import { describe, expect, it } from 'vitest';
import { attachGlobalContextMenuGuard } from '../contextMenuGuard';

type Listener = (e: Event) => void;

function makeFakeWindow() {
  const listeners = new Map<string, Set<Listener>>();
  const captureFlags = new Map<string, boolean>();
  const win = {
    addEventListener(type: string, fn: Listener, capture?: boolean | AddEventListenerOptions) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
      captureFlags.set(type, capture === true || (typeof capture === 'object' && capture?.capture === true));
    },
    removeEventListener(type: string, fn: Listener) {
      listeners.get(type)?.delete(fn);
    },
    isCapture(type: string) {
      return captureFlags.get(type) === true;
    },
    dispatch(type: string, event: Record<string, unknown>) {
      let prevented = false;
      const ev = {
        ...event,
        preventDefault() {
          prevented = true;
        },
      } as unknown as Event;
      for (const fn of listeners.get(type) ?? []) fn(ev);
      return prevented;
    },
  };
  return win;
}

describe('56/76 global text selection and context menu guard', () => {
  it('blocks selectstart, dragstart, contextmenu (capture phase), and Ctrl/Cmd+A on non-editable UI elements', () => {
    const win = makeFakeWindow();
    const guard = attachGlobalContextMenuGuard(win as unknown as Window);
    const div = { tagName: 'DIV' };

    expect(win.isCapture('contextmenu')).toBe(true);
    expect(win.dispatch('selectstart', { target: div })).toBe(true);
    expect(win.dispatch('dragstart', { target: div })).toBe(true);
    expect(win.dispatch('contextmenu', { target: div })).toBe(true);
    expect(win.dispatch('keydown', { target: div, ctrlKey: true, key: 'a' })).toBe(true);
    expect(win.dispatch('keydown', { target: div, metaKey: true, key: 'A' })).toBe(true);
    expect(win.dispatch('keydown', { target: div, ctrlKey: false, key: 'a' })).toBe(false);

    guard.dispose();
    expect(win.dispatch('selectstart', { target: div })).toBe(false);
  });

  it('preserves text selection and Ctrl+A inside editable inputs and textareas', () => {
    const win = makeFakeWindow();
    const guard = attachGlobalContextMenuGuard(win as unknown as Window);
    const textInput = { tagName: 'INPUT', type: 'text' };
    const textarea = { tagName: 'TEXTAREA' };

    expect(win.dispatch('selectstart', { target: textInput })).toBe(false);
    expect(win.dispatch('contextmenu', { target: textInput })).toBe(false);
    expect(win.dispatch('keydown', { target: textInput, ctrlKey: true, key: 'a' })).toBe(false);
    expect(win.dispatch('selectstart', { target: textarea })).toBe(false);
    expect(win.dispatch('keydown', { target: textarea, ctrlKey: true, key: 'a' })).toBe(false);

    guard.dispose();
  });
});
