"use client";

import { useState } from "react";
import { useApp } from "./StoreProvider";
import {
  memoryKindLabel,
  situationDueLabel,
} from "@/lib/store";
import {
  THINKING_CATEGORY_LABELS,
  expireSituation,
  todayIso,
} from "@/lib/profile";
import type { ThinkingCategory } from "@/lib/types";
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
  const [situationDate, setSituationDate] = useState("");
  const [thinkingText, setThinkingText] = useState("");
  const [thinkingCategory, setThinkingCategory] =
    useState<ThinkingCategory>("tendency");
  const [editing, setEditing] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");
  const [summaryDraft, setSummaryDraft] = useState<string | null>(null);

  const counts = {
    situation: profile.situation.length,
    thinking: profile.thinking.filter((item) => item.status !== "retired").length,
  };

  return (
    <div className="page">
      <div className="page-in">
        <div className="page-head">
          <div>
            <h1 className="page-title">记忆</h1>
            <p className="page-sub">
              处境会过期，画像是判断方式。推演时读这两层，但只把画像当倾向，不当事实。
            </p>
          </div>
          <div className="row">
            <span className="mut-sm">
              处境 {counts.situation} · 画像 {counts.thinking}
            </span>
            <button
              type="button"
              className="btn sm"
              onClick={() => void store.refreshPersonaNow()}
            >
              重新总结画像
            </button>
          </div>
        </div>

        <div className="card-grid" style={{ alignItems: "start" }}>
          <section className="panel">
            <div className="row" style={{ alignItems: "baseline" }}>
              <h2 className="section-title">当前处境</h2>
              <span className="mut-sm">会过期的事实</span>
            </div>
            <p className="mut-sm" style={{ margin: "6px 0 12px" }}>
              考试、项目节点、短期约束放这里。到期自动隐藏，不进入思维画像。
            </p>

            <div className="stack">
              {profile.situation.length ? (
                profile.situation.map((item) => (
                  <div className="mem-item" key={item.id}>
                    <p className="mem-text">{item.text}</p>
                    <div className="mem-meta">
                      <span className="chip">{memoryKindLabel(item.kind)}</span>
                      <span>{situationDueLabel(item.validUntil)}</span>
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
                <p className="mut-sm">还没有记录。比如“1.15 考高数，之后再安排寒假”。</p>
              )}
            </div>

            <div className="memory-add">
              <input
                className="input"
                value={situationText}
                placeholder="我在绵阳上学，家在简阳"
                onChange={(event) => setSituationText(event.target.value)}
              />
              <input
                className="input"
                type="date"
                value={situationDate}
                min={todayIso()}
                onChange={(event) => setSituationDate(event.target.value)}
                title="可选：到这个日期后自动隐藏"
              />
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  if (!situationText.trim()) {
                    store.warn("先写一句");
                    return;
                  }
                  store.addSituation(situationText, situationDate || null);
                  setSituationText("");
                  setSituationDate("");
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
                  : "还没生成"}
              </span>
              <span className="grow" />
              {summaryDraft === null ? (
                <button
                  type="button"
                  className="btn sm quiet"
                  onClick={() => setSummaryDraft(profile.summary)}
                >
                  改一句
                </button>
              ) : null}
            </div>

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
                      store.setSummary(summaryDraft);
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
            ) : profile.summary ? (
              <p className="persona-text">{profile.summary}</p>
            ) : (
              <p className="persona-empty">
                聊几次后自动总结。只写“在什么情况下会怎么判断”，不写考试、日期、地点。
              </p>
            )}

            <div className="memory-add">
              <input
                className="input"
                value={thinkingText}
                placeholder="在时间冲突时，倾向先保住确定性任务"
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
                加进画像
              </button>
            </div>
          </section>
        </div>

        <section className="panel" style={{ marginTop: 16 }}>
          <div className="row" style={{ alignItems: "baseline" }}>
            <h2 className="section-title">画像条目</h2>
            <span className="mut-sm">
              每条都要有原话证据；没有证据的自动记忆会被丢掉
            </span>
          </div>

          {profile.thinking.length ? (
            <div className="thinking-list">
              {profile.thinking.map((pattern) => (
                <div className="thinking-item" key={pattern.id}>
                  <div className="thinking-head">
                    <span className="chip">
                      {THINKING_CATEGORY_LABELS[pattern.category]}
                    </span>
                    <span className={`chip ${pattern.status === "confirmed" ? "ok" : ""}`}>
                      {pattern.status === "confirmed"
                        ? "已确认"
                        : pattern.status === "retired"
                          ? "已退休"
                          : "待验证"}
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
                      onClick={() => store.dropThinking(pattern.id)}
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
                        onClick={() => {
                          store.updateThinking(pattern.id, {
                            text: editingText.trim(),
                          });
                          setEditing(null);
                        }}
                      >
                        保存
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
              ))}
            </div>
          ) : (
            <div className="empty">
              <p>还没有画像条目。</p>
              <p className="mut-sm">
                推演结束后会自动提炼；也可以在上面手动加一条。
              </p>
            </div>
          )}
        </section>

        <p className="mut-sm" style={{ marginTop: 14 }}>
          这一页只存在本机浏览器。Key 也只存在本机；服务端不落盘。
        </p>
      </div>
    </div>
  );
}
