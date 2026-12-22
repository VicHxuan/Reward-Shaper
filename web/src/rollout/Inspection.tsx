import { useMemo, useState, type ComponentProps } from "react";
import uPlot from "uplot";
import { TimePlot } from "../TimePlot";
import { alignSeries, extremaIndices, indexAt, number, type Episode } from "../types";
import { labels, type Analysis, type Sample } from "./math";
import { CreditMap } from "./CreditMap";
import type { RolloutModel } from "./model";

type Clock = Pick<ComponentProps<typeof TimePlot>, "time" | "range" | "onSeek" | "onRange">;
export type Props = Clock & {
  model: RolloutModel;
  episode: Episode;
  compare: Episode | null;
};

const fields = Object.keys(labels);

export function downloadCSV(
  a: Episode,
  result: Analysis,
  b: Episode | null,
  comparison: Analysis | null,
) {
  const lines = [
    [
      "source",
      "step",
      "t_ns",
      "terminated",
      "truncated",
      "boundaries_known",
      "recorded_bootstrap_mask",
      "recorded_trace_mask",
      "mode",
      "candidate",
      "normalization",
      "critics_json",
      ...fields,
    ].join(","),
  ];
  function append(source: string, episode: Episode, analysis: Analysis) {
    const [start, end] = analysis.bounds;
    const specs = analysis.heads.map(({ id, weight, gamma, lambda }) => ({ id, weight, gamma, lambda }));
    const json = '"' + JSON.stringify(specs).replaceAll('"', '""') + '"';
    for (let i = start + 1; i <= end + 1; i++) {
      const frame = episode.frames[i];
      lines.push(
        [
          source,
          i - 1,
          frame.t_ns,
          Number(frame.terminated),
          Number(frame.truncated),
          analysis.hasBoundary,
          frame.rl?.bootstrap_mask,
          frame.rl?.trace_mask,
          analysis.mode,
          !!episode.analysis,
          analysis.normalization,
          json,
          ...fields.map((key) => analysis.columns[key][i]),
        ].join(","),
      );
    }
  }
  append("A", a, result);
  if (b && comparison) append("B", b, comparison);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" }),
  );
  link.download = "rollout-" + result.bounds.join("-") + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function Curve({ model, episode, compare, field, ...clock }: Props & { field: string }) {
  const { series, compareSeries } = model;
  const { data, lines } = useMemo(() => {
    const ta = episode.frames.map((f) => f.t_ns / 1e9);
    const tb = compare?.frames.map((f) => f.t_ns / 1e9) ?? [];
    const union = [...new Set([...ta, ...tb])].sort((a, b) => a - b);
    const lines: uPlot.Series[] = [{}],
      cols: Sample[][] = [];
    function add(times: number[], values: Sample[] | undefined, isB: boolean) {
      if (!values) return;
      cols.push(alignSeries(times, values, union));
      lines.push({
        stroke: isB ? "#b35c18" : "#007d83",
        width: 1.6,
        dash: isB ? [4, 3] : undefined,
        points: { show: values.filter((v) => v != null).length <= 32, size: 5 },
        spanGaps: false,
        paths: uPlot.paths.stepped?.({ align: 1 }),
      });
    }
    add(ta, series[field], false);
    add(tb, compareSeries[field], true);
    const ids = extremaIndices(cols, union.length);
    const data = [
      ids.map((i) => union[i]),
      ...cols.map((col) => ids.map((i) => col[i])),
    ] as uPlot.AlignedData;
    return { data, lines };
  }, [episode, compare, series, compareSeries, field]);
  const { start, end } = model.options;
  const extent = useMemo<[number, number] | null>(
    () =>
      !start && end === episode.frames.length - 2
        ? null
        : [episode.frames[start].t_ns / 1e9, episode.frames[end + 1].t_ns / 1e9],
    [episode, start, end],
  );
  return (
    <TimePlot
      {...clock}
      range={clock.range ?? extent}
      data={data}
      lines={lines}
      height={142}
      zeroLine
      duration={Math.max(episode.summary.duration_s, compare?.summary.duration_s ?? 0)}
    />
  );
}

function sampleIndex(episode: Episode, time: number) {
  return time > episode.summary.duration_s + 1e-9 ? -1 : indexAt(episode.frames, time);
}

function fmt(x: Sample | undefined) {
  if (x == null) return "—";
  if (!x || (Math.abs(x) >= 1e-4 && Math.abs(x) < 1e4)) return number(x);
  return x.toExponential(3);
}

