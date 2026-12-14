"use client";

import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_APPEARANCE,
  SCHEMES,
  STYLES,
  applyAppearance,
  loadAppearance,
  parseAppearance,
  saveAppearance,
  type Appearance,
  type ColorScheme,
  type ThemeColors,
  type UiStyle,
} from "@/lib/theme";

export function ThemeMenu() {
  const [open, setOpen] = useState(false);
  const [appearance, setAppearance] = useState<Appearance>(
    DEFAULT_APPEARANCE,
  );
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const next = loadAppearance();
    setAppearance(next);
    applyAppearance(next);
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    applyAppearance(appearance);
    saveAppearance(appearance);
  }, [appearance, loaded]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.classList.toggle("theme-open", open);
    return () => document.body.classList.remove("theme-open");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  function setScheme(scheme: ColorScheme) {
    setError("");
    setAppearance((current) => ({ ...current, scheme }));
  }

  function setStyle(style: UiStyle) {
    setAppearance((current) => ({ ...current, style }));
  }

  function setCustom(key: keyof ThemeColors, value: string) {
    setAppearance((current) => ({
      ...current,
      scheme: "custom",
      custom: { ...current.custom, [key]: value },
    }));
  }

  function reset() {
    setError("");
    setAppearance({ ...DEFAULT_APPEARANCE, custom: { ...DEFAULT_APPEARANCE.custom } });
  }

  function exportTheme() {
    const blob = new Blob([JSON.stringify(appearance, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "认知脚手架-主题.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function importTheme(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    const next = parseAppearance(text);
    if (!next) {
      setError("这个 JSON 认不出来，主题没有变。");
      return;
    }
    setError("");
    setAppearance(next);
  }

  return (
    <div className="theme-wrap" ref={wrapRef}>
      <button
        type="button"
        className="icon-btn theme-trigger"
        onClick={() => setOpen((value) => !value)}
        title="配色和界面"
        aria-label="配色和界面"
        aria-expanded={open}
        data-theme-trigger
      >
        <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
          <path
            d="M12 3a9 9 0 1 0 0 18h1.5a2 2 0 0 0 0-4H13a2.2 2.2 0 0 1 0-4.4h4.8A3.2 3.2 0 0 0 21 9.4 6.4 6.4 0 0 0 14.6 3H12Z"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <circle cx="7.4" cy="9" r="1.1" fill="currentColor" />
          <circle cx="10.2" cy="6.7" r="1.1" fill="currentColor" />
          <circle cx="14.1" cy="6.6" r="1.1" fill="currentColor" />
        </svg>
      </button>

      {open ? (
        <button
          type="button"
          className="theme-backdrop"
          aria-label="关闭外观面板"
          onClick={() => setOpen(false)}
        />
      ) : null}
      {open ? (
        <div className="theme-panel" role="dialog" aria-label="配色和界面风格">
          <div className="theme-head">
            <strong>配色</strong>
            <button type="button" className="theme-reset" onClick={reset}>
              恢复默认
            </button>
          </div>

          <div className="theme-presets">
            {SCHEMES.map((scheme) => (
              <button
                key={scheme.id}
                type="button"
                className="theme-option"
                data-active={appearance.scheme === scheme.id}
                onClick={() => setScheme(scheme.id)}
                data-scheme-option={scheme.id}
              >
                <span className={`theme-swatch swatch-${scheme.id}`} />
                <span>
                  <b>{scheme.label}</b>
                  <small>{scheme.note}</small>
                </span>
              </button>
            ))}
            <button
              type="button"
              className="theme-option"
              data-active={appearance.scheme === "custom"}
              onClick={() => setScheme("custom")}
              data-scheme-option="custom"
            >
              <span className="theme-swatch swatch-custom" />
              <span>
                <b>自定义</b>
                <small>四个主色</small>
              </span>
            </button>
          </div>

          {appearance.scheme === "custom" ? (
            <div className="theme-custom">
              {(
                [
                  ["paper", "背景"],
                  ["surface", "卡片"],
                  ["ink", "文字"],
                  ["brand", "强调色"],
                ] as Array<[keyof ThemeColors, string]>
              ).map(([key, label]) => (
                <label className="theme-color" key={key}>
                  <span>{label}</span>
                  <input
                    type="color"
                    value={appearance.custom[key]}
                    onChange={(event) => setCustom(key, event.target.value)}
                  />
                  <code>{appearance.custom[key]}</code>
                </label>
              ))}
              <div className="theme-actions">
                <button type="button" className="btn sm" onClick={exportTheme}>
                  导出
                </button>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => fileRef.current?.click()}
                >
                  导入
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/json,.json"
                  hidden
                  onChange={(event) => {
                    void importTheme(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
              </div>
              {error ? <p className="theme-error">{error}</p> : null}
            </div>
          ) : null}

          <div className="theme-head theme-head-gap">
            <strong>界面风格</strong>
          </div>
          <div className="theme-styles">
            {STYLES.map((style) => (
              <button
                key={style.id}
                type="button"
                className="theme-style"
                data-active={appearance.style === style.id}
                onClick={() => setStyle(style.id)}
                data-style-option={style.id}
              >
                <span>{style.label}</span>
                <small>{style.note}</small>
              </button>
            ))}
          </div>

          <p className="theme-note">
            只影响这台设备的外观，不改变判断、记忆和接口配置。
          </p>
        </div>
      ) : null}
    </div>
  );
}
