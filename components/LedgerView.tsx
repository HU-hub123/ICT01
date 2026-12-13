"use client";

import { useApp } from "./StoreProvider";
import {
  computeLedgerStats,
  latestVersion,
  sessionList,
  trashList,
} from "@/lib/store";
import type { Session } from "@/lib/types";
import { formatDate } from "@/lib/utils";

export function LedgerView() {
  const { store, state } = useApp();
  const live = sessionList(state);
  const trash = trashList(state);
  const stats = computeLedgerStats(state.sessions);
  const list = state.ui.showTrash ? trash : live;

  return (
    <div className="page">
      <div className="page-in">
        <div className="page-head">
          <div>
            <h1 className="page-title">账本</h1>
            <p className="page-sub">
              每次判断都自动存到这里；更新一次，就多一版。
            </p>
          </div>
          <button
            type="button"
            className="btn primary sm"
            onClick={() => store.newSession()}
          >
            新判断
          </button>
        </div>

        <div className="stats-row">
          <div className="stat">
            <span>判断</span>
            <b>{stats.total}</b>
          </div>
          <div className="stat">
            <span>已复盘</span>
            <b>{stats.reviewed}</b>
          </div>
          <div className="stat">
            <span>待验证假设</span>
            <b>{stats.openAssumptions}</b>
          </div>
        </div>

        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={state.ui.ledgerTab === "list"}
            onClick={() => store.setLedgerTab("list")}
          >
            判断
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={state.ui.ledgerTab === "summary"}
            onClick={() => store.setLedgerTab("summary")}
          >
            复盘汇总
          </button>
        </div>

        {state.ui.ledgerTab === "list" ? (
          <>
            {trash.length ? (
              <div className="row" style={{ marginBottom: 10 }}>
                <button
                  type="button"
                  className="btn sm quiet"
                  onClick={() => store.toggleTrash()}
                >
                  {state.ui.showTrash ? "看判断" : `回收站 ${trash.length}`}
                </button>
              </div>
            ) : null}

            {list.length ? (
              list.map((session) => (
                <RecordRow
                  key={session.id}
                  session={session}
                  trash={state.ui.showTrash}
                />
              ))
            ) : (
              <div className="empty">
                <p>{state.ui.showTrash ? "回收站是空的。" : "还没有判断。"}</p>
                {!state.ui.showTrash ? (
                  <button
                    type="button"
                    className="btn sm primary"
                    onClick={() => store.newSession()}
                  >
                    开始一次
                  </button>
                ) : null}
              </div>
            )}
          </>
        ) : (
          <div className="card-grid" style={{ alignItems: "start" }}>
            <div className="panel">
              <h3 className="section-title" style={{ marginBottom: 8 }}>
                还没验证的假设
              </h3>
              {stats.pendingAssumptions.length ? (
                stats.pendingAssumptions.map((item) => (
                  <button
                    type="button"
                    className="pending-assumption"
                    key={`${item.sessionId}-${item.text}`}
                    onClick={() => store.openSession(item.sessionId)}
                  >
                    <span>{item.text}</span>
                    <span className="mut-sm">{item.question}</span>
                  </button>
                ))
              ) : (
                <p className="mut">没有待验证的假设。复盘时点一下，或者让它先留着。</p>
              )}
            </div>
            <div className="panel">
              <h3 className="section-title" style={{ marginBottom: 8 }}>
                最常出现的思维陷阱
              </h3>
              {stats.topBiases.length ? (
                stats.topBiases.map((bias) => (
                  <p className="mut" style={{ margin: "6px 0" }} key={bias.id}>
                    {bias.name} · {bias.count} 次
                  </p>
                ))
              ) : (
                <p className="mut">推演几次后，这里会出现你的高频陷阱。</p>
              )}
            </div>
            <div className="panel">
              <h3 className="section-title" style={{ marginBottom: 8 }}>
                写给自己的教训
              </h3>
              {stats.lessons.length ? (
                stats.lessons.map((lesson) => (
                  <p
                    className="mut"
                    style={{ margin: "6px 0" }}
                    key={`${lesson.at}-${lesson.lesson}`}
                  >
                    {formatDate(lesson.at)} · {lesson.lesson}
                  </p>
                ))
              ) : (
                <p className="mut">复盘时写一句，会累积在这里。</p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function RecordRow({
  session,
  trash,
}: {
  session: Session;
  trash: boolean;
}) {
  const { store } = useApp();
  const version = latestVersion(session);
  const judgment =
    version?.spine.judgment ||
    version?.factsRecap.coreJudgment ||
    "还没有判断";
  const status = session.deletedAt
    ? "已删除"
    : session.review
      ? "已复盘"
      : "待复盘";

  return (
    <div className="rec">
      <button
        type="button"
        className="rec-main"
        onClick={() => store.openSession(session.id)}
      >
        <q>{session.question}</q>
        <span className="line">{judgment}</span>
        <span className="meta">
          <span>{formatDate(session.createdAt)}</span>
          <span>{session.versions.length} 版</span>
          <span>{status}</span>
          {session.review?.actualOutcome ? (
            <span>实际：{session.review.actualOutcome.slice(0, 30)}</span>
          ) : null}
        </span>
      </button>
      <div className="rec-actions">
        {trash ? (
          <>
            <button
              type="button"
              className="btn sm"
              onClick={() => store.restoreSession(session.id)}
            >
              恢复
            </button>
            <button
              type="button"
              className="btn sm danger"
              onClick={() => {
                if (window.confirm("彻底删除？不可恢复。")) {
                  store.purgeSession(session.id);
                }
              }}
            >
              彻底删除
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn sm"
              onClick={() => store.openReview(session.id)}
            >
              {session.review ? "看复盘" : "复盘"}
            </button>
            <button
              type="button"
              className="btn sm danger"
              onClick={() => {
                if (window.confirm("把这个判断移到回收站？可以恢复。")) {
                  store.removeSession(session.id);
                }
              }}
            >
              删除
            </button>
          </>
        )}
      </div>
    </div>
  );
}
