import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEventHandler } from "react";
import type { Bot, Task } from "./api.ts";
import { isGoalTrackingActive } from "./botlist.ts";
import { metrics } from "../server/goaltypes.ts";
import { I } from "./icons.tsx";
import { Button, IconButton, Select } from "./ui.tsx";
import { uiLocale, useT, langLocale } from "./i18n.ts";
import { dayText } from "./dayyear.ts";
import { BentoBigChart, BentoSparkline, formatGoalTarget, formatGoalValue, goalLatest, goalOnTarget } from "./BentoCharts.tsx";

type Goal = NonNullable<Bot["goal"]>;
const chartInk = {
  blue: "var(--tile-blue)",
  green: "var(--tile-green)",
  purple: "var(--tile-purple)",
  orange: "var(--tile-orange)",
  gray: "var(--tile-gray)",
};

const formatValue = (value: number, unit: string) => {
  const number = value.toLocaleString(uiLocale(), { maximumSignificantDigits: 8 });
  if (value === 1 && /^(runs|jobs|tests|builds|metrics)$/.test(unit)) return number + " " + unit.slice(0, -1);
  return unit === "%" ? number + unit : [number, unit].filter(Boolean).join(" ");
};

const shortDate = (at: number) => dayText(at, false, langLocale());

function Trend({ goal, compact = false }: { goal: Goal; compact?: boolean }) {
  const tr = useT();
  const data = goal.readings;
  const gradient = useId();
  const chart = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(320);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(32, entry.contentRect.width)));
    observer.observe(chart.current!);
    return () => observer.disconnect();
  }, []);
  const kind = goal.chartOverride ?? goal.chart ?? "area";
  const progress = kind === "progress";
  const plotHeight = compact ? 62 : 118;
  const top = progress ? 80 : 22;
  const bottom = top + plotHeight;
  const height = bottom + 22;
  const ink = chartInk[goal.color ?? "blue"];
  const values = [goal.target, ...(kind === "bars" || kind === "lollipop" ? [0] : []), ...data.flatMap((r) => r.value ?? [])];
  const lo = Math.min(...values),
    hi = Math.max(...values);
  const scale = lo === hi ? [lo] : [lo, hi];
  const axisWidth = Math.min(width * 0.38, Math.max(...scale.map((v) => formatValue(v, goal.unit).length)) * 7 + 10);
  const right = width - 5;
  const firstAt = data[0].at;
  const lastAt = data.at(-1)!.at;
  const showTimes = new Date(firstAt).toDateString() === new Date(lastAt).toDateString() && firstAt !== lastAt;
  const dateLabel = (at: number) => showTimes
    ? new Date(at).toLocaleTimeString(uiLocale(), { hour: "numeric", minute: "2-digit" })
    : shortDate(at);
  const duration = lastAt - firstAt;
  const timePosition = (at: number) => duration > 0 ? (at - firstAt) / duration : 0.5;
  const x = (at: number) => axisWidth + 4 + (right - axisWidth - 8) * timePosition(at);
  const y = (v: number) => (hi === lo ? top + plotHeight / 2 : bottom - 4 - ((plotHeight - 8) * (v - lo)) / (hi - lo));
  // Close the fill at each gap so a missed check never looks like a measurement.
  let line = "",
    area = "";
  data.forEach((r, i) => {
    if (r.value == null) return;
    const point = x(r.at) + " " + y(r.value);
    const first = data[i - 1]?.value == null;
    line += !first && kind === "steps" ? "H" + x(r.at) + "V" + y(r.value) : (first ? "M" : "L") + point;
    area += (first ? "M" + x(r.at) + " " + bottom : "") + "L" + point;
    if (data[i + 1]?.value == null) area += "L" + x(r.at) + " " + bottom + "Z";
  });
  const latest = data.at(-1)!.value;
  const baseline = data.find((r) => r.value != null)?.value ?? null;
  const distance = baseline == null ? 0 : goal.target - baseline;
  const done = goalOnTarget(goal);
  const fraction = done
    ? 1
    : latest == null || baseline == null || !distance || distance > 0 !== (goal.direction === "up")
      ? 0
      : Math.max(0, Math.min(1, (latest - baseline) / distance));
  const barWidth = Math.max(1, Math.min(28, ((right - axisWidth - 8) / data.length) * 0.65));
  const barX = (at: number) => axisWidth + 4 + barWidth / 2
    + (right - axisWidth - 8 - barWidth) * timePosition(at);
  const targetText = (goal.direction === "down" ? "≤ " : "≥ ") + formatValue(goal.target, goal.unit);
  const latestText = latest == null ? tr("No reading") : formatValue(latest, goal.unit);
  const targetLabel = tr("Goal") + " " + targetText;
  const latestX = (kind === "bars" ? barX : x)(lastAt);
  const labelHalfWidth = latestText.length * 3.5;
  const latestY = latest == null ? top : y(latest);
  const labelY = Math.abs(latestY - 8 - y(goal.target)) < 8 ? latestY - 18 : latestY - 8;
  return (
    // design-lint: allow a time series drawn from measured data
    <svg
      className="goal-trend"
      role="img"
      aria-label={tr("Readings over time") + ": " + latestText + " · " + targetLabel}
      ref={chart}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
    >
      {progress && (
        <g>
          <rect x="5" y="24" width={right - 5} height="8" rx="4" fill="var(--surface-strong)" />
          <rect x="5" y="24" width={(right - 5) * fraction} height="8" rx="4" fill={ink} />
          <text x="5" y="49">0%</text>
          <text x={right} y="49" textAnchor="end">100%</text>
          <text x={width / 2} y="49" textAnchor="middle" fill={ink}>
            {latest == null ? tr("Progress") : tr("{n}% progress", { n: Math.round(fraction * 100) })}
          </text>
        </g>
      )}
      <defs>
        <linearGradient id={gradient} x2="0" y2="1">
          <stop stopColor={ink} stopOpacity=".14" />
          <stop offset="1" stopColor={ink} stopOpacity="0" />
        </linearGradient>
      </defs>
      {scale.map((value) => (
        <g key={value}>
          <text x={axisWidth - 5} y={y(value)} dy=".32em" textAnchor="end">{formatValue(value, goal.unit)}</text>
          <path d={`M${axisWidth} ${y(value)}H${right}`} stroke="var(--line)" />
        </g>
      ))}
      <text x={right} y={top - 12} textAnchor="end">
        {latest == null && latestText + " · "}{targetLabel}
      </text>
      <text x={duration ? axisWidth : x(firstAt)} y={bottom + 15} textAnchor={duration ? "start" : "middle"}>{dateLabel(firstAt)}</text>
      {dateLabel(firstAt) !== dateLabel(lastAt) && (
        <text x={right} y={bottom + 15} textAnchor="end">{dateLabel(lastAt)}</text>
      )}
      {kind === "area" && <path d={area} fill={`url(#${gradient})`} />}
      {kind === "bars" &&
        data.map((r, i) =>
          r.value == null ? null : (
            <rect
              key={i}
              x={barX(r.at) - barWidth / 2}
              y={Math.min(y(0), y(r.value))}
              width={barWidth}
              height={Math.max(1, Math.abs(y(0) - y(r.value)))}
              rx={Math.min(3, barWidth / 3)}
              fill={ink}
            >
              <title>
                {new Date(r.at).toLocaleString(uiLocale())} · {r.value} {goal.unit}
              </title>
            </rect>
          ),
        )}
      <path
        d={`M${axisWidth} ${y(goal.target)}H${right}`}
        stroke="currentColor"
        strokeDasharray="6 5"
        opacity=".55"
        vectorEffect="non-scaling-stroke"
      />
      {kind === "lollipop" &&
        data.map((r, i) =>
          r.value == null ? null : <line key={i} x1={x(r.at)} x2={x(r.at)} y1={y(0)} y2={y(r.value)} stroke={ink} strokeWidth="2" />,
        )}
      {kind !== "bars" && kind !== "dots" && kind !== "lollipop" && (
        <path d={line} fill="none" stroke={ink} strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      )}
      {kind !== "bars" &&
        data.map(
          (r, i) =>
            r.value != null &&
            (kind === "dots" ||
              kind === "lollipop" ||
              goal.markers !== false ||
              data[i - 1]?.value == null ||
              data[i + 1]?.value == null) && (
              <circle
                key={i}
                cx={x(r.at)}
                cy={y(r.value)}
                r={i === data.length - 1 ? 4 : kind === "dots" || kind === "lollipop" ? 3 : 2.5}
                fill={ink}
              >
                <title>
                  {new Date(r.at).toLocaleString(uiLocale())} · {r.value} {goal.unit}
                </title>
              </circle>
            ),
        )}
      {latest != null && (
        <text x={Math.min(right - labelHalfWidth, latestX)} y={Math.max(top, labelY)} textAnchor="middle" fill={ink} paintOrder="stroke" stroke="var(--surface)" strokeWidth="4" strokeLinejoin="round">
          {latestText}
        </text>
      )}
    </svg>
  );
}

