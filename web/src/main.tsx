import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Box,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  Download,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  SplitSquareHorizontal,
} from "lucide-react";
import { DeleteDialog } from "./DeleteDialog";
import { TerminalVectors } from "./TerminalVectors";
import { entityColor } from "./velocity";
import { Scene } from "./Scene";
import { RolloutPanel, useRollout } from "./rollout";
import { ProfileEditor, useEditor } from "./ProfileEditor";
import { Statistics } from "./Statistics";
import { Plot } from "./Plot";
import { RewardStack } from "./RewardStack";
import {
  Episode,
  Run,
  ProfileOption,
  channels,
  indexAt,
  number,
  series,
} from "./types";
import "./style.css";

const colors = [
  "#007d83",
  "#426eac",
  "#8055a1",
  "#a66a12",
  "#b94661",
  "#337a94",
  "#527833",
  "#8e6251",
];
type Layout = {
  mode?: string;
  scale?: number;
  trails?: boolean;
  tab?: string;
  cumulative?: boolean;
  speed?: number;
  hidden?: string[];
  stacked?: boolean;
};
function readLayout(): Layout {
  try {
    const p = JSON.parse(localStorage.getItem("rs.layout") ?? "{}");
    return p && typeof p === "object" ? p : {};
  } catch {
    return {};
  }
}
async function get<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { signal });
  if (!r.ok) {
    const e = await r.json();
    throw new Error(e.detail ?? `HTTP ${r.status}`);
  }
  return r.json();
}

function runLabel(run: Run) {
  return run.label;
}

