"use client";

import { useState } from "react";
import { useApp } from "./StoreProvider";
import { memoryKindLabel, situationDueLabel } from "@/lib/store";
import {
  THINKING_CATEGORY_LABELS,
  expireSituation,
  fallbackSummary,
  isConfirmedPattern,
  sanitizeSummary,
} from "@/lib/profile";
import type { ThinkingCategory, ThinkingPattern } from "@/lib/types";
import { formatDate } from "@/lib/utils";

const CATEGORIES: ThinkingCategory[] = [
  "tendency",
  "value",
  "bias",
  "avoidance",
  "style",
];

export function MemoryView() {
  const { store, state } = useApp();
  const profile = expireSituation(state.profile);
  const [situationText, setSituationText] = useState("");
  const [thinkingText, setThinkingText] = useState("");
  const [thinkingCategory, setThinkingCategory] =
    useState<ThinkingCategory>("tendency");
  const [editing, setEditing] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [summaryDraft, setSummaryDraft] = useState<string | null>(null);

  const confirmed = profile.thinking.filter(
    (item) => item.status !== "retired" && isConfirmedPattern(item),
  );
  const candidates = profile.thinking.filter(
    (item) => item.status === "candidate" && !item.userEdited,
  );
  const summary = profile.summary || fallbackSummary(profile);

  return (
    <div className="page">
      <div className="page-in">
        <div className="page-head">
          <div>
            <h1 className="page-title">记忆</h1>
            <p className="page-sub">
              当前处境只放长期背景；具体安排和已经做完的事，不进来。
            </p>
          </div>
          <div className="row">
            <span className="mut-sm">
              处境 {profile.situation.length} · 画像 {confirmed.length} · 观察{" "}
              {candidates.length}
            </span>
            <button
              type="button"
              className="btn sm"
              onClick={() => void store.refreshPersonaNow()}
              disabled={!confirmed.length}
            >
              重新总结画像
            </button>
          </div>
        </div>

        <div className="card-grid" style={{ alignItems: "start" }}>
          <section className="panel">
            <div className="row" style={{ alignItems: "baseline" }}>
              <h2 className="section-title">当前处境</h2>
              <span className="mut-sm">长期稳定的背景</span>
            </div>
            <p className="mut-sm" style={{ margin: "6px 0 12px" }}>
              在哪、在做什么、长期约束。考试、假期、已经回家的安排都不放这里；
              它们属于这次判断的事实。
            </p>

            <div className="stack">
              {profile.situation.length ? (
                profile.situation.map((item) => (
                  <div className="mem-item" key={item.id}>
                    <p className="mem-text">{item.text}</p>
                    <div className="mem-meta">
                      <span className="chip">{memoryKindLabel(item.kind)}</span>
                      {item.validUntil ? (
                        <span>{situationDueLabel(item.validUntil)}</span>
                      ) : null}
                      <span className="grow" />
                      <button
                        type="button"
                        className="btn sm quiet danger"
                        onClick={() => store.dropSituation(item.id)}
                      >
                        删
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <p className="mut-sm">
                  还没有长期背景。比如“在绵阳上大学，家在简阳”。
                </p>
              )}
            </div>

            <div className="memory-add">
              <input
                className="input"
                value={situationText}
                placeholder="在绵阳上大学，家在简阳"
                onChange={(event) => setSituationText(event.target.value)}
              />
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  if (!situationText.trim()) {
                    store.warn("先写一句");
                    return;
                  }
                  store.addSituation(situationText, null);
                  setSituationText("");
                }}
              >
                加进处境
              </button>
            </div>
          </section>

          <section className="panel persona-card">
            <div className="row" style={{ alignItems: "baseline" }}>
              <h2 className="section-title">思维画像</h2>
              <span className="mut-sm">
                {profile.updatedAt
                  ? `更新于 ${formatDate(profile.updatedAt)}`
                  : "还没形成"}
              </span>
              <span className="grow" />
              {summaryDraft === null && confirmed.length ? (
                <button
                  type="button"
                  className="btn sm quiet"
                  onClick={() => setSummaryDraft(summary)}
                >
                  改一句
                </button>
              ) : null}
            </div>
            <p className="mut-sm" style={{ margin: "4px 0 8px" }}>
              画像是“反复出现”或你手动确认的模式；单次观察不算。
            </p>

            {summaryDraft !== null ? (
              <div className="stack" style={{ marginTop: 10 }}>
                <textarea
                  className="textarea"
                  rows={4}
                  value={summaryDraft}
                  onChange={(event) => setSummaryDraft(event.target.value)}
                />
                <div className="row">
                  <button
                    type="button"
                    className="btn primary sm"
                    onClick={() => {
                      store.setSummary(sanitizeSummary(summaryDraft));
                      setSummaryDraft(null);
                    }}
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    className="btn quiet sm"
                    onClick={() => setSummaryDraft(null)}
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : summary ? (
              <p className="persona-text">{summary}</p>
            ) : (
              <p className="persona-empty">
                还没有足够证据形成画像。下面的单次观察，不会当作画像使用。
              </p>
            )}

            <div className="memory-add">
              <input
                className="input"
                value={thinkingText}
                placeholder="做决定前习惯先想最坏情况"
                onChange={(event) => setThinkingText(event.target.value)}
              />
              <select
                className="select"
                value={thinkingCategory}
                onChange={(event) =>
                  setThinkingCategory(event.target.value as ThinkingCategory)
                }
              >
                {CATEGORIES.map((category) => (
                  <option value={category} key={category}>
                    {THINKING_CATEGORY_LABELS[category]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  if (!thinkingText.trim()) {
                    store.warn("先写一句");
                    return;
                  }
                  store.addThinking(thinkingText, thinkingCategory);
                  setThinkingText("");
                }}
              >
                手动确认一条
              </button>
            </div>
          </section>
        </div>

        <section className="panel" style={{ marginTop: 16 }}>
          <div className="row" style={{ alignItems: "baseline" }}>
            <h2 className="section-title">观察与证据</h2>
            <span className="mut-sm">
              只有反复出现（≥2 次）或你手动确认的，才会写进画像
            </span>
          </div>

          {confirmed.length ? (
            <div className="thinking-group">
              <h3 className="thinking-group-title">
                已进入画像 · {confirmed.length}
              </h3>
              <div className="thinking-list">
                {confirmed.map((pattern) => (
                  <PatternCard
                    key={pattern.id}
                    pattern={pattern}
                    editing={editing}
                    editingText={editingText}
                    setEditing={setEditing}
                    setEditingText={setEditingText}
                    onSave={(text) => {
                      store.updateThinking(pattern.id, { text: text.trim() });
                      setEditing(null);
                    }}
                    onDrop={() => store.dropThinking(pattern.id)}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {candidates.length ? (
            <div className="thinking-group">
              <h3 className="thinking-group-title">
                待验证观察 · {candidates.length}
                <span className="mut-sm">只出现 1 次，先不当作画像</span>
              </h3>
              <div className="thinking-list">
                {candidates.map((pattern) => (
                  <PatternCard
                    key={pattern.id}
                    pattern={pattern}
                    candidate
                    editing={editing}
                    editingText={editingText}
                    setEditing={setEditing}
                    setEditingText={setEditingText}
                    onSave={(text) => {
                      store.updateThinking(pattern.id, { text: text.trim() });
                      setEditing(null);
                    }}
                    onDrop={() => store.dropThinking(pattern.id)}
                  />
                ))}
              </div>
            </div>
          ) : null}

          {!confirmed.length && !candidates.length ? (
            <div className="empty">
              <p>还没有观察。</p>
              <p className="mut-sm">
                推演结束后会自动提炼；也可以在上面手动确认一条。
              </p>
            </div>
          ) : null}
        </section>

        <p className="mut-sm" style={{ marginTop: 14 }}>
          这一页只存在本机浏览器。Key 也只存在本机；服务端不落盘。
        </p>
      </div>
    </div>
  );
}

function PatternCard({
  pattern,
  candidate = false,
  editing,
  editingText,
  setEditing,
  setEditingText,
  onSave,
  onDrop,
}: {
  pattern: ThinkingPattern;
  candidate?: boolean;
  editing: string | null;
  editingText: string;
  setEditing: (id: string | null) => void;
  setEditingText: (text: string) => void;
  onSave: (text: string) => void;
  onDrop: () => void;
}) {
  return (
    <div className={`thinking-item${candidate ? " candidate" : ""}`}>
      <div className="thinking-head">
        <span className="chip">
          {THINKING_CATEGORY_LABELS[pattern.category]}
        </span>
        <span className={`chip ${candidate ? "warn" : "ok"}`}>
          {candidate ? "待验证" : pattern.userEdited ? "手动确认" : "已确认"}
        </span>
        <span className="mut-sm">
          置信度 {Math.round(pattern.confidence * 100)}%
        </span>
        <span className="grow" />
        <button
          type="button"
          className="btn sm quiet"
          onClick={() => {
            setEditing(pattern.id);
            setEditingText(pattern.text);
          }}
        >
          改
        </button>
        <button
          type="button"
          className="btn sm quiet danger"
          onClick={onDrop}
        >
          删
        </button>
      </div>

      {editing === pattern.id ? (
        <div className="row" style={{ marginTop: 8 }}>
          <input
            className="input"
            value={editingText}
            onChange={(event) => setEditingText(event.target.value)}
          />
          <button
            type="button"
            className="btn primary sm"
            onClick={() => onSave(editingText)}
          >
            保存并确认
          </button>
          <button
            type="button"
            className="btn quiet sm"
            onClick={() => setEditing(null)}
          >
            取消
          </button>
        </div>
      ) : (
        <p className="thinking-text">{pattern.text}</p>
      )}

      <div className="confidence">
        <span style={{ width: `${Math.round(pattern.confidence * 100)}%` }} />
      </div>

      {candidate ? (
        <p className="field-hint">
          单次证据：再出现一次，或你手动确认，才会进入画像。
        </p>
      ) : null}

      {pattern.evidence.length ? (
        <details className="evidence">
          <summary>来自 {pattern.evidence.length} 次对话的原话</summary>
          <ul>
            {pattern.evidence.map((item, index) => (
              <li key={`${item.at}-${index}`}>
                「{item.quote}」
                <span className="mut-sm"> · {formatDate(item.at)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="mut-sm">手动添加，还没有原话证据。</p>
      )}
    </div>
  );
}
