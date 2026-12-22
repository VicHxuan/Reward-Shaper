import { useMemo, useState } from "react";
import { number, type Episode } from "./types";

type Changes = Record<string, number>;
type Profile = NonNullable<Episode["analysis"]>["profile"];

function isScale(episode: Episode) {
  return (
    (!episode.analysis || episode.analysis.profile.mode === "scale") &&
    episode.header.reward_aggregation?.kind !== "project" &&
    Object.keys(episode.header.rewards).length > 0 &&
    (!episode.analysis ||
      episode.analysis.profile.terms?.every(
        (term) =>
          (term.mode ?? "scale") === "scale" &&
          (term.source ?? term.id) === term.id,
      ))
  );
}

function settings(source: Episode) {
  const profile = source.analysis?.profile;
  if (!isScale(source)) {
    return Object.fromEntries(
      Object.entries(profile?.parameters ?? {}).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number",
      ),
    );
  }
  const terms =
    profile?.terms ??
    Object.keys(source.header.rewards).map((id) => ({ id, weight: 1 }));
  return Object.fromEntries(terms.map((term) => [term.id, term.weight ?? 1]));
}

function revision(source: Episode, values: Changes, id: string): Profile {
  if (!isScale(source)) {
    const profile = source.analysis!.profile;
    return {
      ...profile,
      id,
      label: id,
      parameters: { ...profile.parameters, ...values },
    };
  }
  return {
    schema: "reward-shaper/reward-profile/1",
    id,
    label: id,
    mode: "scale",
    provenance: { source: "recorded_contributions" },
    terms: Object.entries(source.header.rewards).map(([id, spec]) => ({
      id,
      label: spec.label,
      unit: spec.unit,
      color: spec.color,
      group: spec.group,
      weight: values[id],
    })),
  };
}

function scaled(source: Episode, values: Changes): Episode {
  const terms = Object.keys(values);
  const sums = Object.fromEntries(terms.map((k) => [k, 0 as number | null]));
  let total: number | null = 0;
  const frames = source.frames.map((f, index) => {
    if (index === 0) return f;
    const original = source.analysis ? f.original_rewards : f.rewards;
    let known = 0,
      count = 0;
    const rewards = Object.fromEntries(
      terms.map((k) => {
        const x = original?.[k];
        const v = x == null ? null : x * values[k];
        if (v != null && Number.isFinite(v)) {
          known += v;
          count++;
          if (sums[k] != null) sums[k] += v;
          return [k, v];
        }
        sums[k] = null;
        return [k, null];
      }),
    );
    const complete = count === terms.length && Number.isFinite(known);
    total = complete && total != null ? total + known : null;
    return {
      ...f,
      original_rewards: original,
      original_total_reward: source.analysis
        ? f.original_total_reward
        : f.total_reward,
      rewards,
      total_reward: complete ? known : null,
      coverage: count / terms.length,
      known_sum: known,
    };
  });
  const profile = revision(source, values, "preview");
  return {
    ...source,
    frames,
    analysis: {
      profile: { ...profile, label: "调权预览" },
      identity: {},
      capabilities: source.analysis?.capabilities ?? {},
    },
    summary: {
      ...source.summary,
      return: total,
      reward_sums: sums,
      original_return: source.analysis
        ? source.summary.original_return
        : source.summary.return,
      original_reward_sums: source.analysis
        ? source.summary.original_reward_sums
        : source.summary.reward_sums,
    },
  };
}

export function useEditor(source: Episode | null) {
  const [draft, change] = useState<{ source: Episode; values: Changes } | null>(
    null,
  );
  const initial = useMemo(() => (source ? settings(source) : {}), [source]);
  const dirty = draft != null && draft.source === source;
  const values = dirty ? draft.values : initial;
  const preview = !!(dirty && source && isScale(source));
  const episode = useMemo(
    () => (source && preview ? scaled(source, values) : source),
    [source, preview, values],
  );
  return {
    episode,
    values,
    initial,
    dirty,
    preview,
    update: (k: string, v: number) => {
      const next = { ...values, [k]: v };
      change(
        source && Object.keys(next).some((key) => next[key] !== initial[key])
          ? { source, values: next }
          : null,
      );
    },
    reset: () => change(null),
  };
}

function Coefficient({
  value,
  label,
  change,
}: {
  value: number;
  label: string;
  change: (v: number) => void;
}) {
  const [text, edit] = useState<string | null>(null);
  return (
    <input
      type="number"
      required
      step="any"
      aria-label={label}
      value={text ?? value}
      onBlur={() => edit(null)}
      onChange={(e) => {
        edit(e.target.value);
        const v = e.target.valueAsNumber;
        if (Number.isFinite(v)) change(v);
      }}
    />
  );
}

