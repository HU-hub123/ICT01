"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useApp } from "./StoreProvider";
import { Mascot } from "./Mascot";
import {
  activeProfile,
  activeSession,
  latestVersion,
  sceneLabel,
  viewedVersion,
} from "@/lib/store";
import type {
  BiasDiagnosis,
  Block,
  ChatMessage,
  Fact,
  ResearchResult,
  Session,
  Version,
} from "@/lib/types";
import {
  cn,
  formatDate,
  formatDuration,
  formatTime,
  sha,
} from "@/lib/utils";

const EXAMPLES = [
  "12.31 放四天假，1.11 考 C 语言，1.15 考高数，元旦要不要回家？",
  "一个稳定但学不到东西的 offer，一个钱少但方向对，怎么选？",
  "一个产品已经投了 18 个月，留存不温不火，还要不要继续投？",
];

const LAYER_LABELS: Record<string, string> = {
  fact: "事实",
  inference: "推断",
  assumption: "假设",
  missing: "缺失",
  example_number: "示例数字",
};

export function JudgeView() {
  const { state } = useApp();
  return (
    <div className="judge-layout" data-pane={state.ui.mobilePane}>
      <MobileSwitch />
      <ChatPanel />
      <CanvasPanel />
      <Mascot />
    </div>
  );
}

function MobileSwitch() {
  const { store, state } = useApp();
  return (
    <div className="mobile-switch" role="tablist" aria-label="视图">
      <button
        type="button"
        role="tab"
        data-pane="chat"
        aria-pressed={state.ui.mobilePane === "chat"}
        onClick={() => store.setMobilePane("chat")}
      >
        对话
      </button>
      <button
        type="button"
        role="tab"
        data-pane="canvas"
        aria-pressed={state.ui.mobilePane === "canvas"}
        onClick={() => store.setMobilePane("canvas")}
      >
        判断
      </button>
    </div>
  );
}

