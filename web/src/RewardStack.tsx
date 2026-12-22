import { useMemo, useState } from "react";
import uPlot from "uplot";
import { TimePlot } from "./TimePlot";
import { rewardStack } from "./rewardStack";
import { extremaIndices, indexAt, number, series, type Episode } from "./types";

type Props = {
  episode: Episode;
  compare: Episode | null;
  colors: Record<string, string>;
  hidden: string[];
  onToggle: (key: string) => void;
  time: number;
  cumulative: boolean;
  range: [number, number] | null;
  onRange: (range: [number, number] | null) => void;
  onSeek: (time: number) => void;
};

export function RewardStack(p: Props) {
  const [selected, setSelected] = useState("A");
  const source = selected === "B" && p.compare ? "B" : "A";
  const episode = source === "B" ? p.compare! : p.episode;
  const keys = useMemo(() => Object.keys(episode.header.rewards), [episode]);
  const values = useMemo(
    () =>
      Object.fromEntries(
        keys.map((key) => [key, series(episode, key, p.cumulative)]),
      ),
    [episode, keys, p.cumulative],
  );
  const stack = useMemo(
    () =>
      rewardStack(
        episode,
        keys.filter((key) => !p.hidden.includes(key)),
        p.cumulative,
      ),
    [episode, keys, p.hidden, p.cumulative],
  );
  const prepared = useMemo(() => {
    const columns: (number | null)[][] = [];
    const lines: uPlot.Series[] = [{}];
    const bands: uPlot.Band[] = [];
    const paths = uPlot.paths.stepped!({ align: 1 });
    for (const layer of stack.layers) {
      for (const [top, bottom] of [
        [layer.positiveTop, layer.positiveBottom],
        [layer.negativeTop, layer.negativeBottom],
      ]) {
        const start = lines.length;
        columns.push(top, bottom);
        lines.push(
          {
            stroke: p.colors[layer.key],
            width: 0.5,
            paths,
            points: { show: false },
            spanGaps: false,
          },
          {
            stroke: p.colors[layer.key],
            width: 0,
            paths,
            points: { show: false },
            spanGaps: false,
          },
        );
        bands.push({
          series: [start, start + 1],
          fill: p.colors[layer.key] + "b3",
          dir: -1,
        });
      }
    }
    columns.push(stack.net);
    lines.push({
      stroke: "#183244",
      width: 1.5,
      dash: [5, 3],
      paths,
      points: { show: false },
      spanGaps: false,
    });
    // Select shared samples for every boundary so layers cannot drift apart.
    const ids = extremaIndices(
      [...columns, ...stack.layers.map((layer) => layer.values)],
      stack.times.length,
    );
    const data = [
      ids.map((i) => stack.times[i]),
      ...columns.map((col) => ids.map((i) => col[i])),
    ] as uPlot.AlignedData;
    return { data, lines, bands };
  }, [stack, p.colors]);
  const index = indexAt(episode.frames, p.time);
  const ended = p.time > episode.summary.duration_s + 1e-8;
  return (
    <section
      className="reward-stack plot-card"
      data-testid="reward-stack"
      aria-label="Reward 堆叠面积图"
    >
      <div className="stack-heading">
        <div>
          <strong>Reward 构成</strong>
          <span>堆叠面积 · {p.cumulative ? "累计" : "逐步"}</span>
        </div>
        {p.compare && (
          <select
            aria-label="堆叠图回合"
            value={source}
            onChange={(e) => setSelected(e.target.value)}
          >
            <option value="A">A 回合</option>
            <option value="B">B 回合</option>
          </select>
        )}
      </div>
      <div className="stack-summary">
        <span>
          可见项合计 <i className="net-line" />
        </span>
        <b data-testid="stack-net">
          {ended ? "已结束" : number(stack.net[index])}
        </b>
      </div>
      {stack.layers.length ? (
        <TimePlot
          {...prepared}
          height={205}
          zeroLine
          duration={Math.max(
            p.episode.summary.duration_s,
            p.compare?.summary.duration_s ?? 0,
          )}
          time={p.time}
          range={p.range}
          onRange={p.onRange}
          onSeek={p.onSeek}
        />
      ) : (
        <p className="empty-small stack-empty">
          {keys.length
            ? "选择下方 reward 项以显示堆叠图"
            : "此回合没有 reward 分项"}
        </p>
      )}
      <p className="stack-help">
        正值向上、负值向下；深色虚线为可见项之和。点击图例筛选。
      </p>
      <div className="stack-legend">
        {keys.map((key) => (
          <button
            key={key}
            aria-pressed={!p.hidden.includes(key)}
            aria-label={`堆叠分项 ${episode.header.rewards[key].label ?? key}`}
            onClick={() => p.onToggle(key)}
            title={episode.header.rewards[key].label ?? key}
          >
            <i style={{ background: p.colors[key] }} />
            <span>{episode.header.rewards[key].label ?? key}</span>
            <b>{ended ? "已结束" : number(values[key][index])}</b>
          </button>
        ))}
      </div>
    </section>
  );
}