export function Inspection(p: Props) {
  const { episode, compare, model, time, onSeek } = p;
  const { start, end } = model.options;
  const available = Object.keys(model.labels);
  const [metric, setMetric] = useState("");
  const [credit, setCredit] = useState(false);
  const field = available.includes(metric)
    ? metric
    : (["gae", "discounted", "recordedAdvantage", "reward", "value"].find((k) =>
        available.includes(k),
      ) ?? available[0]);
  const i = sampleIndex(episode, time);
  const j = compare && model.comparison ? sampleIndex(compare, time) : -1;
  const step = i - 1,
    inside = step >= start && step <= end;
  const boundary =
    inside &&
    (episode.frames[i].terminated
      ? "已终止"
      : episode.frames[i].truncated
        ? "已截断"
        : step === end
          ? "选区末步"
          : "");
  const seek = (k: number) => onSeek(episode.frames[k + 1].t_ns / 1e9);
  const displayB =
    j > 0 && model.comparison && j > model.comparison.bounds[0] && j <= model.comparison.bounds[1] + 1;
  const near = Math.min(end, Math.max(step, start));
  const top = Math.max(start, Math.min(near - 3, end - 7));
  if (!model.result || !field) return null;
  return (
    <>
      <section aria-label="Rollout 指标曲线">
        <div className="roll-row">
          <select aria-label="Rollout 曲线" value={field} onChange={(e) => setMetric(e.target.value)}>
            {available.map((k) => (
              <option key={k} value={k}>
                {labels[k]}
              </option>
            ))}
          </select>
          <span className="roll-reading">
            {compare && "A "}
            {fmt(model.series[field]?.[i])}
            {compare && <span>　B {fmt(model.compareSeries[field]?.[j])}</span>}
          </span>
        </div>
        <Curve {...p} field={field} />
        <small>时间（s）{compare && " · A 实线 · B 虚线"}</small>
      </section>
      <section aria-label="当前 step" data-testid="rollout-inspector">
        <div className="roll-row">
          <strong>{inside ? "Step " + step : i === 0 ? "初始帧" : "游标在选区外"}</strong>
          {boundary && <small>{boundary}</small>}
          <div className="roll-nav">
            {inside ? (
              <>
                <button disabled={step === start} onClick={() => seek(step - 1)}>
                  上一步
                </button>
                <button disabled={step === end} onClick={() => seek(step + 1)}>
                  下一步
                </button>
              </>
            ) : (
              <button onClick={() => seek(start)}>定位起点</button>
            )}
          </div>
        </div>
        {inside && (
          <>
            {compare && (
              <small>按时间取最近已到达的样本。B {displayB ? "对应 step " + (j - 1) : "无样本"}。</small>
            )}
            <table className="roll-values" aria-label="当前步分析">
              <thead>
                <tr>
                  <th scope="col">指标</th>
                  <th scope="col">A</th>
                  {compare && (
                    <>
                      <th scope="col">B</th>
                      <th scope="col">B − A</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {available.map((k) => {
                  const a = model.series[k]?.[i],
                    b = model.compareSeries[k]?.[j];
                  return (
                    <tr key={k} aria-current={field === k}>
                      <th scope="row">
                        <button onClick={() => setMetric(k)} aria-label={"绘制 " + labels[k]}>
                          {labels[k]}
                        </button>
                      </th>
                      <td>{fmt(a)}</td>
                      {compare && (
                        <>
                          <td>{fmt(b)}</td>
                          <td>{fmt(a == null || b == null ? null : b - a)}</td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </>
        )}
      </section>
      {model.series.delta && (
        <details onToggle={(e) => setCredit(e.currentTarget.open)}>
          <summary>GAE 贡献热力图</summary>
          {credit && (
            <CreditMap analysis={model.result} current={near} episode={episode} onSeek={onSeek} />
          )}
        </details>
      )}
      <section>
        <div className="roll-row">
          <strong>A 逐步检查</strong>
          <div className="roll-nav">
            <button disabled={top === start} onClick={() => seek(Math.max(start, top - 5))}>
              上页
            </button>
            <button disabled={top + 7 >= end} onClick={() => seek(Math.min(end, top + 11))}>
              下页
            </button>
          </div>
        </div>
        <table className="roll-values" aria-label="选区逐步检查">
          <thead>
            <tr>
              <th scope="col">Step</th>
              <th scope="col">t / s</th>
              <th scope="col">Reward</th>
              <th scope="col">{labels[field]}</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: Math.min(end - top + 1, 8) }, (_, r) => {
              const k = top + r;
              return (
                <tr key={k} aria-current={step === k}>
                  <th scope="row">
                    <button aria-label={"查看 step " + k} onClick={() => seek(k)}>
                      {k}
                    </button>
                  </th>
                  <td>{number(episode.frames[k + 1].t_ns / 1e9, 3)}</td>
                  <td>{fmt(model.series.reward?.[k + 1])}</td>
                  <td>{fmt(model.series[field]?.[k + 1])}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </>
  );
}