function ChatPanel() {
  const { store, state } = useApp();
  const session = activeSession(state);
  const current = latestVersion(session);
  const viewed = viewedVersion(state, session);
  const api = activeProfile(state);
  const [text, setText] = useState("");
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const running = Boolean(state.runtime.run);
  const streaming = Boolean(state.runtime.turn);
  const busy = running || streaming;

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [
    session?.chat.length,
    state.runtime.turn?.text,
    state.runtime.run?.stageIndex,
    session?.id,
  ]);

  function resize() {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }

  function send() {
    const value = text.trim();
    if (!value || busy) return;
    setText("");
    requestAnimationFrame(resize);
    void store.submit(value);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      send();
    }
  }

  const placeholder =
    !session || session.chat.length === 0
      ? "说一句"
      : "接着说";

  return (
    <aside className="chat-col" aria-label="对话">
      <div className="thread scroll" ref={threadRef} role="log" aria-live="polite">
        {!session || session.chat.length === 0 ? (
          <div className="thread-hero">
            <h1>你现在在犹豫什么？</h1>
            <p className="page-sub" style={{ marginBottom: 16 }}>
              说一句。先把已知和没定的分开，再看真正拉扯你的地方。
            </p>
            <div className="examples">
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  className="example"
                  onClick={() => {
                    setText(example);
                    requestAnimationFrame(() => {
                      resize();
                      inputRef.current?.focus();
                    });
                  }}
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {session?.chat.map((message) => (
          <ChatItem key={message.id} message={message} />
        ))}

        {state.runtime.turn ? (
          <div className="msg" data-stream="1">
            <div className="bubble bot bubble-caret">
              <span>{state.runtime.turn.text}</span>
            </div>
          </div>
        ) : null}
      </div>

      <div className="composer">
        {session && viewed && current && viewed.id !== current.id ? (
          <div className="chat-context">
            看的是第 {viewed.index} 版；说话对着最新第 {current.index} 版。
            <button
              type="button"
              className="btn link"
              onClick={() => store.showVersion(null)}
            >
              回到最新
            </button>
          </div>
        ) : session ? (
          <div className="chat-context">
            <span className={`chip scene-${session.scene}`}>
              {sceneLabel(session.scene)}
            </span>
            <span>
              {current ? `在第 ${current.index} 版上说话` : "判断还没出来，话还在"}
            </span>
            {!current && !busy ? (
              <button
                type="button"
                className="btn link"
                onClick={() => void store.retryLast()}
              >
                继续
              </button>
            ) : null}
          </div>
        ) : null}

        {!api ? (
          <div className="composer-hint">
            <span>还差一个 Key</span>
            <button
              type="button"
              className="btn link"
              onClick={() => store.openSettings()}
            >
              打开设置
            </button>
          </div>
        ) : null}

        <div className="composer-box">
          <textarea
            ref={inputRef}
            rows={1}
            value={text}
            placeholder={placeholder}
            aria-label="输入内容"
            onChange={(event) => {
              setText(event.target.value);
              resize();
            }}
            onKeyDown={onKeyDown}
          />
          <button
            type="button"
            className={cn("send", busy && "stop")}
            aria-label={busy ? "停" : "发送"}
            onClick={() => {
              if (busy) store.stop();
              else send();
            }}
          >
            {busy ? "■" : "↑"}
          </button>
        </div>
        <div className="composer-foot">
          <span>
            {busy
              ? "想停就停。跑过的步骤留着。"
              : "Enter 发送 · Shift 换行"}
          </span>
        </div>
      </div>
    </aside>
  );
}

function ChatItem({ message }: { message: ChatMessage }) {
  const { store, state } = useApp();

  if (message.type === "user") {
    return (
      <div className="msg user">
        <div className="bubble user">{message.text}</div>
      </div>
    );
  }

  if (message.type === "bot") {
    if (message.research) {
      return (
        <div className="msg">
          <ResearchPanel research={message.research} />
        </div>
      );
    }
    return (
      <div className="msg">
        <div className="bubble bot">{message.text}</div>
        {message.interrupted ? <div className="msg-note">停了</div> : null}
      </div>
    );
  }

  if (message.type === "progress") {
    return <ProgressItem message={message} />;
  }

  if (message.type === "error") {
    return (
      <div className="errbox">
        <span>{message.text}</span>
        <div className="row">
          {message.action === "settings" ? (
            <button
              type="button"
              className="btn sm"
              onClick={() => store.openSettings()}
            >
              打开设置
            </button>
          ) : (
            <button
              type="button"
              className="btn sm"
              onClick={() => void store.retryLast()}
            >
              重试
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="sysline">
      <span>{message.text}</span>
      {message.action === "rerun" ? (
        <button
          type="button"
          className="btn link"
          onClick={() => void store.rerun()}
          disabled={Boolean(state.runtime.run)}
        >
          再推一次
        </button>
      ) : null}
      {message.action === "settings" ? (
        <button
          type="button"
          className="btn link"
          onClick={() => store.openSettings()}
        >
          打开设置
        </button>
      ) : null}
      {message.versionId ? (
        <button
          type="button"
          className="btn link"
          onClick={() => store.showVersion(message.versionId || null)}
        >
          查看
        </button>
      ) : null}
    </div>
  );
}

function ProgressItem({ message }: { message: ChatMessage }) {
  const { store, state } = useApp();
  const stages = message.stages || [];
  const running = stages.find((stage) => stage.state === "running");
  const done = stages.filter((stage) => stage.state === "done").length;
  const total = stages.length || 5;
  const open =
    message.status === "running" || state.ui.progressOpen.includes(message.id);
  const duration = stages.reduce(
    (sum, stage) => sum + (stage.durationMs || 0),
    0,
  );

  const label =
    message.status === "running"
      ? running
        ? `第 ${running.index} 步 · ${running.title}`
        : "先理一理"
      : message.status === "aborted"
        ? "停了"
        : message.status === "error"
          ? "这一步卡住了"
          : `理完了 · ${done || total} 步 · ${formatDuration(duration)}`;

  return (
    <div className="progress">
      {message.status === "running" ? (
        <div className="progress-head">
          <span className="spin" aria-hidden="true" />
          <span>{label}</span>
          <button
            type="button"
            className="btn sm quiet stop"
            style={{ marginLeft: "auto" }}
            onClick={() => store.stop()}
          >
            停
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="progress-head"
          onClick={() => store.toggleProgress(message.id)}
        >
          <span>{label}</span>
          <span className="mut-sm" style={{ marginLeft: "auto" }}>
            {open ? "收起" : "步骤"}
          </span>
        </button>
      )}

      {open && stages.length ? (
        <ul className="progress-steps">
          {stages.map((stage) => (
            <li key={stage.key} data-state={stage.state}>
              <span aria-hidden="true">
                {stage.state === "done"
                  ? "✓"
                  : stage.state === "running"
                    ? "·"
                    : stage.state === "error"
                      ? "×"
                      : "·"}
              </span>
              <span>{stage.title}</span>
              {stage.durationMs ? (
                <span className="mut-sm">{formatDuration(stage.durationMs)}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function ResearchPanel({ research }: { research: ResearchResult }) {
  return (
    <div className="research-panel">
      <div className="research-head">
        <span className="chip">联网查到</span>
        <span className="mut-sm">可能过时，以官方为准</span>
      </div>
      {research.summary ? (
        <p className="research-summary">{research.summary}</p>
      ) : null}
      {research.sources.length ? (
        <ul className="research-sources">
          {research.sources.map((source) => (
            <li key={source.url}>
              <a href={source.url} target="_blank" rel="noreferrer">
                {source.title}
              </a>
              {source.snippet ? (
                <details className="research-snippet">
                  <summary>摘要</summary>
                  <span>{source.snippet}</span>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function CanvasPanel() {
  const { store, state } = useApp();
  const session = activeSession(state);
  const version = viewedVersion(state, session);
  const latest = latestVersion(session);
  const scrollRef = useRef<HTMLDivElement>(null);
  const run = state.runtime.run;
  const running = run?.sessionId === session?.id;
  const isOld = Boolean(version && latest && version.id !== latest.id);
  const [memoryOpen, setMemoryOpen] = useState(false);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [session?.id, version?.id]);

  if (!session || !version) {
    if (session && !version) {
      const api = activeProfile(state);
      const lastError = [...session.chat]
        .reverse()
        .find((message) => message.type === "error");
      return (
        <section className="canvas-col" aria-label="判断">
          <div className="canvas-scroll scroll">
            <div className="canvas-in">
              <div className="canvas-empty pending-panel">
                <div className="row" style={{ justifyContent: "center" }}>
                  <span className={`chip scene-${session.scene}`}>
                    {sceneLabel(session.scene)}
                  </span>
                </div>
                <h2 className="pending-title">判断还没出来</h2>
                <p className="mut-sm">
                  话还在。网断了，Key 没填，都不必重说。
                </p>
                <blockquote className="pending-question">
                  {session.question}
                </blockquote>
                {lastError ? (
                  <div className="errbox" style={{ textAlign: "left" }}>
                    <span>{lastError.text}</span>
                  </div>
                ) : null}
                <div
                  className="row"
                  style={{ justifyContent: "center", gap: 8 }}
                >
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => void store.retryLast()}
                    disabled={running || !api}
                  >
                    {running ? "在跑" : "接着看"}
                  </button>
                  {!api ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => store.openSettings()}
                    >
                      补个 Key
                    </button>
                  ) : null}
                </div>
                <p className="mut-sm" style={{ marginTop: 10 }}>
                  想起什么，就在左边接着说。
                </p>
              </div>
            </div>
          </div>
        </section>
      );
    }
    return (
      <section className="canvas-col" aria-label="判断">
        <div className="canvas-scroll scroll">
          <div className="canvas-in">
            <div className="canvas-empty">
              <p>还没有判断。</p>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const duration = version.steps.reduce(
    (sum, step) => sum + (step.durationMs || 0),
    0,
  );
  const memories = version.memoriesUsed || [];
  const showMemory = memoryOpen && memories.length > 0;

  return (
    <section className="canvas-col" aria-label="判断">
      <div className="canvas-scroll scroll" ref={scrollRef}>
        <div className="canvas-in">
          {running && run ? (
            <div className="canvas-running">
              <span className="spin" aria-hidden="true" />
              <span>
                重算 · 第 {run.stageIndex}/{run.stageTotal} 步 · {run.stageTitle}
              </span>
              <button
                type="button"
                className="btn link"
                style={{ marginLeft: "auto" }}
                onClick={() => store.stop()}
              >
                停
              </button>
            </div>
          ) : null}

          <div className="canvas-head">
            <VersionMenu session={session} version={version} />
            <span className="saved-mark">已存档</span>
            <div className="right">
              <button
                type="button"
                className="btn sm"
                onClick={() => void store.rerun()}
                disabled={running}
              >
                再推一次
              </button>
            </div>
          </div>

          {isOld && latest ? (
            <div className="canvas-banner">
              <span>
                看的是第 {version.index} 版，最新第 {latest.index} 版
              </span>
              <span className="row" style={{ marginLeft: "auto", gap: 6 }}>
                <button
                  type="button"
                  className="btn link"
                  onClick={() => store.showVersion(null)}
                >
                  回到最新
                </button>
                <button
                  type="button"
                  className="btn link"
                  onClick={() => void store.rerunFrom(version.id)}
                  disabled={running}
                >
                  基于这一版更新
                </button>
              </span>
            </div>
          ) : null}

          {version.degraded ? (
            <div className="canvas-banner warn">
              <span>这版缺了一步。先看，别急着信。</span>
            </div>
          ) : null}

          <p className="canvas-q">{session.question}</p>

          {version.research ? <ResearchPanel research={version.research} /> : null}

          {version.blocks.map((block, index) => (
            <BlockView
              key={`${block.type}-${index}-${sha(JSON.stringify(block))}`}
              block={block}
              version={version}
            />
          ))}

          <div className="canvas-foot">
            <span>用时 {formatDuration(duration)}</span>
            <span>·</span>
            <span>{session.versions.length} 版</span>
            <span>·</span>
            <span>{sceneLabel(session.scene)}</span>
            {version.modelMeta.model ? (
              <>
                <span>·</span>
                <span>
                  {version.modelMeta.model}
                  {version.modelMeta.tier === "lite" ? "（精简流程）" : ""}
                </span>
              </>
            ) : null}
            {version.domainRef ? (
              <>
                <span>·</span>
                <span title="这次判断参考了同类问题的历史倾向">
                  参考 {version.domainRef.label} · {version.domainRef.sampleCount} 次
                </span>
              </>
            ) : null}
            {memories.length ? (
              <>
                <span>·</span>
                <button
                  type="button"
                  className="btn link"
                  onClick={() => setMemoryOpen((open) => !open)}
                >
                  用到 {memories.length} 条记忆{showMemory ? "（收起）" : ""}
                </button>
              </>
            ) : null}
          </div>

          {showMemory ? (
            <ul className="mem-used">
              {memories.map((memory) => (
                <li key={memory.id}>
                  <span className="chip">{memory.kind}</span>
                  <span>{memory.text}</span>
                  {memory.source === "manual" ? (
                    <span className="mut-sm">手动</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </section>
  );
}

function VersionMenu({
  session,
  version,
}: {
  session: Session;
  version: Version;
}) {
  const { store } = useApp();
  return (
    <details className="ver-menu">
      <summary className="version-btn">
        第 {version.index} 版<span aria-hidden="true">▾</span>
      </summary>
      <div className="ver-list" role="menu">
        {[...session.versions].reverse().map((item) => (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            aria-current={item.id === version.id}
            onClick={() => store.showVersion(item.id)}
          >
            第 {item.index} 版
            <span className="mut-sm">
              {formatDate(item.createdAt)} {formatTime(item.createdAt)}
            </span>
          </button>
        ))}
      </div>
    </details>
  );
}

function BlockView({ block, version }: { block: Block; version: Version }) {
  switch (block.type) {
    case "lead":
      return (
        <div className="block">
          <p className="canvas-verdict">
            {version.spine.judgment || version.factsRecap.coreJudgment}
          </p>
          {block.note ? <p className="block-note">{block.note}</p> : null}
        </div>
      );

    case "facts": {
      const known = version.factsRecap.confirmedFacts || [];
      const todo = version.factsRecap.missingInfo || [];
      const derived = version.factsRecap.derived || [];
      return (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">已知与待补</h2>
            {block.note ? (
              <span className="section-note">{block.note}</span>
            ) : null}
          </div>
          {derived.length ? (
            <div className="derived-box">
              <h3>系统已算好 · {derived.length}</h3>
              <ul>
                {derived.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="facts">
            <div className="fact-box known">
              <h3>已知 · {known.length}</h3>
              {known.length ? (
                <ul>
                  {known.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : (
                <p className="mut-sm">这次问题里没有可确认的事实。</p>
              )}
            </div>
            <div className="fact-box todo">
              <h3>待补 · {todo.length}</h3>
              {todo.length ? (
                <ul>
                  {todo.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : (
                <p className="mut-sm">暂时没发现缺什么。</p>
              )}
            </div>
          </div>
        </section>
      );
    }

    case "angles":
      // 旧版本数据里可能还有 angles 块，新结果不再渲染。
      return null;

    case "bias":
      return <BiasSection version={version} note={block.note} />;

    case "checkpoints": {
      const checkpoints = version.spine.checkpoints || [];
      if (!checkpoints.length) return null;
      return (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">检查点</h2>
            <span className="section-note">
              {block.note || "看到这些就改判"}
            </span>
          </div>
          {checkpoints.map((checkpoint) => (
            <div className="checkpoint" key={checkpoint.hypothesis}>
              <p>{checkpoint.hypothesis}</p>
              {checkpoint.confirm ? (
                <p className="sig up">支持它：{checkpoint.confirm}</p>
              ) : null}
              {checkpoint.refute ? (
                <p className="sig down">推翻它：{checkpoint.refute}</p>
              ) : null}
            </div>
          ))}
        </section>
      );
    }

    case "action": {
      const action = version.spine.action || { do: "", stop: "", watch: "" };
      if (!action.do && !action.stop && !action.watch) return null;
      return (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">下一步</h2>
            {block.note ? (
              <span className="section-note">{block.note}</span>
            ) : null}
          </div>
          <div className="action-list">
            {action.do ? (
              <div className="action-item do">
                <span className="k">先做</span>
                <span className="v">{action.do}</span>
              </div>
            ) : null}
            {action.stop ? (
              <div className="action-item stop">
                <span className="k">出现就停</span>
                <span className="v">{action.stop}</span>
              </div>
            ) : null}
            {action.watch ? (
              <div className="action-item window">
                <span className="k">看多久</span>
                <span className="v">{action.watch}</span>
              </div>
            ) : null}
          </div>
        </section>
      );
    }

    case "branch": {
      const branch = version.branches;
      if (!branch?.open || !branch.options?.length) return null;
      return (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">可能的分支</h2>
            {block.note ? (
              <span className="section-note">{block.note}</span>
            ) : null}
          </div>
          {branch.leaning ? (
            <div className="branch-lean">
              {branch.leaning}
              {branch.why ? <span className="why">{branch.why}</span> : null}
            </div>
          ) : null}
          {branch.options.map((option) => (
            <div className="branch-item" key={option.label}>
              {option.label ? <p className="label">{option.label}</p> : null}
              {option.how ? <p className="how">{option.how}</p> : null}
              {option.risk ? (
                <p className="risk">代价：{option.risk}</p>
              ) : null}
            </div>
          ))}
        </section>
      );
    }

    case "text":
      return (
        <section className="section">
          {block.title ? (
            <h2 className="section-title">{block.title}</h2>
          ) : null}
          {block.body ? <p className="prose">{block.body}</p> : null}
        </section>
      );

    case "points": {
      const items = (block.items || []).flatMap((item) =>
        typeof item === "object" ? [item] : [],
      );
      if (!items.length) return null;
      return (
        <section className="section">
          {block.title ? (
            <h2 className="section-title">{block.title}</h2>
          ) : null}
          <div className="points">
            {items.map((item, index) => (
              <div className="point-item" key={`${item.body}-${index}`}>
                <div className="row" style={{ gap: 6 }}>
                  {item.title ? <b>{item.title}</b> : null}
                  {item.layer ? (
                    <span className={`chip b-${item.layer}`}>
                      {LAYER_LABELS[item.layer] || item.layer}
                    </span>
                  ) : null}
                </div>
                <p>{item.body}</p>
              </div>
            ))}
          </div>
        </section>
      );
    }

    case "compare": {
      const columns = block.columns || ["A", "B"];
      const rows = block.rows || [];
      if (!rows.length) return null;
      return (
        <section className="section">
          {block.title ? (
            <h2 className="section-title">{block.title}</h2>
          ) : null}
          <div className="cmp-wrap">
            <table className="cmp">
              <thead>
                <tr>
                  <th />
                  {columns.map((column) => (
                    <th key={column}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={`${row.label}-${index}`}>
                    <th>{row.label}</th>
                    {columns.map((_, cellIndex) => (
                      <td key={cellIndex}>{row.cells?.[cellIndex] || ""}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      );
    }

    case "table": {
      const head = block.head || [];
      const rows = block.rows || [];
      if (!rows.length) return null;
      return (
        <section className="section">
          {block.title ? (
            <h2 className="section-title">{block.title}</h2>
          ) : null}
          <div className="cmp-wrap">
            <table className="cmp">
              <thead>
                <tr>
                  {head.map((cell) => (
                    <th key={cell}>{cell}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={index}>
                    {(row.cells || []).map((cell, cellIndex) => (
                      <td key={cellIndex}>{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      );
    }

    case "chain": {
      const steps = block.steps || [];
      if (!steps.length) return null;
      return (
        <section className="section">
          {block.title ? (
            <h2 className="section-title">{block.title}</h2>
          ) : null}
          <div className="chain">
            {steps.map((step, index) => (
              <div className="chain-item" key={`${step.label}-${index}`}>
                <span className="n">{index + 1}</span>
                <div>
                  {step.label ? <b>{step.label}</b> : null}
                  <p>{step.body}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      );
    }

    case "quote":
      return (
        <blockquote className="quote">
          {block.text}
          {block.note ? <span className="note">{block.note}</span> : null}
        </blockquote>
      );

    case "callout":
      return (
        <div className={`callout ${block.tone || "info"}`}>
          {block.title ? <b>{block.title}</b> : null}
          {block.body ? <p>{block.body}</p> : null}
        </div>
      );

    case "list": {
      const items = (block.items || []).filter(
        (item): item is string => typeof item === "string",
      );
      if (!items.length) return null;
      return (
        <section className="section">
          {block.title ? (
            <h2 className="section-title">{block.title}</h2>
          ) : null}
          <ul className="plain-list">
            {items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      );
    }

    default:
      return null;
  }
}

function BiasSection({
  version,
  note,
}: {
  version: Version;
  note?: string;
}) {
  const biases: BiasDiagnosis[] = version.biasDiagnoses || [];
  if (!biases.length) return null;
  return (
    <section className="section bias-section">
      <div className="section-head">
        <h2 className="section-title">你可能的思维陷阱</h2>
        <span className="section-note">{note || "不是诊断，是一面镜子"}</span>
      </div>
      {biases.map((bias) => (
        <div className="bias-card" key={bias.angleId}>
          <div className="bias-head">
            <b>{bias.name}</b>
            <span className="chip">置信度 {Math.round(bias.confidence * 100)}%</span>
          </div>
          <p className="bias-plain">{bias.plain}</p>
          {bias.evidence ? (
            <p className="bias-line">
              <span className="k">这次的证据</span>
              {bias.evidence}
            </p>
          ) : null}
          {bias.manifestation ? (
            <p className="bias-line">
              <span className="k">常见表现</span>
              {bias.manifestation}
            </p>
          ) : null}
          {bias.question ? (
            <p className="bias-q">停一下：{bias.question}</p>
          ) : null}
        </div>
      ))}
    </section>
  );
}

export function useFactLines(facts: Fact[]): string[] {
  return useMemo(
    () => facts.map((fact) => fact.text).filter(Boolean),
    [facts],
  );
}
