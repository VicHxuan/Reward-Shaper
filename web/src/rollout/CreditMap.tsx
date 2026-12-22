import { useMemo, useState } from "react";
import { number, type Episode } from "../types";
import { contributionRow, type Analysis } from "./math";

type Props = {
  analysis: Analysis;
  current: number;
  episode: Episode;
  onSeek: (t: number) => void;
};

// A moving, keyboard-accessible viewport on the triangular contribution map.
// Memory and drawing work are independent of the full matrix size.
export function CreditMap({ analysis, current, episode, onSeek }: Props) {
  const [lag, setLag] = useState(0);
  const [start, end] = analysis.bounds;
  const step = Math.min(end, Math.max(current, start));
  const source = Math.min(step + lag, end);
  const top = Math.max(start, Math.min(step - 2, end - 6));
  const left = Math.max(top, Math.min(source - 8, end - 23));
  const cellCount = Math.min(24, end - left + 1);
  const { rows, peak } = useMemo(() => {
    let peak = 0;
    const rows = Array.from({ length: Math.min(7, end - top + 1) }, (_, r) => {
      const k = top + r;
      const skip = Math.max(0, left - k);
      const values = contributionRow(analysis, k, cellCount, skip);
      return Array.from({ length: cellCount }, (_, i) => {
        const j = left + i - k - skip;
        const value = j < 0 ? undefined : values[j];
        if (value != null) peak = Math.max(peak, Math.abs(value));
        return value;
      });
    });
    return { rows, peak };
  }, [analysis, top, left, cellCount, end]);
  const selected = rows[step - top][source - left];
  return (
    <section className="rollout-credit" data-testid="credit-map" aria-label="GAE 贡献热力图">
      <header>
        <strong>未来 TD 对当前优势的贡献</strong>
        <span>当前步 ↓　来源步 →</span>
      </header>
      <div className="credit-axis">
        <span>{left}</span>
        <span>{cellCount > 1 ? left + cellCount - 1 : ""}</span>
      </div>
      <div className="credit-grid">
        {rows.map((row, r) => (
          <div className="credit-row" key={top + r}>
            <button
              aria-label={`定位 step ${top + r}`}
              aria-pressed={top + r === step}
              onClick={() => onSeek(episode.frames[top + r + 1].t_ns / 1e9)}
            >
              {top + r}
            </button>
            <svg
              viewBox={`0 0 ${cellCount * 10} 10`}
              preserveAspectRatio="none"
              role="img"
              aria-label={`第 ${top + r} 步接收的各项贡献`}
            >
              {row.map((v, i) =>
                v === undefined ? null : (
                  <rect
                    key={i}
                    x={10 * i + 0.25}
                    y=".3"
                    width="9.5"
                    height="9.4"
                    fill={v === null ? "#526777" : v < 0 ? "#a52b39" : "#007d83"}
                    fillOpacity={v === null ? 0.25 : 0.08 + (0.92 * Math.abs(v)) / (peak || 1)}
                    stroke={top + r === step && left + i === source ? "#183244" : "none"}
                    strokeWidth=".8"
                  >
                    <title>{`δ[${left + i}] → A[${top + r}]　${number(v, 6)}`}</title>
                  </rect>
                ),
              )}
            </svg>
          </div>
        ))}
      </div>
      <div className="credit-axis">
        <span>负 −{number(peak, 3)}</span>
        <span>0</span>
        <span>正 +{number(peak, 3)}</span>
      </div>
      <label>
        <span>来源步 {source}</span>
        <input
          type="range"
          min={step}
          max={end}
          value={source}
          disabled={step === end}
          aria-label="贡献来源 step"
          onChange={(e) => setLag(+e.target.value - step)}
        />
      </label>
      <p>
        δ[{source}] → A[{step}] <b>{number(selected, 6)}</b>
        <button onClick={() => onSeek(episode.frames[source + 1].t_ns / 1e9)}>定位来源</button>
      </p>
      <small>
        按 γ、λ 和跨步掩码展开原始 TD，灰色表示不可计算。图中仅展示选区附近的来源，未归一化。
      </small>
    </section>
  );
}