const hasGoalReadings = (goal: Goal) => goal.readings.length > 0;

const BOT_GRAPH_EVENT = "taskdesk:bot-graph";

export function useChatGraph(task: Task) {
  // Every Bot with goals gets the chart, the fixed ones (Inbox manager, assistant chat) too.
  const available = metrics(task.bot).filter(hasGoalReadings);
  const preference = `bot-graph:${task.id}`;
  const readChoice = () => {
    try {
      return localStorage.getItem(preference);
    } catch {
      return null;
    }
  };
  const readHidden = () => {
    try {
      return localStorage.getItem(`${preference}:hidden`) === "true";
    } catch {
      return false;
    }
  };
  const [choice, setChoice] = useState(readChoice);
  const [hidden, setHidden] = useState(readHidden);
  useEffect(() => {
    setChoice(readChoice());
    setHidden(readHidden());
    const onSync = (event: Event) => {
      const detail = (event as CustomEvent<{ taskId?: string }>).detail;
      if (detail?.taskId && detail.taskId !== task.id) return;
      setChoice(readChoice());
      setHidden(readHidden());
    };
    window.addEventListener(BOT_GRAPH_EVENT, onSync);
    return () => window.removeEventListener(BOT_GRAPH_EVENT, onSync);
  }, [task.id]);
  const notify = () => window.dispatchEvent(new CustomEvent(BOT_GRAPH_EVENT, { detail: { taskId: task.id } }));
  const choose = (id: string) => {
    setChoice(id);
    try {
      localStorage.setItem(preference, id);
    } catch {
      // The current chat still honors the selection when storage is disabled.
    }
    notify();
  };
  const setVisible = (visible: boolean) => {
    setHidden(!visible);
    try {
      localStorage.setItem(`${preference}:hidden`, String(!visible));
    } catch {
      // The current chat still honors the selection when storage is disabled.
    }
    notify();
  };
  const toggle = () => setVisible(hidden);
  const showGoal = (id: string) => {
    setChoice(id);
    setHidden(false);
    try {
      localStorage.setItem(preference, id);
      localStorage.setItem(`${preference}:hidden`, "false");
    } catch {
      // The current chat still honors the selection when storage is disabled.
    }
    notify();
  };
  const goal = available.find((item) => item.id === choice) ?? available[0];
  return { available, goal, hidden, choose, toggle, setVisible, showGoal };
}

