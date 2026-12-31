import { useSyncExternalStore } from 'react';

export function createStore(value) {
  const listeners = new Set();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: () => value,
    set: (next) => {
      if (Object.is(value, next)) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
  };
}

export const useStore = (store, select = (value) => value) => useSyncExternalStore(store.subscribe, () => select(store.get()));
