"use client";

import { useMemo, useRef, useState } from "react";
import { useApp } from "./StoreProvider";
import { Modal } from "./Modal";
import { fetchModels, testConnection } from "@/lib/llm";
import {
  PROVIDERS,
  detectProvider,
  modelOptions,
  providerById,
  providerForBaseUrl,
  type ProviderId,
} from "@/lib/providers";
import { activeProfile } from "@/lib/store";
import { tierLabel } from "@/lib/stages";
import type { ApiProfile } from "@/lib/types";
import { formatBytes, formatDate, uid } from "@/lib/utils";

type Draft = {
  id: string | null;
  name: string;
  providerId: ProviderId | "auto";
  providerManual: boolean;
  baseUrl: string;
  apiKey: string;
  model: string;
  tier: ApiProfile["tier"];
};

export function SettingsDialog() {
  const { store, state } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState("");
  const [modelMessage, setModelMessage] = useState("");
  const [remoteModels, setRemoteModels] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [importMessage, setImportMessage] = useState("");

  const profiles = state.apiProfiles;
  const active = activeProfile(state);
  const bytes = useMemo(
    () => store.storageBytes(),
    [store, state.sessions, state.profile],
  );

  const resolvedProvider = draft
    ? draft.providerId === "auto"
      ? detectProvider(draft.apiKey)
      : providerById(draft.providerId)
    : null;
  const options = resolvedProvider
    ? modelOptions(resolvedProvider, remoteModels)
    : [];
  const note = draft
    ? draft.providerId === "auto"
      ? "粘贴 Key 后自动识别；识别不出就手动选接口。"
      : resolvedProvider?.note || ""
    : "";

  function startEdit(profile?: ApiProfile) {
    setMessage("");
    setModelMessage("");
    setRemoteModels([]);
    if (profile) {
      const matched = providerForBaseUrl(profile.baseUrl);
      setDraft({
        id: profile.id,
        name: profile.name,
        providerId: matched.id,
        providerManual: true,
        baseUrl: profile.baseUrl,
        apiKey: profile.apiKey,
        model: profile.model,
        tier: profile.tier,
      });
    } else {
      setDraft({
        id: null,
        name: "",
        providerId: "auto",
        providerManual: false,
        baseUrl: "",
        apiKey: "",
        model: "",
        tier: "auto",
      });
    }
  }

  function handleKeyChange(value: string) {
    setRemoteModels([]);
    setModelMessage("");
    setMessage("");
    setDraft((prev) => {
      if (!prev) return prev;
      const next = { ...prev, apiKey: value };
      if (!prev.providerManual) {
        const detected = detectProvider(value);
        if (detected.id !== "custom") {
          next.providerId = detected.id;
          next.baseUrl = detected.baseUrl;
          next.model = detected.defaultModel;
          next.name = prev.name || detected.label;
        } else if (!value.trim()) {
          next.providerId = "auto";
          next.baseUrl = "";
          next.model = "";
        }
      }
      return next;
    });
  }

  function handleProviderChange(value: string) {
    setRemoteModels([]);
    setModelMessage("");
    setDraft((prev) => {
      if (!prev) return prev;
      if (value === "auto") {
        const detected = detectProvider(prev.apiKey);
        if (detected.id === "custom") {
          return { ...prev, providerId: "auto", providerManual: false };
        }
        return {
          ...prev,
          providerId: detected.id,
          providerManual: false,
          baseUrl: detected.baseUrl,
          model: detected.defaultModel,
          name: prev.name || detected.label,
        };
      }
      const provider = providerById(value);
      return {
        ...prev,
        providerId: provider.id,
        providerManual: true,
        baseUrl: provider.baseUrl,
        model: provider.defaultModel,
        name: prev.name || provider.label,
      };
    });
  }

  async function loadModels() {
    if (!draft) return;
    if (!draft.apiKey.trim() || !draft.baseUrl.trim()) {
      setModelMessage("先填 Key 和接口地址。");
      return;
    }
    setLoadingModels(true);
    setModelMessage("正在向接口要模型列表…");
    try {
      const models = await fetchModels({
        baseUrl: draft.baseUrl,
        apiKey: draft.apiKey,
      });
      setRemoteModels(models);
      if (!models.length) {
        setModelMessage("接口没有返回模型列表，先用默认模型。");
        return;
      }
      const preferred =
        [draft.model, resolvedProvider?.defaultModel].find(
          (model) => model && models.includes(model),
        ) || models[0];
      setDraft((prev) => (prev ? { ...prev, model: preferred } : prev));
      setModelMessage(`找到 ${models.length} 个模型，已选 ${preferred}`);
    } catch (error) {
      setModelMessage(
        (error as Error)?.message || "这个接口不支持模型列表，先用默认模型。",
      );
    } finally {
      setLoadingModels(false);
    }
  }

  async function testDraft() {
    if (!draft) return;
    if (!draft.baseUrl.trim() || !draft.apiKey.trim() || !draft.model.trim()) {
      setMessage("接口地址、Key、模型名都要有。");
      return;
    }
    setTesting(true);
    setMessage("连接中…");
    const result = await testConnection({
      id: draft.id || uid("tmp"),
      name: draft.name || draft.model,
      baseUrl: draft.baseUrl,
      apiKey: draft.apiKey,
      model: draft.model,
      tier: draft.tier,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    setTesting(false);
    setMessage(result.ok ? `连接正常：${result.message}` : `连不上：${result.message}`);
  }

  function saveDraft() {
    if (!draft) return;
    if (!draft.baseUrl.trim() || !draft.model.trim()) {
      setMessage(
        draft.providerId === "custom"
          ? "自定义接口要在高级设置里填 Base URL 和模型名。"
          : "先粘贴 Key，让接口和模型自动识别。",
      );
      return;
    }
    if (!draft.apiKey.trim()) {
      setMessage("API Key 也要填。");
      return;
    }
    store.saveApiProfile({
      id: draft.id,
      name: draft.name || resolvedProvider?.label || draft.model,
      baseUrl: draft.baseUrl,
      apiKey: draft.apiKey,
      model: draft.model,
      tier: draft.tier,
    });
    setDraft(null);
    setMessage("");
    store.warn("接口配置已保存");
  }

  function exportBackup() {
    const { filename, content } = store.exportBackup();
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    store.warn(
      state.ui.includeKeysInExport ? "已导出（含 Key）" : "已导出（不含 Key）",
    );
  }

  async function importBackup(file: File) {
    const text = await file.text();
    const result = store.importBackup(text);
    setImportMessage(result.message);
    if (result.ok) store.warn(result.message);
  }

  return (
    <Modal onClose={() => store.closeSettings()} wide label="设置">
      <div className="modal-head">
        <div>
          <h2 className="modal-title">设置</h2>
          <p className="mut-sm" style={{ marginTop: 4 }}>
            Key 只存在这台设备的浏览器里，不会上传到我们的服务器。
          </p>
          {typeof window !== "undefined" && window.__SCAFFOLD_STANDALONE__ ? (
            <p className="mut-sm">
              分享版：浏览器直接请求你填的接口；少数不允许跨域（CORS）的接口会连不上。
            </p>
          ) : null}
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => store.closeSettings()}
          aria-label="关闭"
        >
          ✕
        </button>
      </div>

      <section className="settings-section">
        <div className="row" style={{ alignItems: "baseline" }}>
          <h3 className="section-title">模型接口</h3>
          <span className="grow" />
          <button
            type="button"
            className="btn sm primary"
            onClick={() => startEdit()}
          >
            加一个
          </button>
        </div>

        <div className="api-list">
          {profiles.length ? (
            profiles.map((profile) => {
              const isActive = active?.id === profile.id;
              return (
                <div
                  className={`api-card${isActive ? " active" : ""}`}
                  key={profile.id}
                >
                  <button
                    type="button"
                    className="api-main"
                    onClick={() => store.setActiveProfile(profile.id)}
                    aria-pressed={isActive}
                  >
                    <span className={`dot ${isActive ? "ok" : ""}`} />
                    <span className="api-name">{profile.name || profile.model}</span>
                    <span className="mut-sm">
                      {profile.model} · {profile.baseUrl}
                    </span>
                    <span className="chip">{tierLabel(profile.tier)}</span>
                    {profile.lastTest ? (
                      <span
                        className={`chip ${profile.lastTest.ok ? "ok" : "warn"}`}
                      >
                        {profile.lastTest.ok ? "连接正常" : "连接失败"}
                      </span>
                    ) : null}
                  </button>
                  <div className="api-actions">
                    <button
                      type="button"
                      className="btn sm quiet"
                      onClick={() => void store.testApiProfile(profile.id)}
                    >
                      测试
                    </button>
                    <button
                      type="button"
                      className="btn sm quiet"
                      onClick={() => startEdit(profile)}
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      className="btn sm quiet danger"
                      onClick={() => {
                        if (window.confirm(`删除「${profile.name}」？`)) {
                          store.deleteApiProfile(profile.id);
                        }
                      }}
                    >
                      删除
                    </button>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="empty" style={{ padding: "12px 0" }}>
              <p>还没有接口。粘贴一个 Key 开始。</p>
            </div>
          )}
        </div>

        {draft ? (
          <div className="api-form">
            <label className="field">
              <span className="field-label">API Key</span>
              <input
                className="input"
                type="password"
                value={draft.apiKey}
                placeholder="只填 Key 即可；接口和模型会自动识别"
                autoFocus
                onChange={(event) => handleKeyChange(event.target.value)}
              />
            </label>

            <div className="row" style={{ alignItems: "flex-end", gap: 10 }}>
              <label className="field" style={{ flex: "0 0 170px", margin: 0 }}>
                <span className="field-label">接口（自动）</span>
                <select
                  className="select"
                  value={draft.providerId}
                  onChange={(event) => handleProviderChange(event.target.value)}
                >
                  <option value="auto">自动识别</option>
                  {PROVIDERS.map((provider) => (
                    <option value={provider.id} key={provider.id}>
                      {provider.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field" style={{ flex: 1, minWidth: 170, margin: 0 }}>
                <span className="field-label">模型</span>
                <input
                  className="input"
                  list="model-options"
                  value={draft.model}
                  placeholder="自动填入，也可以自己改"
                  onChange={(event) =>
                    setDraft({ ...draft, model: event.target.value })
                  }
                />
                <datalist id="model-options">
                  {options.map((model) => (
                    <option value={model} key={model} />
                  ))}
                </datalist>
              </label>

              <button
                type="button"
                className="btn"
                onClick={() => void loadModels()}
                disabled={loadingModels}
              >
                {loadingModels ? "获取中…" : "获取模型"}
              </button>
            </div>

            <label className="field" style={{ marginTop: 10 }}>
              <span className="field-label">名称（可选）</span>
              <input
                className="input"
                value={draft.name}
                placeholder="例如：DeepSeek 主力"
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
              />
            </label>

            <p className="api-resolved">
              将使用：<b>{draft.baseUrl || "待填"}</b>
              <span> · </span>
              <b>{draft.model || "待选"}</b>
            </p>

            {note ? <p className="field-hint">{note}</p> : null}
            {modelMessage ? (
              <p className="field-hint">{modelMessage}</p>
            ) : null}

            <details
              className="api-advanced"
              open={draft.providerId === "custom" || undefined}
            >
              <summary>高级设置</summary>
              <label className="field">
                <span className="field-label">接口地址（Base URL）</span>
                <input
                  className="input"
                  value={draft.baseUrl}
                  placeholder="https://api.example.com/v1"
                  onChange={(event) =>
                    setDraft({ ...draft, baseUrl: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span className="field-label">能力档位</span>
                <select
                  className="select"
                  value={draft.tier}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      tier: event.target.value as ApiProfile["tier"],
                    })
                  }
                >
                  <option value="auto">自动判断</option>
                  <option value="strong">强模型</option>
                  <option value="standard">标准</option>
                  <option value="lite">小模型（精简流程）</option>
                </select>
              </label>
            </details>

            <div className="row">
              <button type="button" className="btn primary" onClick={saveDraft}>
                保存
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void testDraft()}
                disabled={testing}
              >
                {testing ? "连接中…" : "测试连接"}
              </button>
              <button
                type="button"
                className="btn quiet"
                onClick={() => {
                  setDraft(null);
                  setMessage("");
                  setModelMessage("");
                }}
              >
                取消
              </button>
              {message ? <span className="mut-sm">{message}</span> : null}
            </div>
          </div>
        ) : message ? (
          <p className="mut-sm">{message}</p>
        ) : null}
      </section>

      <hr className="divider" />

      <section className="settings-section">
        <h3 className="section-title">数据</h3>
        <p className="mut-sm" style={{ margin: "4px 0 10px" }}>
          判断、记忆、接口都在本机；换浏览器不会自动同步。
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={exportBackup}>
            导出备份
          </button>
          <label className="check">
            <input
              type="checkbox"
              checked={state.ui.includeKeysInExport}
              onChange={(event) => store.setIncludeKeys(event.target.checked)}
            />
            包含 API Key
          </label>
          <button
            type="button"
            className="btn"
            onClick={() => fileRef.current?.click()}
          >
            导入备份
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importBackup(file);
              event.target.value = "";
            }}
          />
          {importMessage ? (
            <span className="mut-sm">{importMessage}</span>
          ) : null}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              if (
                window.confirm(
                  "清空所有判断、记忆和接口配置？可以先导出备份。",
                )
              ) {
                store.clearAll();
                store.closeSettings();
              }
            }}
          >
            清空本地数据
          </button>
          <span className="mut-sm">占用约 {formatBytes(bytes)}</span>
        </div>
      </section>

      <hr className="divider" />

      <section className="settings-section">
        <h3 className="section-title">关于</h3>
        <p className="mut-sm">
          认知脚手架 v1.0 · 当前接口：
          {active ? `${active.name} · ${active.model}` : "未配置"}
          {active?.updatedAt ? ` · ${formatDate(active.updatedAt)}` : ""}
        </p>
      </section>
    </Modal>
  );
}
