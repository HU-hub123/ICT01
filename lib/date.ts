/**
 * 中文日期/假期推导。
 *
 * 这一层的存在意义：日期算术不交给模型。
 * 模型只负责解释“这个时间安排意味着什么”，
 * “11月12号放4天假，最后一天是几号、哪天返程”由这里算死。
 */

export interface DateEntity {
  raw: string;
  iso: string;
  year: number;
  month: number;
  day: number;
  label: string;
  weekday: string;
  hasYear: boolean;
  yearInferred: boolean;
  index: number;
  end: number;
  past: boolean;
}

export interface DateRangeFact {
  raw: string;
  label: string;
  start: string;
  lastOff: string;
  returnDay: string;
  days: number;
  source: "duration" | "explicit";
}

export interface DateDerivation {
  today: string;
  todayLabel: string;
  entities: DateEntity[];
  ranges: DateRangeFact[];
  relations: string[];
  notes: string[];
  openFrom: string[];
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

export function normalizeDigits(text: string): string {
  return String(text || "")
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, ".")
    .replace(/／/g, "/")
    .replace(/[－—–]/g, "-");
}

export function parseCnNumber(input: string): number | null {
  const s = String(input || "").trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  if (s === "十") return 10;
  if (s.includes("十")) {
    const [left, right] = s.split("十");
    const tens = left ? CN_DIGITS[left] : 1;
    const ones = right ? CN_DIGITS[right] : 0;
    if (tens === undefined || ones === undefined) return null;
    return tens * 10 + ones;
  }
  let value = 0;
  for (const ch of s) {
    if (!(ch in CN_DIGITS)) return null;
    value = value * 10 + CN_DIGITS[ch];
  }
  return s.length ? value : null;
}

export function todayInShanghai(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return parts;
}

