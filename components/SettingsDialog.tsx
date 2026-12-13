"use client";

import { useMemo, useRef, useState } from "react";
import { useApp } from "./StoreProvider";
import { Modal } from "./Modal";
import { testConnection } from "@/lib/llm";
import { activeProfile } from "@/lib/store";
import { tierLabel } from "@/lib/stages";
import type { ApiProfile } from "@/lib/types";
import { formatBytes, formatDate, uid } from "@/lib/utils";

const PRESETS: Array<{
  label: string;
  name: string;
  baseUrl: string;
  model: string;
}> = [
  {
    label: "DeepSeek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    model: "deepseek-chat",
  },
  {
    label: "智谱 GLM-4-Flash（免费档）",
    name: "智谱 Flash",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-4-flash",
  },
  {
    label: "硅基流动 Qwen 7B（免费档）",
    name: "硅基 Qwen",
    baseUrl: "https://api.siliconflow.cn/v1",
    model: "Qwen/Qwen2.5-7B-Instruct",
  },
  {
    label: "阿里百炼 qwen-turbo",
    name: "百炼 turbo",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-turbo",
  },
  {
    label: "OpenAI gpt-4o-mini",
    name: "OpenAI mini",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
];

type Draft = {
  id: string | null;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  tier: ApiProfile["tier"];
};

const EMPTY_DRAFT: Draft = {
  id: null,
  name: "",
  baseUrl: "",
  apiKey: "",
  model: "",
  tier: "auto",
};

export function SettingsDialog() {
  const { store, state } = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [message, setMessage] = useState("");
  const [importMessage, setImportMessage] = useState("");
  const [testing, setTesting] = useState(false);

  const profiles = state.apiProfiles;
  const active = activeProfile(state);
  const bytes = useMemo(() => store.storageBytes(), [store, state.sessions, state.profile]);

  function startEdit(profile?: ApiProfile) {
    setMessage("");
    setDraft(
      profile
        ? {
            id: profile.id,
            name: profile.name,
            baseUrl: profile.baseUrl,
            apiKey: profile.apiKey,
            model: profile.model,
            tier: profile.tier,
          }
        : { ...EMPTY_DRAFT },
    );
  }

  async function testDraft() {
    if (!draft) return;
    if (!draft.baseUrl.trim() || !draft.apiKey.trim() || !draft.model.trim()) {
      setMessage("接口地址、Key、模型名都要填");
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
      setMessage("接口地址和模型名必须填");
      return;
    }
    store.saveApiProfile({
      id: draft.id,
      name: draft.name,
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
    store.warn(state.ui.includeKeysInExport ? "已导出（含 Key）" : "已导出（不含 Key）");
  }

  async function importBackup(file: File) {
    const text = await file.text();
    const result = store.importBackup(text);
    setImportMessage(result.message);
    if (result.ok) {
      store.warn(result.message);
    }
  }

  return (
    <Modal onClose={() => store.closeSettings()} wide label="设置">
      <div className="modal-head">
        <div>
          <h2 className="modal-title">设置</h2>
          <p className="mut-sm" style={{ marginTop: 4 }}>
            Key 只存在这台设备的浏览器里，只随请求发给你填的接口；服务端不落盘、不写日志。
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
          <span className="mut-sm">
            可以存多套，点一下切换；每个都可以自己命名。
          </span>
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
              <p>还没有接口。加一个再开始。</p>
            </div>
          )}
        </div>

        {draft ? (
          <div className="api-form">
            <div className="row" style={{ alignItems: "flex-end" }}>
              <label className="field" style={{ flex: 1, minWidth: 160, margin: 0 }}>
                <span className="field-label">给它起个名字</span>
                <input
                  className="input"
                  value={draft.name}
                  placeholder="DeepSeek 主力 / 便宜小模型"
                  onChange={(event) =>
                    setDraft({ ...draft, name: event.target.value })
                  }
                />
              </label>
              <label className="field" style={{ width: 190, margin: 0 }}>
                <span className="field-label">快速填入</span>
                <select
                  className="select"
                  value=""
                  onChange={(event) => {
                    const preset = PRESETS[Number(event.target.value)];
                    if (!preset) return;
                    setDraft({
                      ...draft,
                      name: draft.name || preset.name,
                      baseUrl: preset.baseUrl,
                      model: preset.model,
                    });
                  }}
                >
                  <option value="">选一个常见接口</option>
                  {PRESETS.map((preset, index) => (
                    <option value={index} key={preset.label}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="field">
              <span className="field-label">接口地址（Base URL）</span>
              <input
                className="input"
                value={draft.baseUrl}
                placeholder="https://api.deepseek.com"
                onChange={(event) =>
                  setDraft({ ...draft, baseUrl: event.target.value })
                }
              />
              <span className="field-hint">
                会自动补 /chat/completions；填到 /v1 也可以。
              </span>
            </label>

            <label className="field">
              <span className="field-label">API Key</span>
              <input
                className="input"
                type="password"
                value={draft.apiKey}
                placeholder="sk-…"
                onChange={(event) =>
                  setDraft({ ...draft, apiKey: event.target.value })
                }
              />
            </label>

            <div className="row" style={{ alignItems: "flex-end" }}>
              <label className="field" style={{ flex: 1, margin: 0, minWidth: 180 }}>
                <span className="field-label">模型名</span>
                <input
                  className="input"
                  value={draft.model}
                  placeholder="deepseek-chat"
                  onChange={(event) =>
                    setDraft({ ...draft, model: event.target.value })
                  }
                />
              </label>
              <label className="field" style={{ width: 200, margin: 0 }}>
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
                  <option value="auto">自动判断（推荐）</option>
                  <option value="strong">强模型</option>
                  <option value="standard">标准</option>
                  <option value="lite">小模型（精简流程）</option>
                </select>
              </label>
            </div>

            <p className="field-hint">
              小模型会自动走三步精简流程，并强制用系统算好的日期；强模型走完整四步。
            </p>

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
          判断、记忆、接口都存在本机 localStorage。换浏览器不会自动同步。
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
          认知脚手架 v1.0 · 判断过程可检查、可回放、可复盘。
        </p>
        <p className="mut-sm">
          当前接口：{active ? `${active.name} · ${active.model}` : "未配置"}；
          最近使用 {active?.updatedAt ? formatDate(active.updatedAt) : "—"}。
        </p>
      </section>
    </Modal>
  );
}
