import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Rect } from './edges/geometry.ts';

/**
 * Dónde está cada puerto de red enchufado a su marco, para las flechas que terminan en uno. Lo
 * publica la capa que los dibuja y lo lee cada flecha por su clave: así, al arrastrar un nodo, solo
 * se vuelven a dibujar las flechas cuyo puerto se movió.
 */
export interface PortStore {
  get(key: string): Rect | undefined;
  set(next: ReadonlyMap<string, Rect>): void;
  subscribe(listener: () => void): () => void;
}

export function createPortStore(): PortStore {
  let rects = new Map<string, Rect>();
  const listeners = new Set<() => void>();
  return {
    get: (key) => rects.get(key),
    set(next) {
      let changed = next.size !== rects.size;
      const merged = new Map<string, Rect>();
      for (const [key, r] of next) {
        const prev = rects.get(key);
        // Mismo lugar → mismo objeto: quien lo lee no se entera.
        if (prev && prev.x === r.x && prev.y === r.y && prev.w === r.w && prev.h === r.h) merged.set(key, prev);
        else {
          merged.set(key, r);
          changed = true;
        }
      }
      if (!changed) return;
      rects = merged;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export const PortsContext = createContext<PortStore | null>(null);

const idle = () => () => {};

/** Rectángulo del puerto `key` (o undefined si la flecha no termina en uno). */
export function usePortRect(key: string | undefined): Rect | undefined {
  const store = useContext(PortsContext);
  return useSyncExternalStore(store?.subscribe ?? idle, () => (key && store ? store.get(key) : undefined));
}
