"use client";

import { useMemo, useState } from "react";
import { useApp } from "./StoreProvider";
import {
  ANGLE_MAP,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  ROLE_ORDER,
  allAngles,
  tensionNames,
} from "@/lib/angles";
import { computeLedgerStats } from "@/lib/store";
import type { AngleRole } from "@/lib/types";

export function AngleLibraryView() {
  const { store, state } = useApp();
  const [name, setName] = useState("");
  const [plain, setPlain] = useState("");
  const [role, setRole] = useState<AngleRole>("find_problem");
  const [tags, setTags] = useState("");

  const stats = computeLedgerStats(state.sessions);
  const angles = allAngles(state.customAngles);
  const query = state.ui.angleQuery.trim().toLowerCase();
  const roleFilter = state.ui.angleRole;

  const filtered = useMemo(() => {
    return angles.filter((angle) => {
      if (roleFilter !== "all" && angle.role !== roleFilter) return false;
      if (!query) return true;
      const haystack = [
        angle.name,
        angle.nameEn,
        angle.plain,
        angle.definition,
        ...(angle.tags || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [angles, query, roleFilter]);

  const grouped = ROLE_ORDER.map((roleKey) => ({
    role: roleKey,
    items: filtered.filter((angle) => angle.role === roleKey),
  })).filter((group) => group.items.length);

  return (
    <div className="page">
      <div className="page-in">
        <div className="page-head">
          <div>
            <h1 className="page-title">思维模型库</h1>
            <p className="page-sub">
              {angles.length} 个内部检查用的思维模型。结果只呈现真正的分歧，不会逐条列角度。
            </p>
          </div>
        </div>

        {stats.topBiases.length ? (
          <div className="panel bias-hot">
            <span className="mut-sm">你最近常触发</span>
            {stats.topBiases.map((bias) => (
              <span className="chip warn" key={bias.id}>
                {bias.name} · {bias.count}
              </span>
            ))}
          </div>
        ) : null}

        <div className="angle-toolbar">
          <input
            className="input"
            value={state.ui.angleQuery}
            placeholder="搜名字、关键词，比如：沉没成本 / 止损 / 概率"
            onChange={(event) => store.setAngleQuery(event.target.value)}
          />
          <div className="role-chips">
            <button
              type="button"
              aria-pressed={roleFilter === "all"}
              onClick={() => store.setAngleRole("all")}
            >
              全部
            </button>
            {ROLE_ORDER.map((roleKey) => (
              <button
                key={roleKey}
                type="button"
                aria-pressed={roleFilter === roleKey}
                onClick={() => store.setAngleRole(roleKey)}
              >
                {ROLE_LABELS[roleKey]}
              </button>
            ))}
          </div>
        </div>

        <details className="panel adv">
          <summary>加一个自己的模型</summary>
          <div className="stack" style={{ marginTop: 12 }}>
            <div className="row" style={{ alignItems: "flex-end" }}>
              <label className="field" style={{ flex: 1, margin: 0, minWidth: 180 }}>
                <span className="field-label">名称</span>
                <input
                  className="input"
                  value={name}
                  placeholder="最小可逆原则"
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <label className="field" style={{ width: 170, margin: 0 }}>
                <span className="field-label">看问题的方式</span>
                <select
                  className="select"
                  value={role}
                  onChange={(event) =>
                    setRole(event.target.value as AngleRole)
                  }
                >
                  {ROLE_ORDER.map((roleKey) => (
                    <option value={roleKey} key={roleKey}>
                      {ROLE_LABELS[roleKey]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field" style={{ margin: 0 }}>
              <span className="field-label">一句话解释</span>
              <input
                className="input"
                value={plain}
                placeholder="先问这件事能不能小成本撤回，再决定要不要押上全部。"
                onChange={(event) => setPlain(event.target.value)}
              />
            </label>
            <label className="field" style={{ margin: 0 }}>
              <span className="field-label">关键词（逗号分隔）</span>
              <input
                className="input"
                value={tags}
                placeholder="可逆, 退路, 试错"
                onChange={(event) => setTags(event.target.value)}
              />
            </label>
            <div className="row">
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  if (!name.trim() || !plain.trim()) {
                    store.warn("名称和一句话解释都要填");
                    return;
                  }
                  store.addAngle({
                    name,
                    role,
                    plain,
                    tags: tags
                      .split(/[,，、]/)
                      .map((tag) => tag.trim())
                      .filter(Boolean),
                  });
                  setName("");
                  setPlain("");
                  setTags("");
                }}
              >
                存进模型库
              </button>
              <span className="mut-sm">自定义模型会参与检索和选择。</span>
            </div>
          </div>
        </details>

        {grouped.length ? (
          grouped.map((group) => (
            <section className="angle-role-section" key={group.role}>
              <div className="angle-role-head">
                <h2 className="section-title">
                  {ROLE_LABELS[group.role]} · {group.items.length}
                </h2>
                <p className="mut-sm">{ROLE_DESCRIPTIONS[group.role]}</p>
              </div>
              <div className="card-grid">
                {group.items.map((angle) => (
                  <div className="angle-card" key={angle.id}>
                    <h3>
                      {angle.name}
                      {angle.nameEn ? (
                        <span className="mut-sm"> {angle.nameEn}</span>
                      ) : null}
                      {angle.custom ? (
                        <button
                          type="button"
                          className="btn sm quiet"
                          style={{ marginLeft: "auto" }}
                          onClick={() => store.removeAngle(angle.id)}
                        >
                          删除
                        </button>
                      ) : null}
                    </h3>
                    <p>{angle.plain || angle.definition}</p>
                    <p className="meta">
                      {ROLE_LABELS[angle.role]}
                      {angle.tags?.length
                        ? ` · ${angle.tags.slice(0, 4).join(" / ")}`
                        : ""}
                    </p>
                    <details className="angle-detail">
                      <summary>成立条件和失效边界</summary>
                      <p>
                        <b>什么时候成立：</b>
                        {angle.appliesWhen || "（未说明）"}
                      </p>
                      <p>
                        <b>什么时候失效：</b>
                        {angle.failsWhen || "（未说明）"}
                      </p>
                      {tensionNames(angle, state.customAngles).length ? (
                        <p>
                          <b>会打架的模型：</b>
                          {tensionNames(angle, state.customAngles).join(" / ")}
                        </p>
                      ) : null}
                    </details>
                  </div>
                ))}
              </div>
            </section>
          ))
        ) : (
          <div className="empty">
            <p>没有匹配的模型。</p>
            <button
              type="button"
              className="btn sm"
              onClick={() => {
                store.setAngleQuery("");
                store.setAngleRole("all");
              }}
            >
              清掉筛选
            </button>
          </div>
        )}

        <p className="mut-sm" style={{ marginTop: 18 }}>
          模型库不是“正确答案库”。它只负责内部交叉检查，结论仍要回到你的具体处境。
        </p>
      </div>
    </div>
  );
}
