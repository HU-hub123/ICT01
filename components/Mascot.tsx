"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useApp } from "./StoreProvider";

const IDLE_LINES = [
  "我在。",
  "不急。",
  "先看一眼。",
  "想清楚再动。",
  "慢慢来。",
];

const BUSY_LINES = [
  "先理一理。",
  "在查。",
  "路有点远。",
  "再等等。",
  "快了。",
  "翻到一页。",
];

/** 主题接口：之后华为赛题只换这一层，不动鲸鱼模型。 */
const MASCOT_THEME: "deepseek" | "huawei" = "deepseek";

/**
 * 页面右下角的小鲸鱼。
 *
 * 模型来自 MIT 许可的 dsh-ventus-whale，做了组件化适配：
 * - 点击：换一句短话；
 * - 拖动：转个身；
 * - 双击：跳一下；
 * - 搜索时：报时，并轮换“还在查”的短句。
 */
export function Mascot() {
  const { state } = useApp();
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<{
    dispose(): void;
    rotateYaw(delta: number): void;
    jump(): void;
    burstHearts(): void;
    pause(): void;
    resume(): void;
  } | null>(null);
  const dragRef = useRef<{ x: number; moved: boolean } | null>(null);
  const [ready, setReady] = useState(false);
  const [fallback, setFallback] = useState(false);
  const [bubble, setBubble] = useState("");
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [busySince, setBusySince] = useState(Date.now());

  const research = state.runtime.research;
  const busy = Boolean(
    research || state.runtime.run || state.runtime.turn,
  );
  const startedAt = research?.startedAt
    ? new Date(research.startedAt).getTime()
    : busySince;
  const elapsed = busy
    ? Math.max(0, Math.floor((now - startedAt) / 1000))
    : 0;

  const lines = busy ? BUSY_LINES : IDLE_LINES;
  const status = useMemo(() => {
    if (research) {
      return [BUSY_LINES[tick % BUSY_LINES.length]];
    }
    return [lines[tick % lines.length]];
  }, [research, tick, lines]);

  useEffect(() => {
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    const host = hostRef.current;
    if (!host) return;
    const intro = window.setTimeout(() => {
      if (cancelled) return;
      if (window.matchMedia("(max-width: 899px)").matches) return;
      setBubble("我在。");
      setBubbleOpen(true);
      window.setTimeout(() => {
        if (!cancelled) setBubbleOpen(false);
      }, 5000);
    }, 600);
    void import("@/lib/mascot/whale-model")
      .then(({ createWhaleScene }) => {
        if (cancelled) return;
        try {
          const handle = createWhaleScene(host);
          handleRef.current = handle;
          handle.resume();
          setReady(true);
          observer = new ResizeObserver(() => {
            // 模型内部按容器尺寸适配；尺寸变化时重绘一帧。
            handle.rotateYaw(0);
          });
          observer.observe(host);
        } catch {
          setFallback(true);
        }
      })
      .catch(() => setFallback(true));
    return () => {
      cancelled = true;
      window.clearTimeout(intro);
      observer?.disconnect();
      handleRef.current?.dispose();
      handleRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 2400);
    return () => window.clearInterval(timer);
  }, [busy]);

  useEffect(() => {
    if (!busy) return;
    setBusySince(Date.now());
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  useEffect(() => {
    if (!research) {
      setBubbleOpen(false);
      return;
    }
    setBubble(`在查 · ${elapsed} 秒`);
    setBubbleOpen(true);
  }, [research, elapsed]);

  function poke() {
    setBubble(lines[Math.floor(Math.random() * lines.length)]);
    setBubbleOpen(true);
    handleRef.current?.burstHearts();
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    dragRef.current = { x: event.clientX, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag) return;
    const delta = event.clientX - drag.x;
    if (Math.abs(delta) < 2) return;
    drag.moved = true;
    drag.x = event.clientX;
    handleRef.current?.rotateYaw(delta * 0.012);
  }

  function onPointerUp() {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag?.moved) poke();
  }

  return (
    <div className="mascot" aria-label="小鲸鱼" data-theme={MASCOT_THEME}>
      {bubbleOpen && bubble ? (
        <button
          type="button"
          className="mascot-bubble"
          onClick={() => setBubbleOpen(false)}
        >
          {bubble}
        </button>
      ) : null}
      <div
        className="mascot-stage"
        ref={hostRef}
        role="button"
        tabIndex={0}
        aria-label="点一下小鲸鱼"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={() => handleRef.current?.jump()}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") poke();
        }}
      >
        {fallback ? <span className="mascot-fallback">🐋</span> : null}
      </div>
      {busy ? (
        <div className="mascot-time" aria-live="polite">
          <span>{elapsed} 秒</span>
          <span>{status[0]}</span>
        </div>
      ) : null}
      {!ready && !fallback ? <span className="mascot-loading" /> : null}
    </div>
  );
}