function App() {
  const [layout] = useState(readLayout);
  const [route] = useState(() => new URLSearchParams(location.search));
  const [resultKey, setResultKey] = useState(route.get("result") ?? "");
  const [compareKey, setCompareKey] = useState(
    route.get("compare_result") ?? "",
  );
  const [profiles, setProfiles] = useState<ProfileOption[]>([]);
  const [compareProfiles, setCompareProfiles] = useState<ProfileOption[]>([]);
  const [colorField, setColorField] = useState(route.get("color") ?? "");
  const [velocities, setVelocities] = useState(true);
  const [deleting, setDeleting] = useState<{
    path: string;
    scope: "episode" | "run";
    label: string;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [runs, setRuns] = useState<Run[]>([]),
    [runId, setRunId] = useState(route.get("run") ?? ""),
    [path, setPath] = useState(route.get("bag") ?? ""),
    [comparePath, setComparePath] = useState(route.get("compare") ?? "");
  const [expanded, setExpanded] = useState(false);
  const [primaryId, setPrimaryId] = useState("");
  const [liveVelocity, setLiveVelocity] = useState(true);
  const [obstaclesVisible, setObstaclesVisible] = useState(true);
  const [logColor, setLogColor] = useState(route.get("scale") === "log");
  const [cloudsVisible, setCloudsVisible] = useState(true);
  const [source, setEpisode] = useState<Episode | null>(null),
    [compare, setCompare] = useState<Episode | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  const editor = useEditor(source);
  const { episode } = editor;
  const rollout = useRollout(episode, compare, path, route);
  const [time, setTime] = useState(Math.max(0, Number(route.get("time")) || 0)),
    [playing, setPlaying] = useState(false),
    [speed, setSpeed] = useState(
      [0.25, 0.5, 1, 2, 4].includes(layout.speed ?? 0) ? layout.speed! : 1,
    ),
    [range, setRange] = useState<[number, number] | null>(null);
  const [mode, setMode] = useState(
      ["orbit", "follow", "top", "path", "terminal"].includes(layout.mode ?? "")
        ? layout.mode!
        : "orbit",
    ),
    [scale, setScale] = useState(
      [1, 3, 10, 30].includes(layout.scale ?? 0) ? layout.scale! : 3,
    ),
    [trails, setTrails] = useState(layout.trails !== false),
    [resetKey, setResetKey] = useState(0);
  const initialTab = route.get("tab") ?? layout.tab;
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [tab, setTab] = useState(
      ["signals", "rollout", "statistics", "editor"].includes(initialTab ?? "")
        ? initialTab!
        : "rewards",
    ),
    [cumulative, setCumulative] = useState(layout.cumulative === true);
  const [hidden, setHidden] = useState<string[]>(
    Array.isArray(layout.hidden)
      ? layout.hidden.filter((x) => typeof x === "string")
      : [],
  );
  const [showSignals, setShowSignals] = useState(false),
    [showMeta, setShowMeta] = useState(false);
  const [stacked, setStacked] = useState(layout.stacked !== false);
  const loadedPath = useRef(route.get("bag") ?? "");
  const profilePath = useRef(route.get("bag") ?? "");
  const comparisonPath = useRef(route.get("compare") ?? "");
  const timeRef = useRef(time);
  timeRef.current = time;
  const run = runs.find((r) => r.id === runId);
  const refresh = async () => {
    try {
      const data = await get<{ runs: Run[]; errors: { error: string }[] }>(
        "/api/catalog",
      );
      setRuns(data.runs);
      setError(data.errors.map((e) => e.error).join("; "));
      setRunId((id) =>
        data.runs.some((r) => r.id === id) ? id : (data.runs[0]?.id ?? ""),
      );
    } catch (e) {
      setError(String(e));
    }
  };
  useEffect(() => {
    refresh();
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(
        "rs.layout",
        JSON.stringify({
          hidden,
          mode,
          scale,
          trails,
          tab,
          cumulative,
          speed,
          stacked,
        }),
      );
    } catch {
      /* Browser storage may be disabled; playback remains available. */
    }
  }, [hidden, mode, scale, trails, tab, cumulative, speed, stacked]);
  useEffect(() => {
    if (run && !run.episodes.some((e) => e.path === path))
      setPath(run.episodes[0]?.path ?? "");
  }, [run, path]);
  useEffect(() => {
    if (profilePath.current !== path) {
      setResultKey("");
      profilePath.current = path;
    }
    setProfiles([]);
    if (!path) return;
    const c = new AbortController();
    get<{ profiles: ProfileOption[] }>(
      `/api/profiles?path=${encodeURIComponent(path)}`,
      c.signal,
    )
      .then((d) => setProfiles(d.profiles))
      .catch((e) => {
        if (e.name !== "AbortError") setError(String(e));
      });
    return () => c.abort();
  }, [path, runs]);
  useEffect(() => {
    if (comparisonPath.current !== comparePath) {
      setCompareKey("");
      comparisonPath.current = comparePath;
    }
    setCompareProfiles([]);
    if (!comparePath) return;
    const c = new AbortController();
    get<{ profiles: ProfileOption[] }>(
      `/api/profiles?path=${encodeURIComponent(comparePath)}`,
      c.signal,
    )
      .then((d) => setCompareProfiles(d.profiles))
      .catch((e) => {
        if (e.name !== "AbortError") setError(String(e));
      });
    return () => c.abort();
  }, [comparePath, runs]);
  useEffect(() => {
    setPlaying(false);
    if (loadedPath.current !== path) {
      setEpisode(null);
      setPrimaryId("");
      setTime(0);
      setRange(null);
      loadedPath.current = path;
    }
    if (!path) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    get<Episode>(
      `/api/episode?path=${encodeURIComponent(path)}&result=${encodeURIComponent(resultKey)}`,
      controller.signal,
    )
      .then((data) => {
        setEpisode(data);
        const display = data.analysis?.profile.display;
        if (display?.visible_terms)
          setHidden(
            Object.keys(data.header.rewards).filter(
              (k) => !display.visible_terms!.includes(k),
            ),
          );
        if (display?.trajectory_color) setColorField(display.trajectory_color);
        else
          setColorField((key) =>
            key.startsWith("rollout:") || key in channels(data, null)
              ? key
              : "",
          );
      })
      .catch((e) => {
        if (e.name !== "AbortError") setError(String(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, resultKey]);
  useEffect(() => {
    setCompare(null);
    if (!comparePath) return;
    const controller = new AbortController();
    get<Episode>(
      `/api/episode?path=${encodeURIComponent(comparePath)}&result=${encodeURIComponent(compareKey)}`,
      controller.signal,
    )
      .then(setCompare)
      .catch((e) => {
        if (e.name !== "AbortError") setError(String(e));
      });
    return () => controller.abort();
  }, [comparePath, compareKey]);
  const duration = Math.max(
    episode?.summary.duration_s ?? 0,
    compare?.summary.duration_s ?? 0,
  );
  useEffect(() => {
    if (episode) setTime((value) => Math.min(value, duration));
  }, [duration, episode]);
  useEffect(() => {
    if (playing || loading || !episode) return;
    const q = new URLSearchParams();
    for (const [key, value] of Object.entries({
      run: runId,
      bag: path,
      result: resultKey,
      compare: comparePath,
      compare_result: compareKey,
      time: String(time),
      color: colorField,
      tab,
      scale: logColor ? "log" : "",
      from: rollout.options.start ? String(rollout.options.start) : "",
      to:
        rollout.options.end !== episode.frames.length - 2
          ? String(rollout.options.end)
          : "",
      gamma: rollout.options.gamma?.toString(),
      lambda: rollout.options.lambda?.toString(),
      bootstrap: rollout.options.bootstrap ? "" : "0",
      context: rollout.options.mode === "original" ? "original" : "",
      norm: rollout.options.normalization,
      critic: rollout.options.head,
    })) {
      if (value) q.set(key, value);
    }
    history.replaceState(null, "", "?" + q.toString());
  }, [
    runId,
    path,
    resultKey,
    comparePath,
    compareKey,
    time,
    tab,
    logColor,
    rollout.options,
    colorField,
    playing,
    loading,
    episode,
  ]);

  const frameIndex = episode ? indexAt(episode.frames, time) : 0,
    frame = episode?.frames[frameIndex];
  const comparisonFrame = compare?.frames[indexAt(compare.frames, time)];
  const seek = (t: number) => {
    setPlaying(false);
    setTime(Math.min(duration, Math.max(0, t)));
  };
  const step = (direction: number) => {
    if (episode) {
      const i = Math.min(
        episode.frames.length - 1,
        Math.max(0, frameIndex + direction),
      );
      seek(episode.frames[i].t_ns / 1e9);
    }
  };
  useEffect(() => {
    if (!playing || !episode) return;
    let raf = 0,
      previous = performance.now();
    const loop = (now: number) => {
      const next = Math.min(
        duration,
        timeRef.current + ((now - previous) / 1000) * speed,
      );
      previous = now;
      timeRef.current = next;
      setTime(next);
      if (next >= duration) setPlaying(false);
      else raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, duration, episode]);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (deleting || !episode) return;
      if ((e.target as HTMLElement).matches("input,select,textarea,button"))
        return;
      if (e.code === "Space") {
        e.preventDefault();
        setPlaying((p) => !p);
      }
      if (e.code === "ArrowRight") {
        e.preventDefault();
        step(1);
      }
      if (e.code === "ArrowLeft") {
        e.preventDefault();
        step(-1);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });
  const definitions = useMemo(
    () => channels(episode, compare),
    [episode, compare],
  );
  const curves = tab === "rewards" || tab === "signals";
  const keys = curves
    ? Object.keys(definitions).filter((k) =>
        tab === "rewards" ? !k.includes(":") : k.includes(":"),
      )
    : [];
  const scene = episode?.header.scene;
  const objects = scene?.entities.filter((e) => e.role !== "obstacle") ?? [];
  const scenes = [scene, compare?.header.scene];
  const primary = primaryId || scene?.primary || objects[0]?.id;
  const sceneOptions = {
    primaryId: primary,
    obstaclesVisible,
    cloudsVisible,
    liveVelocity,
    logColor,
  };
  const rewardColors = useMemo(
    () =>
      Object.fromEntries(
        [
          ...new Set([
            ...Object.keys(episode?.header.rewards ?? {}),
            ...Object.keys(compare?.header.rewards ?? {}),
          ]),
        ].map((key, i) => [
          key,
          episode?.header.rewards[key]?.color ?? colors[i % colors.length],
        ]),
      ),
    [episode, compare],
  );
  const toggleChannel = (key: string) =>
    setHidden((previous) =>
      previous.includes(key)
        ? previous.filter((item) => item !== key)
        : [...previous, key],
    );
  const allEpisodes = runs.flatMap((r) =>
    r.episodes.map((e) => ({ ...e, runLabel: runLabel(r) })),
  );
  const visible = (run?.episodes ?? []).filter(
    (e) =>
      (e.episode_id + " " + e.reason)
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (filter === "all" || (filter === "complete" ? e.complete : !e.complete)),
  );
  const events = useMemo(
    () =>
      episode?.frames.flatMap((f) =>
        f.events.map((label) => ({ label, time: f.t_ns / 1e9 })),
      ) ?? [],
    [episode],
  );
  const cumulativeValues = useMemo(
    () => (episode ? series(episode, "total", true) : []),
    [episode],
  );
  const elapsedReturn = cumulativeValues[frameIndex];
  const rolloutField = colorField.startsWith("rollout:")
    ? colorField.slice(8)
    : "";
  const [colorA, colorB, colorDomain] = useMemo(() => {
    let extent = 0;
    const values = [episode, compare].map((item, index) => {
      if (!item || !colorField) return;
      const column = rolloutField
        ? ((index ? rollout.compareSeries : rollout.series)[rolloutField] ?? [])
        : series(item, colorField, cumulative);
      for (const v of column)
        if (v != null) extent = Math.max(extent, Math.abs(v));
      return column;
    });
    return [
      values[0],
      values[1],
      [-extent || -1, extent || 1] as [number, number],
    ] as const;
  }, [
    episode,
    compare,
    colorField,
    cumulative,
    rolloutField,
    rollout.series,
    rollout.compareSeries,
  ]);
  const exportCsv = () => {
    if (!episode) return;
    const names = Object.keys(episode.header.rewards);
    const rows = [
      ["step", "time_s", "total_reward", ...names],
      ...episode.frames
        .slice(1)
        .map((f) => [
          f.step_index,
          f.t_ns / 1e9,
          f.total_reward ?? "",
          ...names.map((n) => f.rewards?.[n] ?? ""),
        ]),
    ];
    const blob = new Blob([rows.map((r) => r.join(",")).join("\n")], {
      type: "text/csv",
    });
    const url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = episode.header.episode_id + ".csv";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="app">
      <a className="skip-link" href="#analysis">
        跳到回放分析
      </a>
      {deleting && (
        <DeleteDialog
          selection={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={async (recovery) => {
            const removed = deleting;
            setDeleting(null);
            setPlaying(false);
            if (removed.scope === "run" || comparePath === removed.path)
              setComparePath("");
            setPath("");
            setEpisode(null);
            await refresh();
            setNotice(`已移入回收目录：${recovery}`);
          }}
        />
      )}
      <header className="topbar">
        <div className="brand">
          <strong>
            REWARD<span>SHAPER</span>
          </strong>
          <span className="version">离线轨迹与奖励分析</span>
        </div>
        <div className="header-right">
          LOCAL · OFFLINE
          <button
            className="icon-button"
            title="刷新录制目录"
            aria-label="刷新录制目录"
            onClick={refresh}
          >
            <RefreshCw aria-hidden="true" size={16} />
          </button>
        </div>
      </header>
      <div className="workspace">
        <aside className={"sidebar" + (expanded ? " expanded" : "")}>
          <button
            className="compact-directory"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <span>{expanded ? "收起目录" : "切换回合"}</span>
            <span>{episode?.header.episode_id}</span>
          </button>
          <h2 className="library-heading">录制目录</h2>
          <label className="field-label" htmlFor="run-select">
            实验运行
          </label>
          <select
            id="run-select"
            value={runId}
            onChange={(e) => setRunId(e.target.value)}
          >
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {runLabel(r)}
              </option>
            ))}
          </select>
          <div className="library-count">
            <strong>{run?.episodes.length ?? 0}</strong> episodes{" "}
            <span>
              {run?.metadata.source === "synthetic" ? "合成数据" : "已录制数据"}
            </span>
          </div>
          <input
            className="search"
            placeholder="搜索回合 / 结束原因…"
            name="episode-search"
            autoComplete="off"
            spellCheck={false}
            aria-label="搜索回合"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="segmented filter">
            {[
              ["all", "全部"],
              ["complete", "完整"],
              ["incomplete", "未完成"],
            ].map(([v, l]) => (
              <button
                key={v}
                className={filter === v ? "active" : ""}
                aria-pressed={filter === v}
                onClick={() => setFilter(v)}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="episode-list">
            {visible.map((e) => (
              <button
                key={e.path}
                aria-current={e.path === path ? "true" : undefined}
                className={
                  "episode-item " + (e.path === path ? "selected" : "")
                }
                onClick={() => setPath(e.path)}
              >
                <div>
                  <span>{e.episode_id}</span>
                  <i className={e.complete ? "complete" : "incomplete"} />
                </div>
                <small>
                  ENV {e.env_id} <span>{e.duration_s.toFixed(2)} s</span>
                </small>
                <div className="episode-return">
                  <b>{number(e.return, 2)}</b>
                  <small>{e.reason}</small>
                </div>
              </button>
            ))}
            {!visible.length && (
              <p className="empty-small">暂无回合。录制完成后点击刷新。</p>
            )}
          </div>
          <div className="sidebar-bottom">
            <button
              className="danger quiet"
              disabled={!run}
              onClick={() => {
                if (run) {
                  setPlaying(false);
                  setDeleting({
                    path: run.id,
                    scope: "run",
                    label: `${run.label} · ${run.episodes.length} 个回合`,
                  });
                }
              }}
            >
              删除整组录制
            </button>
            <p>MCAP · 本地离线回放</p>
          </div>
        </aside>
        <main id="analysis" tabIndex={-1}>
          <div className="page-title">
            <div>
              <h1>轨迹与奖励</h1>
              <p>
                {episode
                  ? `${episode.header.label} / ${episode.header.episode_id}`
                  : "选择一个回合，探索运动与奖励的关系。"}
              </p>
            </div>
            <div className="title-actions">
              <button
                onClick={() => setShowMeta(!showMeta)}
                disabled={!episode}
              >
                运行信息
              </button>
              <button
                className="danger quiet"
                disabled={!episode}
                onClick={() => {
                  if (episode) {
                    setPlaying(false);
                    setDeleting({
                      path,
                      scope: "episode",
                      label: episode.header.episode_id,
                    });
                  }
                }}
              >
                删除当前 bag
              </button>
              <button onClick={exportCsv} disabled={!episode}>
                <Download aria-hidden="true" size={15} />
                导出 CSV
              </button>
            </div>
          </div>
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button onClick={() => setNotice("")}>关闭提示</button>
            </div>
          )}
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          {showMeta && episode && (
            <div className="metadata">
              <button onClick={() => setShowMeta(false)}>关闭</button>
              <pre>
                {JSON.stringify(
                  {
                    summary: episode.summary,
                    analysis: episode.analysis,
                    metadata: episode.header.run_metadata,
                    episode: episode.header.metadata,
                    config: episode.header.config,
                  },
                  null,
                  2,
                )}
              </pre>
            </div>
          )}
          {!episode ? (
            <div className="empty">
              <Box aria-hidden="true" size={48} />
              <h2>{loading ? "正在读取回合…" : "打开你的运动记录"}</h2>
              <p>在侧栏选择录制数据，或使用 reward-shaper demo 生成示例。</p>
            </div>
          ) : (
            <>
              {loading && <p role="status">正在读取奖励结果…</p>}
              <section className="profile-bar" aria-label="奖励配置">
                <label>
                  A 奖励配置
                  <select
                    name="reward-profile-a"
                    aria-label="A 奖励配置"
                    value={resultKey}
                    onChange={(e) => setResultKey(e.target.value)}
                  >
                    {profiles.map((p) => (
                      <option
                        key={p.id}
                        value={p.id}
                        disabled={p.ready === false}
                      >
                        {p.label} · {p.ready === false ? "待计算" : p.mode}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  onClick={() => {
                    setComparePath(path);
                    setCompareKey("");
                  }}
                >
                  比较同一轨迹
                </button>
                {comparePath && (
                  <label>
                    B 奖励配置
                    <select
                      name="reward-profile-b"
                      aria-label="B 奖励配置"
                      value={compareKey}
                      onChange={(e) => setCompareKey(e.target.value)}
                    >
                      {compareProfiles.map((p) => (
                        <option
                          key={p.id}
                          value={p.id}
                          disabled={p.ready === false}
                        >
                          {p.label} · {p.ready === false ? "待计算" : p.mode}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <span>
                  {editor.dirty
                    ? editor.preview
                      ? "A · 调权预览，尚未保存"
                      : "参数尚未保存"
                    : episode.analysis
                      ? "固定轨迹 · 候选奖励"
                      : "原始记录"}
                </span>
              </section>
              {profiles.some((p) => p.ready === false) && (
                <p className="analysis-status">
                  部分配置尚未计算，请先在项目环境生成离线奖励结果，再刷新目录。
                </p>
              )}
              {episode.analysis && (
                <div className="analysis-status" role="status">
                  <span>
                    配置：
                    {episode.analysis.profile.label ??
                      episode.analysis.profile.id}{" "}
                    · 来源：
                    {String(
                      episode.analysis.profile.provenance?.source ??
                        episode.analysis.profile.mode,
                    )}
                  </span>
                  {Object.entries(episode.analysis.capabilities)
                    .filter(([, v]) => !v.available)
                    .map(([k, v]) => (
                      <p key={k}>
                        {episode.header.rewards[k]?.label ?? k} 不可用：
                        {v.missing.join("、")}
                      </p>
                    ))}
                  {frame?.coverage != null && frame.coverage < 1 && (
                    <p>
                      本步覆盖率 {Math.round(frame.coverage * 100)}% ·
                      已知项小计 {number(frame.known_sum)} · 完整 Total 不可用
                    </p>
                  )}
                </div>
              )}
              {compare?.analysis && (
                <div className="analysis-status">
                  B ·{" "}
                  {compare.analysis.profile.label ??
                    compare.analysis.profile.id}
                  {Object.entries(compare.analysis.capabilities)
                    .filter(([, v]) => !v.available)
                    .map(([k, v]) => (
                      <p key={k}>
                        {k} 缺少 {v.missing.join("、")}
                      </p>
                    ))}
                  {comparisonFrame?.coverage != null &&
                    comparisonFrame.coverage < 1 && (
                      <p>
                        本步覆盖率 {Math.round(comparisonFrame.coverage * 100)}%
                        · 已知项小计 {number(comparisonFrame.known_sum)}
                      </p>
                    )}
                </div>
              )}
              <div className="stats">
                <div>
                  <span>
                    当前帧 ·{" "}
                    {frameIndex ? "STEP " + frame!.step_index : "初始状态"}
                  </span>
                  <b data-testid="step-value">
                    {frameIndex}
                    <small> / {episode.summary.steps}</small>
                  </b>
                </div>
                <div>
                  <span>采样时刻</span>
                  <b data-testid="sample-time">
                    {number(frame!.t_ns / 1e9, 3)}
                    <small> s</small>
                  </b>
                </div>
                <div>
                  <span>本步 REWARD</span>
                  <b className="mint" data-testid="reward-value">
                    {number(frame!.total_reward)}
                  </b>
                </div>
                <div>
                  <span>累计 RETURN</span>
                  <b>{number(elapsedReturn, 3)}</b>
                </div>
                <div>
                  <span>录制状态</span>
                  <b className="state-text">
                    {time > episode.summary.duration_s
                      ? "已结束"
                      : frame!.terminated
                        ? "TERMINATED"
                        : frame!.truncated
                          ? "TRUNCATED"
                          : frameIndex === 0
                            ? "INITIAL"
                            : "PLAYBACK"}
                  </b>
                </div>
              </div>
              <div className="inspect-grid">
                <section className="scene-panel" id="playback" tabIndex={-1}>
                  <div className="panel-heading">
                    <h2>
                      {episode.header.scene.entities.length
                        ? "轨迹分布"
                        : "状态序列"}
                    </h2>
                    <a className="panel-link" href="#plots">
                      查看分析
                    </a>
                    <span className="badge">
                      {scene?.entities.length ? "世界坐标 · Z-UP" : "原始采样"}
                    </span>
                  </div>
                  {episode.header.scene.entities.length > 0 && (
                    <div className="scene-toolbar">
                      <div className="segmented">
                        {[
                          ["orbit", "自由"],
                          ["follow", "跟随"],
                          ["top", "俯视"],
                          ["path", "路径"],
                          ["terminal", "终点"],
                        ].map(([v, l]) => (
                          <button
                            key={v}
                            className={mode === v ? "active" : ""}
                            aria-pressed={mode === v}
                            onClick={() => setMode(v)}
                          >
                            {l}
                          </button>
                        ))}
                      </div>
                      <label>
                        <input
                          type="checkbox"
                          checked={trails}
                          onChange={(e) => setTrails(e.target.checked)}
                        />
                        轨迹
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={velocities}
                          onChange={(e) => setVelocities(e.target.checked)}
                        />
                        末帧速度
                      </label>
                      <label>
                        模型 ×
                        <select
                          aria-label="模型显示倍率"
                          value={scale}
                          onChange={(e) => setScale(+e.target.value)}
                        >
                          {[1, 3, 10, 30].map((n) => (
                            <option key={n}>{n}</option>
                          ))}
                        </select>
                      </label>
                      <button
                        className="icon-button"
                        aria-label="重置相机"
                        title="重置相机"
                        onClick={() => setResetKey((k) => k + 1)}
                      >
                        <RotateCcw aria-hidden="true" size={15} />
                      </button>
                      {objects.length > 1 && (
                        <label>
                          主体
                          <select
                            aria-label="主轨迹"
                            value={primary}
                            onChange={(e) => setPrimaryId(e.target.value)}
                          >
                            {objects.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.label ?? o.id}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <label>
                        <input
                          type="checkbox"
                          checked={liveVelocity}
                          onChange={(e) => setLiveVelocity(e.target.checked)}
                        />
                        当前速度
                      </label>
                      {scenes.some(
                        (s) =>
                          s?.obstacles?.length ||
                          s?.entities.some((e) => e.role === "obstacle"),
                      ) && (
                        <label>
                          <input
                            type="checkbox"
                            checked={obstaclesVisible}
                            onChange={(e) =>
                              setObstaclesVisible(e.target.checked)
                            }
                          />
                          障碍物
                        </label>
                      )}
                      {scenes.some((s) => s?.pointclouds?.length) && (
                        <label>
                          <input
                            type="checkbox"
                            checked={cloudsVisible}
                            onChange={(e) => setCloudsVisible(e.target.checked)}
                          />
                          点云
                        </label>
                      )}
                      <label className="trajectory-color-control">
                        轨迹着色
                        <select
                          name="trajectory-color"
                          aria-label="轨迹着色"
                          value={colorField}
                          onChange={(e) => {
                            setColorField(e.target.value);
                            if (e.target.value) {
                              setMode("path");
                              setScale(1);
                            }
                          }}
                        >
                          <option value="">实体颜色</option>
                          {["奖励", "状态 / 动作", "Rollout"].map(
                            (name, group) => (
                              <optgroup label={name} key={name}>
                                {group === 2
                                  ? Object.entries(rollout.labels).map(
                                      ([k, label]) => (
                                        <option key={k} value={"rollout:" + k}>
                                          {label}
                                        </option>
                                      ),
                                    )
                                  : Object.entries(definitions)
                                      .filter(
                                        ([k]) => k.includes(":") === !!group,
                                      )
                                      .map(([k, v]) => (
                                        <option key={k} value={k}>
                                          {v.label ?? k}
                                        </option>
                                      ))}
                              </optgroup>
                            ),
                          )}
                          {rolloutField && !rollout.labels[rolloutField] && (
                            <option value={colorField} disabled>
                              {rolloutField} · 本段无数据
                            </option>
                          )}
                        </select>
                      </label>
                    </div>
                  )}
                  <div className={"scene-pair " + (compare ? "split" : "")}>
                    <div className="scene-cell">
                      <Scene
                        {...sceneOptions}
                        colorBounds={
                          rolloutField ? rollout.result?.bounds : undefined
                        }
                        colorValues={colorA}
                        episode={source!}
                        frame={frame!}
                        path={path}
                        mode={mode}
                        scale={scale}
                        velocities={velocities}
                        trails={trails}
                        resetKey={resetKey}
                        colorField={colorField}
                        cumulative={cumulative}
                        colorDomain={colorDomain}
                        onSeek={seek}
                      />
                      <span className="scene-caption">
                        A · {episode.header.episode_id} ·{" "}
                        {episode.analysis?.profile.label ?? "原始记录"}
                      </span>
                      {time > episode.summary.duration_s && (
                        <div className="ended">A 已结束</div>
                      )}
                    </div>
                    {compare && comparisonFrame && (
                      <div className="scene-cell">
                        <Scene
                          {...sceneOptions}
                          colorBounds={
                            rolloutField
                              ? rollout.comparison?.bounds
                              : undefined
                          }
                          colorValues={colorB}
                          episode={compare}
                          frame={comparisonFrame}
                          path={comparePath}
                          mode={mode}
                          scale={scale}
                          velocities={velocities}
                          trails={trails}
                          resetKey={resetKey}
                          colorField={colorField}
                          cumulative={cumulative}
                          colorDomain={colorDomain}
                          onSeek={seek}
                        />
                        <span className="scene-caption">
                          B · {compare.header.episode_id} ·{" "}
                          {compare.analysis?.profile.label ?? "原始记录"}
                        </span>
                        {time > compare.summary.duration_s && (
                          <div className="ended">B 已结束</div>
                        )}
                      </div>
                    )}
                  </div>
                  {colorField && (
                    <div className="reward-color-legend">
                      <select
                        value={logColor ? "log" : "linear"}
                        aria-label="轨迹色阶"
                        onChange={(e) => setLogColor(e.target.value === "log")}
                      >
                        <option value="linear">线性色阶</option>
                        <option value="log">对称对数色阶</option>
                      </select>
                      <span>负 {number(colorDomain[0], 3)}</span>
                      <i />
                      <span>正 {number(colorDomain[1], 3)}</span>
                      <small>
                        {rolloutField
                          ? "选区 · " +
                            (rollout.labels[rolloutField] ?? "无数据")
                          : colorField.includes(":")
                            ? definitions[colorField]?.label
                            : cumulative
                              ? "累计贡献"
                              : "逐步贡献"}{" "}
                        · {compare && "A/B 共享色标 · "}
                        {rolloutField && "浅蓝为选区外 · "}灰色为缺失 ·
                        点击轨迹定位
                      </small>
                      {rolloutField && (
                        <a
                          className="panel-link"
                          href="#plots"
                          onClick={() => setTab("rollout")}
                        >
                          调整选区
                        </a>
                      )}
                    </div>
                  )}
                  <div className="scene-legend">
                    {episode.header.scene.entities.map((e) => (
                      <span key={e.id}>
                        <i style={{ background: entityColor(e) }} />
                        {e.label ?? e.id}
                      </span>
                    ))}
                    <small>拖动旋转 · 滚轮缩放 · 右键平移</small>
                  </div>
                  <section className="timeline">
                    <div className="transport">
                      <button
                        className="icon-button"
                        aria-label="回到起点"
                        onClick={() => seek(0)}
                      >
                        <ChevronsLeft aria-hidden="true" size={18} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label="上一步"
                        onClick={() => step(-1)}
                      >
                        <ChevronLeft aria-hidden="true" size={18} />
                      </button>
                      <button
                        className="play-button"
                        aria-label={playing ? "暂停" : "播放"}
                        onClick={() => {
                          if (time >= duration) setTime(0);
                          setPlaying((p) => !p);
                        }}
                      >
                        {playing ? (
                          <Pause aria-hidden="true" size={18} />
                        ) : (
                          <Play aria-hidden="true" size={18} />
                        )}
                      </button>
                      <button
                        className="icon-button"
                        aria-label="下一步"
                        onClick={() => step(1)}
                      >
                        <ChevronRight aria-hidden="true" size={18} />
                      </button>
                      <select
                        aria-label="播放速度"
                        value={speed}
                        onChange={(e) => setSpeed(+e.target.value)}
                      >
                        {[0.25, 0.5, 1, 2, 4].map((s) => (
                          <option key={s} value={s}>
                            {s}×
                          </option>
                        ))}
                      </select>
                      <b>
                        {number(time, 3)} <span>/ {number(duration, 3)} s</span>
                      </b>
                    </div>
                    <div className="timeline-track">
                      <input
                        type="range"
                        aria-label="回放时间轴"
                        min={0}
                        max={duration || 1}
                        step={0.001}
                        value={time}
                        onChange={(e) => seek(+e.target.value)}
                      />
                      <div className="event-markers">
                        {events.map((e, i) => (
                          <button
                            key={i}
                            title={`${e.label} · ${e.time.toFixed(3)} s`}
                            aria-label={`跳转 ${e.label} ${i}`}
                            style={{
                              left: `${duration ? (e.time / duration) * 100 : 0}%`,
                            }}
                            onClick={() => seek(e.time)}
                          />
                        ))}
                      </div>
                      <div className="time-labels">
                        <span>00:00</span>
                        <span>{(duration / 2).toFixed(2)} s</span>
                        <span>{duration.toFixed(2)} s</span>
                      </div>
                    </div>
                    <div className="timeline-note">
                      帧 0 为初始状态。Step n 的奖励显示在帧 n + 1。
                    </div>
                  </section>
                  <TerminalVectors
                    episode={episode}
                    onSeek={() => {
                      seek(episode.summary.duration_s);
                      setMode("terminal");
                      setScale(1);
                      setVelocities(true);
                      setResetKey((k) => k + 1);
                    }}
                  />
                  {compare && comparePath !== path && (
                    <TerminalVectors
                      episode={compare}
                      onSeek={() => {
                        seek(compare.summary.duration_s);
                        setMode("terminal");
                        setScale(1);
                        setVelocities(true);
                        setResetKey((k) => k + 1);
                      }}
                    />
                  )}
                  <div className="compare-row">
                    <SplitSquareHorizontal aria-hidden="true" size={16} />
                    <label htmlFor="compare-select">比较</label>
                    <select
                      id="compare-select"
                      value={comparePath}
                      onChange={(e) => setComparePath(e.target.value)}
                    >
                      <option value="">选择另一回合 · 按起点对齐</option>
                      {allEpisodes.map((e) => (
                        <option key={e.path} value={e.path}>
                          {e.runLabel} / {e.episode_id}
                        </option>
                      ))}
                    </select>
                  </div>
                  {compare && (
                    <div className="compare-notice">
                      <span className="mint">A 实线</span>
                      <span className="amber">B 虚线</span>
                      {comparePath === path
                        ? "同一轨迹，比较奖励配置；动作与状态相同。"
                        : "按回合起点对齐；短回合结束后停止。"}
                      {compare.frames.at(-1)?.candidate_outcome && (
                        <span>
                          B 候选结果：{compare.frames.at(-1)?.candidate_outcome}
                        </span>
                      )}
                    </div>
                  )}
                  <div className="inspector">
                    <div className="section-label">
                      当前采样值{" "}
                      <span>
                        {frameIndex === 0
                          ? "初始状态，无动作奖励"
                          : `transition ${frame!.step_index}`}
                      </span>
                    </div>
                    <div className="value-grid">
                      {Object.entries(frame!.rewards ?? {}).map(
                        ([name, value], i) => (
                          <div key={name}>
                            <span>
                              <i
                                style={{
                                  background: rewardColors[name],
                                }}
                              />
                              {episode.header.rewards[name]?.label ?? name}
                            </span>
                            <b>{number(value, 6)}</b>
                          </div>
                        ),
                      )}
                    </div>
                    {!episode.header.rewards ||
                    !Object.keys(episode.header.rewards).length ? (
                      <p className="empty-small">
                        此录制未计算 reward；缺失值不作为零显示。
                      </p>
                    ) : null}
                    <div className="events-inline">
                      {[
                        ...frame!.events,
                        ...(frame!.candidate_events ?? []).map(
                          (e) => "候选：" + e,
                        ),
                      ].map((event, i) => (
                        <span key={i}>{event}</span>
                      ))}
                    </div>
                  </div>
                </section>
                <section className="charts-panel" id="plots" tabIndex={-1}>
                  <div className="panel-heading">
                    <h2>轨迹分析</h2>
                    <a className="panel-link" href="#playback">
                      回到轨迹
                    </a>
                    {curves && (
                      <button
                        className="icon-button"
                        aria-label="选择曲线"
                        title="选择曲线"
                        aria-expanded={showSignals}
                        onClick={() => setShowSignals(!showSignals)}
                      >
                        <SlidersHorizontal aria-hidden="true" size={15} />
                      </button>
                    )}
                  </div>
                  <div className="chart-controls">
                    <div className="segmented analysis-tabs">
                      {[
                        ["rewards", "Reward"],
                        ["rollout", "Rollout"],
                        ["signals", "状态 / 动作"],
                        ["editor", "调权"],
                        ["statistics", "统计"],
                      ].map(([key, label]) => (
                        <button
                          key={key}
                          className={tab === key ? "active" : ""}
                          aria-pressed={tab === key}
                          onClick={() => setTab(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {tab === "rewards" && (
                      <div className="reward-options">
                        <label>
                          <input
                            type="checkbox"
                            checked={stacked}
                            onChange={(e) => setStacked(e.target.checked)}
                          />
                          堆叠
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={cumulative}
                            onChange={(e) => setCumulative(e.target.checked)}
                          />
                          累计
                        </label>
                      </div>
                    )}
                  </div>
                  {curves && showSignals && (
                    <div className="channel-picker">
                      {keys.map((k) => (
                        <label key={k}>
                          <input
                            type="checkbox"
                            checked={!hidden.includes(k)}
                            onChange={() => toggleChannel(k)}
                          />
                          {definitions[k as keyof typeof definitions].label ??
                            k}
                        </label>
                      ))}
                    </div>
                  )}
                  {(curves || tab === "rollout") && (
                    <div className="chart-help">
                      点击定位 · 拖选区间放大 · 双击复位
                      {range && (
                        <button onClick={() => setRange(null)}>重置范围</button>
                      )}
                    </div>
                  )}
                  <div className="plots" key={tab}>
                    {tab === "rollout" && (
                      <RolloutPanel
                        model={rollout}
                        episode={episode}
                        compare={compare}
                        time={time}
                        onSeek={seek}
                        range={range}
                        onRange={setRange}
                      />
                    )}
                    {tab === "editor" && source && (
                      <ProfileEditor
                        key={path + "#" + resultKey}
                        source={source}
                        model={editor}
                        path={path}
                        saved={(key, message) => {
                          if (loadedPath.current !== path) return;
                          setNotice(message);
                          editor.reset();
                          if (key) setResultKey(key);
                          refresh();
                        }}
                      />
                    )}
                    {tab === "statistics" && (
                      <Statistics
                        path={path}
                        result={resultKey}
                        preview={editor.dirty}
                        comparePath={comparePath}
                        compareResult={compareKey}
                      />
                    )}
                    {tab === "rewards" && stacked && (
                      <RewardStack
                        episode={episode}
                        compare={compare}
                        colors={rewardColors}
                        hidden={hidden}
                        onToggle={toggleChannel}
                        time={time}
                        cumulative={cumulative}
                        range={range}
                        onRange={setRange}
                        onSeek={seek}
                      />
                    )}
                    {keys
                      .filter((k) => !hidden.includes(k))
                      .map((k, i) => (
                        <Plot
                          key={k}
                          episode={episode}
                          compare={compare}
                          field={k}
                          label={
                            definitions[k as keyof typeof definitions].label ??
                            k
                          }
                          unit={definitions[k as keyof typeof definitions].unit}
                          time={time}
                          cumulative={cumulative}
                          range={range}
                          onRange={setRange}
                          onSeek={seek}
                          color={
                            k === "total"
                              ? "#183244"
                              : (rewardColors[k] ??
                                colors[keys.indexOf(k) % colors.length])
                          }
                        />
                      ))}
                  </div>
                </section>
              </div>
            </>
          )}
        </main>
      </div>
      <footer>
        REWARD-SHAPER <span>Recorded states. Exact rewards.</span>
        <span>SPACE 播放 / 暂停 &nbsp; ← → 单步</span>
      </footer>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
