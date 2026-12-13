"use client";

import { useState } from "react";
import { useApp } from "./StoreProvider";
import { memoryKindLabel, situationDueLabel } from "@/lib/store";
import { expireSituation } from "@/lib/profile";
import {
  domainTendencyLines,
  getDomainDef,
  type DomainDef,
} from "@/lib/domains";
import type { DomainProfile, DomainTendency } from "@/lib/types";
import { formatDate } from "@/lib/utils";

const STATUS_LABELS: Record<string, string> = {
  observing: "观察中",
  formed: "已形成",
  shifting: "最近在变化",
  retired: "已退休",
};

const TREND_LABELS: Record<string, string> = {
  rising: "在增强",
  falling: "在减弱",
  stable: "比较稳定",
};

export function MemoryView() {
  const { store, state } = useApp();
  const profile = expireSituation(state.profile);
  const [situationText, setSituationText] = useState("");

  const domains = [...profile.domains]
    .filter((domain) => domain.sampleCount > 0 || domain.tendencies.length > 0)
    .sort((a, b) => {
      const aScore = a.sampleCount * 10 + a.tendencies.length;
      const bScore = b.sampleCount * 10 + b.tendencies.length;
      return bScore - aScore;
    });

  return (
    <div className="page">
      <div className="page-in">
        <div className="page-head">
          <div>
            <h1 className="page-title">记忆</h1>
            <p className="page-sub">
              按问题领域积累你的判断倾向；同类问题会不断修正它。人也会变，所以旧证据会慢慢变轻。
            </p>
          </div>
          <span className="mut-sm">
            长期背景 {profile.situation.length} · 领域 {domains.length}
          </span>
        </div>

        <section className="panel" style={{ marginBottom: 16 }}>
          <div className="row" style={{ alignItems: "baseline" }}>
            <h2 className="section-title">当前处境</h2>
            <span className="mut-sm">长期稳定的背景</span>
          </div>
          <p className="mut-sm" style={{ margin: "6px 0 12px" }}>
            具体日期、考试安排、已经做完的事和已经做出的决定，不放在这里；它们属于那次判断。
          </p>

          {profile.situation.length ? (
            <div className="situation-grid">
              {profile.situation.map((item) => (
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
              ))}
            </div>
          ) : (
            <p className="mut-sm">
              还没有长期背景。比如“在绵阳上大学，家在简阳”。
            </p>
          )}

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
              加进背景
            </button>
          </div>
        </section>

        <div className="domain-section-head">
          <div>
            <h2 className="section-title">领域倾向</h2>
            <p className="mut-sm">
              同一类问题放一起看：你反复怎么选、最近有没有变、依据是哪几句话。
            </p>
          </div>
        </div>

        {domains.length ? (
          <div className="domain-list">
            {domains.map((domain) => (
              <DomainCard key={domain.key} domain={domain} />
            ))}
          </div>
        ) : (
          <div className="empty">
            <p>还没有领域倾向。</p>
            <p className="mut-sm">
              问几个同类问题（比如升学/工作/机会），聊到你自己的选择或取舍后，这里会开始积累。
            </p>
          </div>
        )}

        <p className="mut-sm" style={{ marginTop: 16 }}>
          倾向只是“过去更像这样”，不是这次的事实，也不是给你贴标签。这次和过去不一样时，判断会把它当作例外或变化。
        </p>
      </div>
    </div>
  );
}

function DomainCard({ domain }: { domain: DomainProfile }) {
  const { store } = useApp();
  const def = getDomainDef(domain.key);
  const tendencies = [...domain.tendencies]
    .filter((tendency) => tendency.status !== "retired")
    .sort(
      (a, b) =>
        b.confidence * Math.abs(b.score) - a.confidence * Math.abs(a.score),
    )
    .slice(0, 4);
  const hasShifting = tendencies.some(
    (tendency) => tendency.status === "shifting",
  );
  const hasFormed = tendencies.some(
    (tendency) => tendency.status === "formed",
  );
  const status = hasShifting
    ? "最近在变化"
    : hasFormed
      ? "已形成"
      : "观察中";
  const summary =
    domain.summary ||
    (tendencies.length
      ? domainTendencyLines(domain, 3)
          .map((line) => line.replace(/^- /, "").replace(/（.*$/, ""))
          .join("；")
      : "");

  return (
    <section className="domain-card">
      <div className="domain-head">
        <div>
          <h3 className="domain-title">{domain.label}</h3>
          <p className="mut-sm">
            基于 {domain.sampleCount} 次判断
            {domain.parentKey
              ? ` · 归在「${getDomainDef(domain.parentKey).label}」下`
              : ""}
            {domain.updatedAt ? ` · 更新于 ${formatDate(domain.updatedAt)}` : ""}
          </p>
        </div>
        <span className={`chip ${status === "最近在变化" ? "warn" : status === "已形成" ? "ok" : ""}`}>
          {status}
        </span>
        <button
          type="button"
          className="btn sm quiet danger"
          onClick={() => {
            if (window.confirm(`删除「${domain.label}」这个领域的全部倾向？`)) {
              store.dropDomain(domain.key);
            }
          }}
        >
          删除
        </button>
      </div>

      {summary ? (
        <p className="domain-summary">{summary}</p>
      ) : (
        <p className="mut-sm">
          已经开始积累，但还没有足够信号总结出倾向。
        </p>
      )}

      {tendencies.length ? (
        <div className="tendency-list">
          {tendencies.map((tendency) => (
            <TendencyRow
              key={tendency.axis}
              tendency={tendency}
              def={def}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function TendencyRow({
  tendency,
  def,
}: {
  tendency: DomainTendency;
  def: DomainDef;
}) {
  const axis = def.axes.find((item) => item.key === tendency.axis);
  const evidenceCount = tendency.evidence.length;
  return (
    <div className="tendency-row">
      <div className="tendency-main">
        <div className="tendency-text">
          <span>{tendency.text}</span>
          <span className={`chip ${tendency.status === "shifting" ? "warn" : tendency.status === "formed" ? "ok" : ""}`}>
            {STATUS_LABELS[tendency.status] || tendency.status}
          </span>
          <span className="chip">{TREND_LABELS[tendency.trend] || tendency.trend}</span>
        </div>
        <div className="tendency-meta">
          {axis ? (
            <span>
              {axis.left} ↔ {axis.right}
            </span>
          ) : null}
          <span>置信度 {Math.round(tendency.confidence * 100)}%</span>
          <span>{evidenceCount} 条原话</span>
        </div>
        <div className="confidence">
          <span style={{ width: `${Math.round(tendency.confidence * 100)}%` }} />
        </div>
      </div>

      {evidenceCount ? (
        <details className="evidence">
          <summary>看依据</summary>
          <ul>
            {tendency.evidence.map((item, index) => (
              <li key={`${item.at}-${index}`}>
                「{item.quote}」
                {item.question ? (
                  <span className="mut-sm"> · 来自「{item.question}」</span>
                ) : null}
                <span className="mut-sm"> · {formatDate(item.at)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