export function weekdayCn(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return WEEKDAYS[date.getUTCDay()];
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round(
    (Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000,
  );
}

export function makeIso(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function labelOf(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${m}月${d}日`;
}

function shiftYear(iso: string, delta: number): string {
  return `${Number(iso.slice(0, 4)) + delta}${iso.slice(4)}`;
}

interface RawMatch {
  raw: string;
  index: number;
  end: number;
  month: number;
  day: number;
  year?: number;
}

function collectDateMatches(text: string): RawMatch[] {
  const matches: RawMatch[] = [];
  const push = (m: RegExpMatchArray, kind: "ymd" | "md" | "dot" | "cn") => {
    const index = m.index ?? 0;
    if (matches.some((x) => index < x.end && index + m[0].length > x.index)) {
      return;
    }
    let year: number | undefined;
    let month = 0;
    let day = 0;
    if (kind === "ymd") {
      year = Number(m[1]);
      month = Number(m[2]);
      day = Number(m[3]);
    } else {
      month = Number(m[kind === "cn" ? 1 : 1]);
      day = Number(m[2]);
    }
    if (!year && (month < 1 || month > 12 || day < 1 || day > 31)) return;
    matches.push({
      raw: m[0],
      index,
      end: index + m[0].length,
      month,
      day,
      year,
    });
  };

  const ymd = /(?<!\d)(\d{4})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*[日号]?/g;
  for (const m of text.matchAll(ymd)) push(m, "ymd");

  const md = /(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/g;
  for (const m of text.matchAll(md)) push(m, "md");

  const dot = /(?<![\d.])(\d{1,2})\s*[./]\s*(\d{1,2})(?![\d.])/g;
  for (const m of text.matchAll(dot)) {
    const after = text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 3);
    if (/^\s*(万|千|百|元|块|%|％|倍|折|岁|年|个|公里|kg|斤|小时|分钟|秒|米|克|人|次|份|套|台|本|篇|章|页)/.test(after)) {
      continue;
    }
    const before = text.slice(Math.max(0, (m.index ?? 0) - 2), m.index ?? 0);
    if (/第|版本|v\d$/i.test(before)) continue;
    push(m, "dot");
  }

  const holidays: Array<[RegExp, number, number, string]> = [
    [/元旦/g, 1, 1, "元旦"],
    [/圣诞(?:节|夜)?/g, 12, 25, "圣诞"],
  ];
  for (const [re, month, day, label] of holidays) {
    for (const m of text.matchAll(re)) {
      const index = m.index ?? 0;
      if (matches.some((x) => index < x.end && index + m[0].length > x.index)) continue;
      matches.push({
        raw: label,
        index,
        end: index + m[0].length,
        month,
        day,
      });
    }
  }

  return matches.sort((a, b) => a.index - b.index);
}

const PAST_MARKERS = /(去年|上年|上个月|上月|前年|已经|之前|当时|那天|昨天|前天)\s*$/;
const FUTURE_MARKERS = /(明年|下个月|下月|之后|以后|到时候|接下来)\s*$/;

function inferYear(
  month: number,
  day: number,
  today: string,
  before: string,
): { iso: string | null; inferred: boolean } {
  const [ty] = today.split("-").map(Number);
  let year = ty;
  let iso = makeIso(year, month, day);
  if (!iso) return { iso: null, inferred: false };
  const isPastMarker = PAST_MARKERS.test(before.slice(-6));
  const isFutureMarker = FUTURE_MARKERS.test(before.slice(-6));
  const pastDays = daysBetween(iso, today);
  if (!isPastMarker && (pastDays > 14 || isFutureMarker)) {
    year += 1;
    iso = makeIso(year, month, day);
  }
  return { iso, inferred: true };
}

export function extractDateEntities(
  text: string,
  today = todayInShanghai(),
): DateEntity[] {
  const normalized = normalizeDigits(text);
  const matches = collectDateMatches(normalized);
  const entities: DateEntity[] = [];

  for (const match of matches) {
    const before = normalized.slice(Math.max(0, match.index - 10), match.index);
    let iso: string | null = null;
    let inferred = false;
    if (match.year) {
      iso = makeIso(match.year, match.month, match.day);
    } else {
      const result = inferYear(match.month, match.day, today, before);
      iso = result.iso;
      inferred = result.inferred;
    }
    if (!iso) continue;
    entities.push({
      raw: match.raw,
      iso,
      year: Number(iso.slice(0, 4)),
      month: Number(iso.slice(5, 7)),
      day: Number(iso.slice(8, 10)),
      label: labelOf(iso),
      weekday: weekdayCn(iso),
      hasYear: Boolean(match.year),
      yearInferred: inferred,
      index: match.index,
      end: match.end,
      past: daysBetween(iso, today) > 0,
    });
  }

  // 同一段文字里“12月31日 → 1月11日”这种跨年顺序，按提及顺序再校正一次。
  for (let i = 1; i < entities.length; i++) {
    const prev = entities[i - 1];
    const cur = entities[i];
    if (cur.hasYear) continue;
    if (daysBetween(cur.iso, prev.iso) > 180) {
      const shifted = shiftYear(cur.iso, 1);
      entities[i] = {
        ...cur,
        iso: shifted,
        year: Number(shifted.slice(0, 4)),
        label: labelOf(shifted),
        weekday: weekdayCn(shifted),
        yearInferred: true,
      };
    }
  }

  // 去重：同一天只保留第一次出现
  const seen = new Set<string>();
  return entities.filter((entity) => {
    if (seen.has(entity.iso)) return false;
    seen.add(entity.iso);
    return true;
  });
}

function nearestEntity(
  entities: DateEntity[],
  index: number,
): DateEntity | null {
  let best: DateEntity | null = null;
  let bestDist = Infinity;
  for (const entity of entities) {
    const dist =
      entity.end <= index
        ? index - entity.end
        : entity.index >= index
          ? entity.index - index
          : 0;
    if (entity.end <= index && dist <= 30 && dist < bestDist) {
      best = entity;
      bestDist = dist;
    }
  }
  if (best) return best;
  for (const entity of entities) {
    const dist = entity.index >= index ? entity.index - index : Infinity;
    if (dist <= 12 && dist < bestDist) {
      best = entity;
      bestDist = dist;
    }
  }
  return best;
}

const DURATION_PATTERNS = [
  /(?:放|休|请|安排)\s*([0-9一二三四五六七八九十两]+)\s*天(?:的)?(?:假|假期)?/g,
  /(?:放假|休假|休息)\s*([0-9一二三四五六七八九十两]+)\s*天/g,
  /([0-9一二三四五六七八九十两]+)\s*天(?:的)?假/g,
];

export function extractRanges(
  text: string,
  entities: DateEntity[],
): DateRangeFact[] {
  const normalized = normalizeDigits(text);
  const ranges: DateRangeFact[] = [];

  for (const pattern of DURATION_PATTERNS) {
    for (const match of normalized.matchAll(pattern)) {
      const days = parseCnNumber(match[1]);
      if (!days || days <= 0 || days > 180) continue;
      const index = match.index ?? 0;
      const anchor = nearestEntity(entities, index);
      if (!anchor) continue;
      if (ranges.some((range) => range.start === anchor.iso)) continue;
      const lastOff = addDays(anchor.iso, days - 1);
      const returnDay = addDays(anchor.iso, days);
      const nearText = normalized.slice(
        Math.max(0, anchor.index - 8),
        Math.min(normalized.length, index + match[0].length + 4),
      );
      const label = nearText.includes("元旦") ? "元旦假期" : "假期";
      ranges.push({
        raw: match[0],
        label,
        start: anchor.iso,
        lastOff,
        returnDay,
        days,
        source: "duration",
      });
    }
  }

  // 显式区间：12.31 到 1.3 / 12.31-1.3
  for (let i = 0; i < entities.length - 1; i++) {
    const a = entities[i];
    const b = entities[i + 1];
    if (b.index < a.end) continue;
    const between = normalized.slice(a.end, b.index);
    if (!/^\s*(?:到|至|—|–|-|~|～)\s*$/.test(between)) continue;
    if (ranges.some((range) => range.start === a.iso)) continue;
    const days = daysBetween(a.iso, b.iso) + 1;
    if (days <= 0 || days > 180) continue;
    ranges.push({
      raw: `${a.raw}${between}${b.raw}`,
      label: "区间",
      start: a.iso,
      lastOff: b.iso,
      returnDay: addDays(b.iso, 1),
      days,
      source: "explicit",
    });
  }

  return ranges.sort((a, b) => a.start.localeCompare(b.start));
}

export function deriveDateFacts(
  text: string,
  today = todayInShanghai(),
): DateDerivation {
  const normalized = normalizeDigits(text);
  const entities = extractDateEntities(normalized, today);
  const ranges = extractRanges(normalized, entities);
  const relations: string[] = [];
  const notes: string[] = [];
  const openFrom: string[] = [];

  const unique = [...entities].sort((a, b) => a.iso.localeCompare(b.iso));

  for (let i = 0; i < unique.length - 1; i++) {
    const a = unique[i];
    const b = unique[i + 1];
    const diff = daysBetween(a.iso, b.iso);
    if (diff > 0) {
      relations.push(
        `${a.label}（${a.weekday}）到 ${b.label}（${b.weekday}）相隔 ${diff} 天`,
      );
    }
  }

  for (const range of ranges) {
    relations.push(
      `${range.label}：${labelOf(range.start)}（${weekdayCn(range.start)}）–${labelOf(
        range.lastOff,
      )}（${weekdayCn(range.lastOff)}），共 ${range.days} 天；${labelOf(
        range.returnDay,
      )}（${weekdayCn(range.returnDay)}）返程/返岗`,
    );
    for (const entity of unique) {
      if (entity.iso === range.start) continue;
      if (
        daysBetween(range.start, entity.iso) >= 0 &&
        daysBetween(entity.iso, range.lastOff) >= 0
      ) {
        relations.push(`${entity.label} 落在${range.label}区间内`);
      }
    }
  }

  for (const entity of unique) {
    const after = normalized.slice(entity.end, entity.end + 4);
    if (/^\s*(?:之后|以后)/.test(after)) {
      openFrom.push(entity.iso);
      relations.push(`${entity.label}之后：进入开放区间，不推算结束日期`);
    }
  }

  // 同一日期可能出现两次，去重后只保留了第一次的位置；
  // 这里再单独扫一遍“某日期 + 之后/以后”，避免漏掉后一次出现的开放区间。
  const openRe =
    /(\d{1,2})\s*[./月]\s*(\d{1,2})\s*[日号]?\s*(?:之后|以后)/g;
  for (const match of normalized.matchAll(openRe)) {
    const parsed = extractDateEntities(match[0], today);
    const iso = parsed[0]?.iso;
    if (!iso || openFrom.includes(iso)) continue;
    openFrom.push(iso);
    relations.push(`${labelOf(iso)}之后：进入开放区间，不推算结束日期`);
  }

  const future = unique.filter((entity) => daysBetween(today, entity.iso) >= 0);
  for (const entity of future.slice(0, 5)) {
    const n = daysBetween(today, entity.iso);
    relations.push(
      n === 0
        ? `${entity.label}就是今天`
        : `距 ${entity.label}（${entity.weekday}）还有 ${n} 天`,
    );
  }

  if (entities.some((entity) => entity.yearInferred)) {
    notes.push("未写年份的日期按最近的未来日期推算；跨年顺序已自动对齐。");
  }
  if (ranges.some((range) => range.source === "duration")) {
    notes.push(
      "「放 N 天假」按含首日计算：最后一天是休假的最后一天，次日为返程/返岗日；两个日期都给出，避免“结束日期”歧义。",
    );
  }
  notes.push(
    `日期由系统按今天 ${today}（${weekdayCn(today)}）计算，模型不需要重算。`,
  );

  return {
    today,
    todayLabel: `${today}（${weekdayCn(today)}）`,
    entities: unique,
    ranges,
    relations: [...new Set(relations)].slice(0, 14),
    notes,
    openFrom,
  };
}

export function hasDateExpression(text: string): boolean {
  return extractDateEntities(String(text || "")).length > 0;
}

export function formatDateDerivation(derivation: DateDerivation): string {
  if (!derivation.entities.length) return "";
  const lines: string[] = [];
  lines.push(`【系统日期计算】今天：${derivation.todayLabel}`);
  lines.push(
    `日期：${derivation.entities
      .map((entity) => `${entity.label}（${entity.weekday}）`)
      .join("；")}`,
  );
  for (const relation of derivation.relations) lines.push(`- ${relation}`);
  for (const note of derivation.notes) lines.push(`注：${note}`);
  return lines.join("\n");
}

export function dateFactsAsText(derivation: DateDerivation): string[] {
  if (!derivation.entities.length) return [];
  return [
    ...derivation.entities.map(
      (entity) => `${entity.label}（${entity.weekday}）`,
    ),
    ...derivation.ranges.map(
      (range) =>
        `${range.label} ${labelOf(range.start)}–${labelOf(range.lastOff)}，共${range.days}天，${labelOf(range.returnDay)}返程`,
    ),
  ];
}

/**
 * 给「系统已算好」卡片用的精简版：
 * 只保留关键日期、假期区间、关键日期间隔和开放区间，
 * 不把假期内部的每一天都铺出来。
 */
export function conciseDerived(derivation: DateDerivation): string[] {
  if (!derivation.entities.length) return [];
  const lines: string[] = [];
  const ranges = derivation.ranges;
  const keyEntities = derivation.entities.filter(
    (entity) =>
      !ranges.some(
        (range) =>
          daysBetween(range.start, entity.iso) > 0 &&
          daysBetween(entity.iso, range.lastOff) >= 0,
      ),
  );

  if (keyEntities.length) {
    lines.push(
      `关键日期：${keyEntities
        .map((entity) => `${entity.label}（${entity.weekday}）`)
        .join("、")}`,
    );
  }

  for (const range of ranges) {
    lines.push(
      `${range.label}：${labelOf(range.start)}–${labelOf(
        range.lastOff,
      )}，共 ${range.days} 天；${labelOf(range.returnDay)} 返程/返岗`,
    );
  }

  for (let i = 0; i < keyEntities.length - 1; i++) {
    const days = daysBetween(keyEntities[i].iso, keyEntities[i + 1].iso);
    if (days > 0) {
      lines.push(
        `${keyEntities[i].label} → ${keyEntities[i + 1].label}：${days} 天`,
      );
    }
  }

  for (const iso of derivation.openFrom) {
    const entity = derivation.entities.find((item) => item.iso === iso);
    lines.push(`${entity?.label || labelOf(iso)} 之后进入开放区间`);
  }

  return [...new Set(lines)].slice(0, 8);
}
