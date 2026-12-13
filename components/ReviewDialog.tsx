"use client";

import { useMemo, useState } from "react";
import { useApp } from "./StoreProvider";
import { Modal } from "./Modal";
import { latestVersion } from "@/lib/store";
import type { AssumptionVerdict } from "@/lib/types";
import { formatDate, nowIso } from "@/lib/utils";

const VERDICTS: Array<{ value: AssumptionVerdict; label: string }> = [
  { value: "confirmed", label: "成立" },
  { value: "overturned", label: "不成立" },
  { value: "unverified", label: "还没验证" },
];

export function ReviewDialog({ sessionId }: { sessionId: string }) {
  const { store, state } = useApp();
  const session = state.sessions.find((item) => item.id === sessionId);
  const version = latestVersion(session || null);

  const initial = useMemo(() => {
    if (!session) {
      return { outcome: "", lesson: "", assumptions: [] };
    }
    if (session.review?.assumptions.length) {
      return {
        outcome: session.review.actualOutcome,
        lesson: session.review.lesson,
        assumptions: session.review.assumptions.map((item) => ({
          text: item.text,
          verdict: item.verdict,
        })),
      };
    }
    return {
      outcome: session.review?.actualOutcome || "",
      lesson: session.review?.lesson || "",
      assumptions: (version?.spine.assumptions || []).slice(0, 3).map((item) => ({
        text: item.text,
        verdict: "unverified" as AssumptionVerdict,
      })),
    };
  }, [session, version]);

  const [outcome, setOutcome] = useState(initial.outcome);
  const [lesson, setLesson] = useState(initial.lesson);
  const [assumptions, setAssumptions] = useState(initial.assumptions);

  if (!session) return null;

  function setVerdict(index: number, verdict: AssumptionVerdict) {
    setAssumptions((list) =>
      list.map((item, itemIndex) =>
        itemIndex === index ? { ...item, verdict } : item,
      ),
    );
  }

  function save() {
    store.saveReview(sessionId, {
      actualOutcome: outcome.trim(),
      lesson: lesson.trim(),
      assumptions,
      reviewedAt: nowIso(),
      reviewedVersionId: version?.id || "",
    });
    store.closeReview();
  }

  const hasContent = outcome.trim() || lesson.trim() || assumptions.some((a) => a.verdict !== "unverified");

  return (
    <Modal onClose={() => store.closeReview()} wide label="复盘">
      <div className="modal-head">
        <div>
          <h2 className="modal-title">复盘</h2>
          <p className="mut-sm" style={{ marginTop: 4 }}>
            {session.question}
          </p>
          {version ? (
            <p className="mut-sm">
              复盘对象：第 {version.index} 版 · {formatDate(version.createdAt)}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => store.closeReview()}
          aria-label="关闭"
        >
          ✕
        </button>
      </div>

      <div className="review-block">
        <div className="review-label">
          <span>当时依赖的关键假设</span>
          <span className="mut-sm">点一下就行，不用自己写</span>
        </div>
        {assumptions.length ? (
          assumptions.map((assumption, index) => (
            <div className="review-assumption" key={`${assumption.text}-${index}`}>
              <p>{assumption.text}</p>
              <div className="seg" role="group" aria-label="这条假设后来怎么样">
                {VERDICTS.map((verdict) => (
                  <button
                    key={verdict.value}
                    type="button"
                    aria-pressed={assumption.verdict === verdict.value}
                    onClick={() => setVerdict(index, verdict.value)}
                  >
                    {verdict.label}
                  </button>
                ))}
              </div>
            </div>
          ))
        ) : (
          <div className="review-empty">
            这一版没有留下可点选的假设。可以直接写实际结果和一句教训。
          </div>
        )}
      </div>

      <label className="field">
        <span className="field-label">实际发生了什么</span>
        <textarea
          className="textarea"
          rows={3}
          value={outcome}
          placeholder="8 周后留存没有改善，我在第 9 周停了。"
          onChange={(event) => setOutcome(event.target.value)}
        />
      </label>

      <label className="field">
        <span className="field-label">写给半年后的自己（一句话）</span>
        <input
          className="input"
          value={lesson}
          placeholder="下次先跑两周的小实验，再决定要不要 all in。"
          onChange={(event) => setLesson(event.target.value)}
        />
      </label>

      <div className="modal-foot">
        <button type="button" className="btn primary" onClick={save}>
          保存复盘
        </button>
        <button
          type="button"
          className="btn quiet"
          onClick={() => store.closeReview()}
        >
          取消
        </button>
        <span className="mut-sm">
          {hasContent ? "保存后会更新推翻率" : "可以先只点假设，之后再补结果"}
        </span>
      </div>
    </Modal>
  );
}
