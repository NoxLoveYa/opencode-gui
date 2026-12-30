import React from 'react';
import { getDesktopWindowVisibility, isDesktopShell } from '@/lib/desktop';

const listeners = new Set<() => void>();
let windowShown: boolean | undefined;
const notifyVisibility = () => listeners.forEach(notify => notify());
const onWindowVisibility = (event: Event) => {
  if (!(event instanceof CustomEvent) || (event.detail !== true && event.detail !== false)) return;
  windowShown = event.detail;
  notifyVisibility();
};
const subscribe = (notify: () => void) => {
  if (!listeners.size) {
    document.addEventListener('visibilitychange', notifyVisibility);
    window.addEventListener('openchamber:window-visibility', onWindowVisibility);
    if (isDesktopShell()) {
      void getDesktopWindowVisibility().then(shown => {
        if (shown === null || windowShown !== undefined || !listeners.has(notify)) return;
        windowShown = shown;
        notifyVisibility();
      }).catch(() => {});
    }
  }
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (listeners.size) return;
    windowShown = undefined;
    document.removeEventListener('visibilitychange', notifyVisibility);
    window.removeEventListener('openchamber:window-visibility', onWindowVisibility);
  };
};
export const isWindowShown = () => !document.hidden && windowShown !== false;

const ignore = () => () => {};
const assumeShown = () => true;

/** A caller that only sometimes cares passes `false` to stop listening and read the window as shown. */
export function useWindowShown(watching = true) {
  return React.useSyncExternalStore(watching ? subscribe : ignore, watching ? isWindowShown : assumeShown, assumeShown);
}
