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

type CloudResponse = {
  ok?: boolean;
  error?: string;
  code?: string;
  payload?: string;
  updatedAt?: string;
};

// 503 既可能是“没配置”，也可能是 RDS 暂时不可用；后者展示服务端的友好提示。
function unavailableMessage(data: CloudResponse | null): string {
  return data?.code === "STORE_UNAVAILABLE" && data.error
    ? data.error
    : "云同步未启用（未配置 RDS/Redis）";
}

// 与 lib/server/cloud-store.ts 的校验保持一致；不在客户端引入服务端模块。
const SYNC_CODE_RE = /^[A-Za-z0-9_-]{6,32}$/;

export function SettingsDialog() {
  const { store, state } = useApp();
  const isStandalone =
    typeof window !== "undefined" &&
    window.__SCAFFOLD_STANDALONE__ === true;
  const fileRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState("");
  const [modelMessage, setModelMessage] = useState("");
  const [remoteModels, setRemoteModels] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const [cloudCode, setCloudCode] = useState("");
  const [cloudBusy, setCloudBusy] = useState<"upload" | "restore" | null>(null);
  const [cloudMessage, setCloudMessage] = useState("");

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
      setModelMessage("Key 和地址还空着。");
      return;
    }
    setLoadingModels(true);
    setModelMessage("问一下接口有哪些模型…");
    try {
      const models = await fetchModels({
        baseUrl: draft.baseUrl,
        apiKey: draft.apiKey,
      });
      setRemoteModels(models);
      if (!models.length) {
        setModelMessage("没拿到列表，先用默认的。");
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
        (error as Error)?.message || "这个接口不给列表，先用默认的。",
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
          : "粘贴 Key，接口和模型自己认。",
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

  async function uploadToCloud() {
    if (cloudBusy) return;
    const code = cloudCode.trim();
    if (!SYNC_CODE_RE.test(code)) {
      setCloudMessage("同步口令需为 6–32 位字母、数字、下划线或短横线。");
      return;
    }
    setCloudBusy("upload");
    setCloudMessage("上传中…");
    try {
      // 云端备份一律不含 API Key，不受“包含 API Key”勾选影响。
      const { content } = store.exportBackup(false);
      const response = await fetch("/api/cloud-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, payload: content }),
      });
      const data = (await response
        .json()
        .catch(() => null)) as CloudResponse | null;
      if (response.status === 503) {
        setCloudMessage(unavailableMessage(data));
        return;
      }
      if (!response.ok || !data?.ok) {
        setCloudMessage(data?.error || `上传失败（HTTP ${response.status}）`);
        return;
      }
      setCloudMessage(`已上传到华为云 RDS（口令 ${code}）`);
    } catch {
      setCloudMessage("上传失败：网络不通，稍后再试。");
    } finally {
      setCloudBusy(null);
    }
  }

  async function restoreFromCloud() {
    if (cloudBusy) return;
    const code = cloudCode.trim();
    if (!SYNC_CODE_RE.test(code)) {
      setCloudMessage("同步口令需为 6–32 位字母、数字、下划线或短横线。");
      return;
    }
    setCloudBusy("restore");
    setCloudMessage("读取中…");
    try {
      const response = await fetch(
        `/api/cloud-sync?code=${encodeURIComponent(code)}`,
        { method: "GET", cache: "no-store" },
      );
      const data = (await response
        .json()
        .catch(() => null)) as CloudResponse | null;
      if (response.status === 503) {
        setCloudMessage(unavailableMessage(data));
        return;
      }
      if (response.status === 404) {
        setCloudMessage(data?.error || "没有找到这个同步口令对应的备份。");
        return;
      }
      if (!response.ok || !data?.ok || typeof data.payload !== "string") {
        setCloudMessage(data?.error || `恢复失败（HTTP ${response.status}）`);
        return;
      }
      const result = store.importBackup(data.payload);
      if (result.ok) {
        setCloudMessage(`已从云端恢复：${result.message}`);
        store.warn(result.message);
      } else {
        setCloudMessage(result.message);
      }
    } catch {
      setCloudMessage("恢复失败：网络不通，稍后再试。");
    } finally {
      setCloudBusy(null);
    }
  }

  return (
    <Modal onClose={() => store.closeSettings()} wide label="设置">
      <div className="modal-head">
        <div>
          <h2 className="modal-title">设置</h2>
          <p className="mut-sm" style={{ marginTop: 4 }}>
            Key 只留在这台设备。
          </p>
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
              <p>还没有接口。粘个 Key。</p>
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
                  placeholder="自动填，能改"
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
                  "判断、记忆、接口都清掉？先导出备份也行。",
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

        {!isStandalone ? (
        <div
          className="api-card"
          style={{
            flexDirection: "column",
            alignItems: "stretch",
            gap: 8,
            marginTop: 14,
          }}
        >
          <div className="row" style={{ gap: 8 }}>
            <h4 className="section-title" style={{ margin: 0, fontSize: 14 }}>
              华为云同步（RDS + Redis）
            </h4>
            <span className="chip">可选</span>
          </div>
          <p className="mut-sm" style={{ margin: 0 }}>
            云端只保存判断/记忆备份，不含 API Key；同步口令由你自己保管，用于取回数据。
          </p>
          <div className="row" style={{ gap: 8 }}>
            <input
              className="input"
              value={cloudCode}
              placeholder="6–32 位字母数字"
              autoComplete="off"
              spellCheck={false}
              maxLength={32}
              disabled={Boolean(cloudBusy)}
              aria-label="同步口令"
              style={{ flex: 1, minWidth: 180 }}
              onChange={(event) => {
                setCloudCode(event.target.value);
                if (cloudMessage) setCloudMessage("");
              }}
            />
            <button
              type="button"
              className="btn sm primary"
              onClick={() => void uploadToCloud()}
              disabled={Boolean(cloudBusy)}
            >
              {cloudBusy === "upload" ? "上传中…" : "上传到云端"}
            </button>
            <button
              type="button"
              className="btn sm"
              onClick={() => void restoreFromCloud()}
              disabled={Boolean(cloudBusy)}
            >
              {cloudBusy === "restore" ? "恢复中…" : "从云端恢复"}
            </button>
          </div>
          <p className="field-hint" style={{ margin: 0 }}>
            口令只能用字母、数字、下划线、短横线；云端不含 API Key，恢复后需要重新填写 Key；同一口令再次上传会覆盖云端旧备份。
          </p>
          {cloudMessage ? (
            <p className="mut-sm" role="status" style={{ margin: 0 }}>
              {cloudMessage}
            </p>
          ) : null}
        </div>
        ) : null}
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
