import { useEffect, useRef } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";

type Props = {
  data: uPlot.AlignedData;
  lines: uPlot.Series[];
  bands?: uPlot.Band[];
  height?: number;
  zeroLine?: boolean;
  duration: number;
  time: number;
  range: [number, number] | null;
  onRange: (r: [number, number] | null) => void;
  onSeek: (t: number) => void;
};

// Shared plotting surface keeps all reward views on the same playback clock.
export function TimePlot(p: Props) {
  const host = useRef<HTMLDivElement>(null),
    chart = useRef<uPlot | null>(null),
    current = useRef(p);
  current.current = p;
  useEffect(() => {
    const element = host.current!;
    const plot = new uPlot(
      {
        width: Math.max(element.clientWidth, 200),
        height: p.height ?? 92,
        legend: { show: false },
        padding: [8, 10, 0, 8],
        scales: { x: { time: false } },
        axes: [
          {
            size: 22,
            font: "10px monospace",
            stroke: "#526777",
            grid: { show: false },
            ticks: { show: false },
          },
          {
            size: 52,
            font: "10px monospace",
            stroke: "#526777",
            grid: { stroke: "#d6e0e7", width: 1 },
            ticks: { show: false },
            values: (_u, values) =>
              values.map((v) =>
                Math.abs(v) < 0.001 && v !== 0
                  ? v.toExponential(0)
                  : String(+v.toPrecision(3)),
              ),
          },
        ],
        cursor: {
          drag: { x: true, y: false, setScale: false },
          points: { show: false },
          sync: { key: "reward-shaper" },
        },
        series: p.lines,
        bands: p.bands,
        hooks: {
          drawAxes: [
            (u) => {
              if (!current.current.zeroLine) return;
              const y = u.valToPos(0, "y", true);
              if (y < u.bbox.top || y > u.bbox.top + u.bbox.height) return;
              const ctx = u.ctx;
              ctx.save();
              ctx.strokeStyle = "#8da3af";
              ctx.lineWidth = uPlot.pxRatio;
              ctx.beginPath();
              ctx.moveTo(u.bbox.left, y);
              ctx.lineTo(u.bbox.left + u.bbox.width, y);
              ctx.stroke();
              ctx.restore();
            },
          ],
          draw: [
            (u) => {
              const t = current.current.time;
              if (t < (u.scales.x.min ?? 0) || t > (u.scales.x.max ?? Infinity))
                return;
              const x = u.valToPos(t, "x", true),
                ctx = u.ctx;
              ctx.save();
              ctx.strokeStyle = "#007d83";
              ctx.lineWidth = uPlot.pxRatio;
              ctx.setLineDash([3 * uPlot.pxRatio, 3 * uPlot.pxRatio]);
              ctx.beginPath();
              ctx.moveTo(x, u.bbox.top);
              ctx.lineTo(x, u.bbox.top + u.bbox.height);
              ctx.stroke();
              ctx.restore();
            },
          ],
          setSelect: [
            (u) => {
              if (u.select.width > 4) {
                const min = u.posToVal(u.select.left, "x"),
                  max = u.posToVal(u.select.left + u.select.width, "x");
                current.current.onRange([min, max]);
              }
            },
          ],
        },
      },
      p.data,
      element,
    );
    chart.current = plot;
    let downX = 0;
    const down = (e: MouseEvent) => {
      downX = e.clientX;
    };
    const click = (e: MouseEvent) => {
      if (Math.abs(e.clientX - downX) < 4)
        current.current.onSeek(
          Math.max(
            0,
            plot.posToVal(
              e.clientX - plot.over.getBoundingClientRect().left,
              "x",
            ),
          ),
        );
    };
    const double = () => current.current.onRange(null);
    plot.over.addEventListener("mousedown", down);
    plot.over.addEventListener("click", click);
    plot.over.addEventListener("dblclick", double);
    const resize = new ResizeObserver(() =>
      plot.setSize({
        width: Math.max(element.clientWidth, 200),
        height: p.height ?? 92,
      }),
    );
    resize.observe(element);
    return () => {
      resize.disconnect();
      plot.over.removeEventListener("mousedown", down);
      plot.over.removeEventListener("click", click);
      plot.over.removeEventListener("dblclick", double);
      plot.destroy();
      chart.current = null;
    };
  }, [p.data, p.lines, p.bands, p.height]);
  useEffect(() => {
    if (chart.current) {
      chart.current.setCursor(
        { left: chart.current.valToPos(p.time, "x"), top: 0 },
        false,
      );
      chart.current.redraw(false);
    }
  }, [p.time, p.range, p.data, p.lines, p.bands, p.height]);
  useEffect(() => {
    if (chart.current) {
      const max = Math.max(p.duration, 0.02);
      chart.current.setScale("x", {
        min: p.range?.[0] ?? 0,
        max: p.range?.[1] ?? max,
      });
    }
  }, [p.range, p.duration, p.data, p.lines, p.bands, p.height]);
  return <div ref={host} />;
}
