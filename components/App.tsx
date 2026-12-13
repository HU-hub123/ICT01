"use client";

import { useApp } from "./StoreProvider";
import { JudgeView } from "./JudgeView";
import { LedgerView } from "./LedgerView";
import { MemoryView } from "./MemoryView";
import { AngleLibraryView } from "./AngleLibraryView";
import { SettingsDialog } from "./SettingsDialog";
import { ReviewDialog } from "./ReviewDialog";
import { Toast } from "./Toast";
import { activeProfile } from "@/lib/store";
import type { View } from "@/lib/types";

const NAV: Array<{ view: View; label: string }> = [
  { view: "judge", label: "判断" },
  { view: "ledger", label: "账本" },
  { view: "memory", label: "记忆" },
  { view: "angles", label: "角度库" },
];

export function App() {
  const { store, state } = useApp();

  if (!state.ready) {
    return (
      <div className="boot">
        <div className="brand">
          认知脚手架<span className="ver-tag">v1.0</span>
        </div>
        <span className="spin" aria-hidden="true" />
        <p className="mut-sm">正在读取这台设备上的判断记录…</p>
      </div>
    );
  }

  const api = activeProfile(state);

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-in">
          <button
            type="button"
            className="brand brand-btn"
            onClick={() => store.setView("judge")}
          >
            认知脚手架<span className="ver-tag">v1.0</span>
          </button>
          <nav className="nav" aria-label="主导航">
            {NAV.map((item) => (
              <button
                key={item.view}
                type="button"
                data-nav={item.view}
                aria-current={state.view === item.view}
                onClick={() => store.setView(item.view)}
              >
                {item.label}
              </button>
            ))}
          </nav>
          <div className="topbar-right">
            <button
              type="button"
              className="model-chip"
              onClick={() => store.openSettings()}
              title={api ? `${api.baseUrl} · ${api.model}` : "还没有接入模型"}
            >
              <span className={`dot ${api ? "ok" : "warn"}`} aria-hidden="true" />
              <span>{api ? api.name || api.model : "未接模型"}</span>
            </button>
            <button
              type="button"
              className="btn primary sm"
              onClick={() => store.newSession()}
            >
              新判断
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => store.openSettings()}
              title="设置"
              aria-label="设置"
            >
              ⚙
            </button>
          </div>
        </div>
      </header>

      <main className="stage">
        {state.view === "judge" && <JudgeView />}
        {state.view === "ledger" && <LedgerView />}
        {state.view === "memory" && <MemoryView />}
        {state.view === "angles" && <AngleLibraryView />}
      </main>

      <Toast />
      {state.ui.settingsOpen && <SettingsDialog />}
      {state.ui.reviewSessionId && (
        <ReviewDialog sessionId={state.ui.reviewSessionId} />
      )}
    </div>
  );
}