export { isGoalTrackingActive };

export function GoalTile({ task, goal, onOpen, expanded, controls }: {
  task: Task;
  goal: Goal;
  onOpen: MouseEventHandler<HTMLButtonElement>;
  expanded?: boolean;
  controls?: string;
}) {
  const tr = useT();
  const latest = goalLatest(goal);
  const status = goalOnTarget(goal) ? "ok" : "off";
  const active = isGoalTrackingActive(task, goal);
  const showUnit = goal.unit && goal.unit !== "%" && goal.unit !== "$";
  return (
    <Button
      variant="ghost"
      className={`bento-tile bento-nav bento-goal ${status}${active ? "" : " is-paused"}`}
      data-bento-key={`goal:${goal.id}`}
      aria-label={`${goal.metric}: ${latest == null ? tr("No reading") : formatGoalValue(latest, goal.unit)}, ${tr("target")} ${formatGoalTarget(goal)}`}
      aria-expanded={expanded}
      aria-controls={controls}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.click();
        }
      }}
      onClick={onOpen}
    >
      <span className="bento-go" aria-hidden="true">
        <span className="bento-go-c">{expanded ? <I.chevronDown /> : <I.chevron />}</span>
        <span className="bento-go-a">{expanded ? <I.chevronDown /> : <I.arrowUpRight />}</span>
      </span>
      <span className="bento-g-name">{goal.metric}</span>
      <span className="bento-g-row">
        <span className="bento-big bento-g-val">
          {latest == null ? "—" : formatGoalValue(latest, goal.unit, true)}
          {latest != null && showUnit && <small>{goal.unit}</small>}
        </span>
        <span className="bento-g-badges">
          {!active && (
            <span className="bento-badge sm bento-paused-pill" title={tr("Tracking paused")}>
              <I.pause />
            </span>
          )}
          <span className={`bento-badge sm ${status}`}>
            {status === "ok" ? <I.check /> : <I.target />}
            {formatGoalTarget(goal, true)}
          </span>
        </span>
      </span>
      <BentoSparkline goal={goal} />
    </Button>
  );
}

export function GoalDetailChart({ goal }: { goal: Goal }) {
  const kind = goal.chartOverride ?? goal.chart ?? "area";
  return kind === "line" || kind === "area" || !hasGoalReadings(goal)
    ? <BentoBigChart goal={goal} />
    : <div className="goal-head"><Trend goal={goal} /></div>;
}

export function ChatGraph({ task, graph, onOpen }: { task: Task; graph: ReturnType<typeof useChatGraph>; onOpen?: (goalId: string) => void }) {
  const tr = useT();
  const { available, goal, hidden, choose, toggle } = graph;
  if (!goal || hidden) return null;
  return (
    <div className="bot-chat-graph">
      <div className="bot-chat-graph-inner">
        {available.length > 1 && (
          <Select className="bot-chat-graph-select" ariaLabel={tr("Metric")} value={goal.id} onChange={choose}
            options={available.map((item) => ({ value: item.id, label: item.metric }))} />
        )}
        <div className="bot-chat-graph-tile">
          <GoalTile task={task} goal={goal} onOpen={() => onOpen?.(goal.id)} />
          <IconButton className="bot-chat-graph-hide" size="sm" label={tr("Hide graph")} tip={tr("Hide graph · Restore from More actions")}
            onClick={toggle}><I.close /></IconButton>
        </div>
      </div>
    </div>
  );
}

export type AskGoal = (text: string, baselineId?: string) => Promise<void>;
