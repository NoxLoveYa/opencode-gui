import React from 'react';
import { desktopWindowMaterialOpacitySchema, desktopWindowMaterialSchema, isDesktopLocalOriginActive, isWindowsDesktopShell } from '@/lib/desktop';
import { setDesktopWindowMaterial } from '@/lib/desktopNative';
import { useWindowTransparency } from '@/lib/windowTransparency';
import { useUIStore } from '@/stores/useUIStore';

/**
 * Native Mica/Acrylic backdrop for the main desktop window (Windows only).
 *
 * Two halves move together: the shell paints the DWM backdrop behind the
 * window, and CSS makes the app background translucent so it shows through.
 * Every other runtime is an explicit no-op, and the mini-chat window never
 * mounts this hook so it stays opaque.
 *
 * The native window transparency toggle (`WorkspaceFrame`, `windows-acrylic.mjs`)
 * owns the backdrop while it is on: this hook then does nothing, and never tells
 * the shell to clear a backdrop it does not own.
 */
export function useWindowMaterialEffect(): void {
  const material = useUIStore((state) => state.desktopWindowMaterial);
  const opacity = useUIStore((state) => state.desktopWindowMaterialOpacity);
  const windowTransparency = useWindowTransparency();

  React.useEffect(() => {
    const root = document.documentElement;
    const normalized = desktopWindowMaterialSchema.parse(material);
    const clamped = desktopWindowMaterialOpacitySchema.parse(opacity);
    const local = isWindowsDesktopShell() && isDesktopLocalOriginActive();
    const active = local && !windowTransparency && normalized !== 'off';

    if (!active) {
      delete root.dataset.windowMaterial;
      root.style.removeProperty('--oc-window-material-opacity');
      if (local && !windowTransparency) {
        void setDesktopWindowMaterial('off');
      }
      return;
    }

    root.dataset.windowMaterial = normalized;
    root.style.setProperty('--oc-window-material-opacity', String(clamped / 100));
    void setDesktopWindowMaterial(normalized);
  }, [material, opacity, windowTransparency]);
}
