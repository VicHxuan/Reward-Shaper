import { useState } from "react";
import type { Episode } from "../types";
import { descriptor, type Normalization, type Sample } from "./math";
import { downloadCSV, Inspection, type Props } from "./Inspection";
import type { RolloutModel } from "./model";
import "./styles.css";

export { useRollout, type RolloutModel } from "./model";

type EntryProps = {
  label: string;
  value: Sample;
  min?: number;
  max: number;
  integer?: boolean;
  disabled?: boolean;
  onChange: (v: number) => void;
};

function Entry({ label, value, min = 0, max, integer, disabled, onChange }: EntryProps) {
  // Allow intermediate input like "0." or an unfinished multi-digit end step.
  const [draft, setDraft] = useState<string | null>(null);
  const valid = (s: string) => s !== "" && +s >= min && +s <= max && (!integer || Number.isInteger(+s));
  return (
    <input
      aria-label={label}
      type="number"
      min={min}
      max={max}
      step={integer ? 1 : "any"}
      disabled={disabled}
      value={draft ?? value ?? ""}
      placeholder={disabled ? "—" : "按头"}
      aria-invalid={draft != null && !valid(draft)}
      onChange={(e) => {
        const s = e.target.value;
        setDraft(s);
        if (valid(s)) onChange(+s);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

function Selection({ model, episode }: { model: RolloutModel; episode: Episode }) {
  const {
    options: { start, end },
    setOptions,
  } = model;
  const max = episode.frames.length - 2;
  const starts = Math.max(1, max);
  return (
    <>
      <div className="roll-row">
        <strong>选区 · {end - start + 1} 步</strong>
        <div className="roll-nav">
          <button onClick={model.reset}>重置</button>
          <button
            onClick={() => setOptions({ start: 0, end: max })}
            disabled={start === 0 && end === max}
          >
            全选
          </button>
        </div>
      </div>
      <div className="roll-interval">
        <label>
          起始 step
          <Entry
            label="起始 step"
            integer
            value={start}
            max={end}
            onChange={(start) => setOptions({ start })}
          />
        </label>
        <label>
          结束 step
          <Entry
            label="结束 step"
            integer
            value={end}
            min={start}
            max={max}
            onChange={(end) => setOptions({ end })}
          />
        </label>
      </div>
      <div className="roll-handles">
        <div>
          <span style={{ left: (start / starts) * 100 + "%", right: (1 - end / starts) * 100 + "%" }} />
        </div>
        <input
          type="range"
          min={0}
          max={max}
          value={start}
          aria-label="拖动起始 step"
          disabled={!max}
          onChange={(e) => setOptions({ start: Math.min(end, +e.target.value) })}
        />
        <input
          type="range"
          min={0}
          max={max}
          value={end}
          aria-label="拖动结束 step"
          disabled={!max}
          onChange={(e) => setOptions({ end: Math.max(start, +e.target.value) })}
        />
      </div>
    </>
  );
}

function Controls({ model, episode }: { model: RolloutModel; episode: Episode }) {
  const { result, options, setOptions, series } = model;
  if (!result) return null;
  const config = descriptor(episode);
  const ids = Object.keys(config.heads ?? {});
  const original = options.mode === "original";
  const unified = (name: "gamma" | "lambda") =>
    result.heads.every((h) => h[name] === result.heads[0][name]) ? result.heads[0][name] : null;
  const fused = !options.head && ids.length > 0;
  const hasValue = !!series.value;
  const hasReward = !!series.reward;
  return (
    <>
      <div className="roll-interval">
        <label>
          计算
          <select
            aria-label="Rollout 模式"
            value={options.mode}
            onChange={(e) => setOptions({ mode: e.target.value === "original" ? "original" : "window" })}
          >
            <option value="window">选区重算</option>
            <option value="original" disabled={!result.canUseOriginal}>
              原始范围
            </option>
          </select>
        </label>
        {ids.length > 0 && (
          <label>
            Critic
            <select
              aria-label="Critic"
              value={options.head}
              onChange={(e) => setOptions({ head: e.target.value })}
            >
              <option value="">加权融合</option>
              {ids.map((id) => (
                <option value={id} key={id}>
                  {id}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {ids.length > 0 && (
        <small className="roll-critics">
          {result.heads.map((h) => (
            <span key={h.id}>
              {h.id}
              {fused && " × " + h.weight}　γ {h.gamma ?? "—"}　λ {h.lambda ?? "—"}
            </span>
          ))}
        </small>
      )}
      <div className="roll-interval">
        <label>
          γ
          <Entry
            label="Gamma"
            max={1}
            value={unified("gamma")}
            disabled={original || !hasReward}
            onChange={(gamma) => setOptions({ gamma })}
          />
        </label>
        <label>
          λ
          <Entry
            label="Lambda"
            max={1}
            value={unified("lambda")}
            disabled={original || !hasReward || !hasValue || !result.hasBoundary}
            onChange={(lambda) => setOptions({ lambda })}
          />
        </label>
      </div>
      {original ? (
        <small>
          {result.usesRecorded ? "读取原始逐步优势" : "按录制参数在整条轨迹重算"}，选区仅裁剪展示。
        </small>
      ) : (
        <small>沿选区逆推，末步截断优势递推。未记录的 γ、λ 默认取 0.99、0.95。</small>
      )}
      {(hasValue || series.gae || series.nextValue) && (
        <div className="roll-row">
          <label>
            <input
              type="checkbox"
              checked={original || options.bootstrap}
              disabled={original || !hasReward || !result.hasBoundary}
              onChange={(e) => setOptions({ bootstrap: e.target.checked })}
            />
            末步允许 bootstrap
          </label>
          <select
            aria-label="优势归一化"
            value={
              fused ? result.normalization : result.normalization === "none" ? "none" : "after_fusion"
            }
            onChange={(e) => setOptions({ normalization: e.target.value as Normalization })}
          >
            <option value="none">不归一化</option>
            {fused && <option value="before_fusion">选区 · 融合前归一化</option>}
            <option value="after_fusion">{fused ? "选区 · 融合后归一化" : "选区归一化"}</option>
          </select>
        </div>
      )}
      {result.normalization !== "none" && (
        <small>归一化使用选区均值和总体标准差，训练批次的统计量可能不同。</small>
      )}
    </>
  );
}

function Status({ model, episode, compare }: Pick<Props, "model" | "episode" | "compare">) {
  const { series, result, comparison } = model;
  if (!result) return null;
  const messages: string[] = [];
  if (episode.analysis || compare?.analysis) {
    const source = [episode.analysis && "A", compare?.analysis && "B"].filter(Boolean).join("、");
    messages.push(source + " 使用候选奖励和原 critic 估计。记录的优势仅供对照。");
  }
  if (!series.reward) messages.push("选区缺少所需奖励，无法计算折扣回报。");
  if (!result.hasBoundary) messages.push("缺少终止、截断或成对掩码，无法重算 GAE。");
  else if (!series.value && !result.usesRecorded)
    messages.push("未记录当前 Value，无法重算 TD 和 GAE。");
  else if (series.reward && !series.gae) messages.push("GAE 依赖的奖励或后继 Value 不完整。");
  else if (series.gae && series.gae[result.bounds[0] + 1] == null)
    messages.push("选区内的 GAE 不完整。请检查奖励与后继 Value。");
  if (compare && !comparison) messages.push("B 缺少对应选区、Critic 或原始参数，暂时无法对比。");
  if (comparison && result.mode === "window") {
    const shared =
      result.heads.length === comparison.heads.length &&
      result.heads.every((a) => comparison.heads.some((b) => a.id === b.id));
    messages.push(
      shared
        ? "B 沿用 A 的折扣、权重与归一化设置，按各自记录的边界计算。"
        : "A、B 的 Critic 不同。仅同名头共享折扣和权重，请核对各头定义。",
    );
  }
  return messages.length ? (
    <div className="roll-status" role="status">
      {messages.map((text) => (
        <p key={text}>{text}</p>
      ))}
    </div>
  ) : null;
}

export function RolloutPanel({
  model,
  episode,
  compare,
  ...clock
}: Omit<Props, "episode"> & { episode: Episode | null }) {
  if (!episode || !model.result) return <p className="empty-small">当前轨迹没有可选择的 step。</p>;
  const hasData = Object.keys(model.labels).some((k) => !k.endsWith("Mask"));
  return (
    <div className="rollout" data-testid="rollout-panel">
      <section aria-label="Rollout 设置">
        <Selection model={model} episode={episode} />
        <Controls model={model} episode={episode} />
        <Status model={model} episode={episode} compare={compare} />
        <div className="roll-row">
          <small>从 step 0 开始，包含两端。缺失值显示为 —</small>
          <button
            onClick={() => downloadCSV(episode, model.result!, compare, model.comparison)}
            disabled={!hasData}
          >
            导出 CSV
          </button>
        </div>
      </section>
      {hasData && <Inspection model={model} episode={episode} compare={compare} {...clock} />}
    </div>
  );
}
