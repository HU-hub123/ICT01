"use client";

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Store } from "@/lib/store";
import type { AppState } from "@/lib/types";

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const ref = useRef<Store | null>(null);
  if (!ref.current) ref.current = new Store();
  const store = ref.current;

  useEffect(() => {
    store.boot();
  }, [store]);

  return (
    <StoreContext.Provider value={store}>{children}</StoreContext.Provider>
  );
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error("StoreProvider 没有挂上");
  return store;
}

export function useApp(): { store: Store; state: AppState } {
  const store = useStore();
  const state = useSyncExternalStore(
    store.subscribe,
    store.getState,
    store.getServerState,
  );
  return { store, state };
}
