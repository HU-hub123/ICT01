"use client";

import { useEffect } from "react";
import { useApp } from "./StoreProvider";

export function Toast() {
  const { store, state } = useApp();
  const notice = state.runtime.notice;

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => store.clearNotice(notice.id), 3200);
    return () => clearTimeout(timer);
  }, [notice, store]);

  if (!notice) return null;
  return (
    <div className="toast-wrap" aria-live="polite">
      <div className="toast" key={notice.id}>
        {notice.text}
      </div>
    </div>
  );
}
