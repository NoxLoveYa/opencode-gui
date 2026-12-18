import React from 'react';
import { isDesktopShell } from '@/lib/desktop';
import { isTerminalEventTarget } from '@/lib/terminalFocus';
import { routeZoomCommand } from '@/lib/zoomCommands';
import { DEFAULT_EDITOR_FONT_SIZE, useUIStore } from '@/stores/useUIStore';

interface ThemeProviderProps {
  children: React.ReactNode;
}

export const ThemeProvider: React.FC<ThemeProviderProps> = ({ children }) => {
  const fontSize = useUIStore((state) => state.fontSize);
  const applyTypography = useUIStore((state) => state.applyTypography);
  const padding = useUIStore((state) => state.padding);
  const applyPadding = useUIStore((state) => state.applyPadding);
  const widgetCorners = useUIStore((state) => state.widgetCorners);
  const applyWidgetCorners = useUIStore((state) => state.applyWidgetCorners);

  React.useLayoutEffect(() => {
    applyTypography();
    applyPadding();
    applyWidgetCorners();
  }, [fontSize, applyTypography, padding, applyPadding, widgetCorners, applyWidgetCorners]);

  React.useEffect(() => {
    type ZoomAction = 'zoom-in' | 'zoom-out' | 'zoom-reset';
    // Zooms the font of whatever `element` is in: terminal, editor or the interface.
    const applyZoom = (action: ZoomAction, element: Element | null) => {
      if (element?.tagName === 'WEBVIEW' || element?.closest('webview')) return;
      const state = useUIStore.getState();
      const isTerminal = isTerminalEventTarget(element)
        || element?.matches('[data-terminal-hidden-input="true"]') === true;
      // The rendered Markdown preview is sized by the editor font too.
      const isEditor = element?.closest('.cm-editor, .oc-file-preview') != null
        && element?.closest('[data-chat-input="true"]') == null;
      if (action === 'zoom-reset') {
        if (isTerminal) state.setTerminalFontSize(14);
        else if (isEditor) state.setEditorFontSize(DEFAULT_EDITOR_FONT_SIZE);
        else state.setFontSize(100);
      } else if (isTerminal) {
        state.setTerminalFontSize(state.terminalFontSize + (action === 'zoom-in' ? 1 : -1));
      } else if (isEditor) {
        state.setEditorFontSize(state.editorFontSize + (action === 'zoom-in' ? 1 : -1));
      } else {
        state.setFontSize(state.fontSize + (action === 'zoom-in' ? 10 : -10));
      }
    };

    const handleZoom = (event: Event) => {
      if (!(event instanceof CustomEvent)) return;
      const action = event.detail;
      if (action !== 'zoom-in' && action !== 'zoom-out' && action !== 'zoom-reset') return;
      if (routeZoomCommand(action)) return;
      applyZoom(action, document.activeElement);
    };
    window.addEventListener('openchamber:zoom', handleZoom);

    // Ctrl+wheel and trackpad pinch (a wheel event with ctrlKey) zoom the desktop app.
    // Other runtimes keep the browser's own behavior. Chromium page zoom is off in the Electron shell.
    let removeWheel: (() => void) | undefined;
    if (isDesktopShell()) {
      const NOTCH_PX = 50; // a single event this large is one mouse-wheel notch
      const PINCH_STEP_PX = 40; // trackpad pinch sends many small deltas
      const GESTURE_GAP_MS = 250;
      let accumulated = 0;
      let lastWheelAt = 0;
      const handleWheel = (event: WheelEvent) => {
        // Image and diagram viewers zoom on Ctrl+wheel themselves and call preventDefault.
        if (!event.ctrlKey || event.defaultPrevented || event.deltaY === 0) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('webview')) return;
        event.preventDefault();
        const pixels = event.deltaY * (event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1);
        const now = Date.now();
        if (now - lastWheelAt > GESTURE_GAP_MS || Math.sign(pixels) !== Math.sign(accumulated)) accumulated = 0;
        lastWheelAt = now;
        if (Math.abs(pixels) >= NOTCH_PX) {
          accumulated = 0;
          applyZoom(pixels < 0 ? 'zoom-in' : 'zoom-out', target);
          return;
        }
        accumulated += pixels;
        while (Math.abs(accumulated) >= PINCH_STEP_PX) {
          applyZoom(accumulated < 0 ? 'zoom-in' : 'zoom-out', target);
          accumulated -= Math.sign(accumulated) * PINCH_STEP_PX;
        }
      };
      window.addEventListener('wheel', handleWheel, { passive: false });
      removeWheel = () => window.removeEventListener('wheel', handleWheel);
    }

    return () => {
      window.removeEventListener('openchamber:zoom', handleZoom);
      removeWheel?.();
    };
  }, []);

  return <>{children}</>;
};