export function ProfileEditor({
  source,
  model,
  path,
  saved,
}: {
  source: Episode;
  model: ReturnType<typeof useEditor>;
  path: string;
  saved: (result: string, message: string) => void;
}) {
  const [id, setId] = useState("");
  const [loaded, setLoaded] = useState<Profile | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const linear = isScale(source);
  const keys = Object.keys(model.values);
  const valid = /^[a-zA-Z0-9_.-]{1,100}$/.test(id) && ![".", ".."].includes(id);
  const editable = !loaded && keys.length > 0;
  const profile = loaded
    ? { ...loaded, id, label: id === loaded.id ? loaded.label : id }
    : editable
      ? revision(source, model.values, id || "candidate")
      : null;
  async function openFile(file?: File) {
    setError("");
    setLoaded(null);
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (
        data.schema !== "reward-shaper/reward-profile/1" ||
        !Array.isArray(data.terms) ||
        !data.terms.length ||
        typeof data.id !== "string" ||
        typeof data.mode !== "string"
      )
        throw new Error();
      setLoaded(data);
      setId(data.id);
    } catch {
      setError("请选择有效的 RewardProfile JSON 文件。");
    }
  }
  function download() {
    if (!profile) return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(profile, null, 2)], {
        type: "application/json",
      }),
    );
    link.download = profile.id + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  async function save() {
    if (!profile) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        "/api/profiles?path=" + encodeURIComponent(path),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Reward-Shaper": "local-viewer",
          },
          body: JSON.stringify({ profile, scope: all ? "run" : "episode" }),
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail);
      saved(
        result.result ?? "",
        result.ready
          ? "已保存 " + id + "，已计算 " + result.count + " 个回合。"
          : "已保存 profiles/" +
              result.profile +
              "。请在项目环境用 evaluate 计算后刷新。",
      );
      setId("");
      setLoaded(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="profile-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && !busy) save();
      }}
    >
      <details>
        <summary>从 JSON 载入奖励清单</summary>
        <input
          type="file"
          aria-label="奖励清单文件"
          accept=".json,application/json"
          onChange={(e) => {
            openFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </details>
      {loaded && (
        <p>
          已读取 {loaded.id} · {loaded.mode} · {loaded.terms!.length}{" "}
          项，另存后切换到新结果。
          <button
            type="button"
            onClick={() => {
              setLoaded(null);
              setId("");
            }}
          >
            取消载入
          </button>
        </p>
      )}
      {!loaded && !keys.length && (
        <p>
          {source.header.reward_aggregation?.kind === "project"
            ? "此回合使用项目自定义汇总。请选择带可调参数的项目配置。"
            : "此配置缺少可调的分项或数值参数。请载入奖励清单，或在项目环境生成带参数的配置。"}
        </p>
      )}
      {editable && (
        <>
          <p>
            {linear
              ? "倍率作用于原始记录中已加权的分项。修改后立即预览 A，原轨迹和 Critic 保持不变。"
              : "参数修改需由项目计算器求值。未指定计算器时只保存配置，当前曲线保持不变。"}
          </p>
          <div className="edit-head">
            <span>{linear ? "奖励分项" : "项目参数"}</span>
            <span>{linear ? "倍率" : "参数值"}</span>
            <span>{linear ? "累计贡献" : "原值"}</span>
          </div>
          {keys.map((k) => (
            <label key={k}>
              <span>{(linear && source.header.rewards[k]?.label) || k}</span>
              <Coefficient
                value={model.values[k]}
                label={k + (linear ? " 倍率" : " 参数值")}
                change={(v) => model.update(k, v)}
              />
              <output>
                {number(
                  linear
                    ? model.episode?.summary.reward_sums?.[k]
                    : model.initial[k],
                )}
              </output>
            </label>
          ))}
          {linear && (
            <div className="edit-total">
              <strong>回合 Return</strong>
              <span>
                {number(source.summary.return)} →{" "}
                {number(model.episode?.summary.return)}
              </span>
            </div>
          )}
        </>
      )}
      {profile && (
        <div className="editor-controls">
          <label>
            新配置 ID
            <input
              value={id}
              onChange={(e) => setId(e.target.value)}
              required
              placeholder="例如 energy_v2"
              aria-invalid={!!id && !valid}
              maxLength={100}
            />
          </label>
          {!!id && !valid && (
            <small>请使用英文、数字、点、短横线或下划线。</small>
          )}
          <label>
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => setAll(e.target.checked)}
            />
            应用到本组所有回合
          </label>
          <div>
            <button type="submit" disabled={!valid || busy}>
              {busy ? "正在保存…" : "另存配置"}
            </button>
            <button type="button" onClick={download} disabled={!!id && !valid}>
              导出 JSON
            </button>
            {!loaded && (
              <button
                type="button"
                onClick={model.reset}
                disabled={!model.dirty}
              >
                撤销修改
              </button>
            )}
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
