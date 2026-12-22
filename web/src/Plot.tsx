import { useMemo } from "react";
import uPlot from "uplot";
import { TimePlot } from "./TimePlot";
import {
  Episode,
  alignSeries,
  extremaIndices,
  series,
  number,
  indexAt,
} from "./types";

type Props = {
  episode: Episode;
  compare: Episode | null;
  field: string;
  label: string;
  unit?: string;
  time: number;
  cumulative: boolean;
  range: [number, number] | null;
  onRange: (r: [number, number] | null) => void;
  onSeek: (t: number) => void;
  color: string;
};
export function Plot(p: Props) {
  const full = useMemo(
    () => series(p.episode, p.field, p.cumulative),
    [p.episode, p.field, p.cumulative],
  );
  const comparison = useMemo(
    () => (p.compare ? series(p.compare, p.field, p.cumulative) : null),
    [p.compare, p.field, p.cumulative],
  );
  const prepared = useMemo(() => {
    const times = p.episode.frames.map((f) => f.t_ns / 1e9);
    const secondTimes = p.compare?.frames.map((f) => f.t_ns / 1e9) ?? [];
    const union = [...new Set([...times, ...secondTimes])].sort(
      (a, b) => a - b,
    );
    const cols = [
      alignSeries(times, full, union),
      ...(p.compare && comparison
        ? [alignSeries(secondTimes, comparison, union)]
        : []),
    ];
    const ids = extremaIndices(cols, union.length);
    const data = [
      ids.map((i) => union[i]),
      ...cols.map((col) => ids.map((i) => col[i])),
    ] as uPlot.AlignedData;
    const discrete =
      !p.field.startsWith("signal:") ||
      p.episode.header.signal_definitions[p.field.slice(7)]?.kind ===
        "discrete";
    const paths = discrete ? uPlot.paths.stepped?.({ align: 1 }) : undefined;
    const lines: uPlot.Series[] = [
      {},
      {
        stroke: p.color,
        width: 1.5,
        spanGaps: false,
        points: { show: false },
        paths,
      },
      ...(p.compare
        ? [
            {
              stroke: "#b35c18",
              width: 1.2,
              dash: [4, 3],
              spanGaps: false,
              points: { show: false },
              paths,
            },
          ]
        : []),
    ];
    return { data, lines };
  }, [p.episode, p.compare, p.field, p.color, full, comparison]);
  const index = indexAt(p.episode.frames, p.time),
    ended = p.time > p.episode.summary.duration_s + 1e-8;
  const bValue =
    p.compare && comparison
      ? comparison[indexAt(p.compare.frames, p.time)]
      : null;
  return (
    <div className="plot-card" data-testid="plot">
      <div className="plot-title">
        <span>
          <i style={{ background: p.color }} />
          {p.label}
          <small>{p.unit}</small>
        </span>
        <b>
          {p.compare ? "A " : ""}
          {ended ? "已结束" : number(full[index])}
          {p.compare && (
            <small className="amber">
              {" "}
              · B{" "}
              {p.time > p.compare.summary.duration_s
                ? "已结束"
                : number(bValue)}
            </small>
          )}
        </b>
      </div>
      {p.compare && (
        <div className="plot-difference" data-testid="difference">
          Δ B − A　
          {ended ||
          p.time > p.compare.summary.duration_s ||
          full[index] == null ||
          bValue == null
            ? "—"
            : number(bValue - full[index]!)}
        </div>
      )}
      <TimePlot
        {...prepared}
        duration={Math.max(
          p.episode.summary.duration_s,
          p.compare?.summary.duration_s ?? 0,
        )}
        time={p.time}
        range={p.range}
        onRange={p.onRange}
        onSeek={p.onSeek}
      />
    </div>
  );
}
