import { isVSCodeRuntime } from '@/lib/desktop';
import { isCapacitorApp } from '@/lib/platform';
import { isMobileSurfaceRuntime } from '@/lib/runtimeSurface';

export const mascotModesAvailable = (): boolean => !isVSCodeRuntime() && !isMobileSurfaceRuntime() && !isCapacitorApp();
