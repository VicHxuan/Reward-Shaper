import { useEffect, useState } from "react";
import { number } from "./types";
import "./statistics.css";

type Props = {
  path: string;
  result: string;
  preview: boolean;
  comparePath: string;
  compareResult: string;
};

type Estimate = { count: number; mean: number | null };
type Group = {
  outcome: string;
  episodes: number;
  return: Estimate;
  terms: Record<string, Estimate>;
};
type Data = {
  episodes: number;
  missing: string[];
  incomplete: string[];
  groups: Group[];
  terms: Record<string, string>;
};

const getEstimate = (group: Group, term: string | null) =>
  term === null ? group.return : group.terms[term];

// Each mean may have a different denominator. Recombine only its known samples.
function pooled(groups: Group[], term: string | null): Estimate {
  let count = 0,
    sum = 0;
  for (const group of groups) {
    const value = getEstimate(group, term);
    if (value.mean == null || !value.count) continue;
    sum += value.mean * value.count;
    count += value.count;
  }
  return { count, mean: count ? sum / count : null };
}

function format(value: number | null) {
  if (value == null) return "—";
  if (value !== 0 && (Math.abs(value) >= 10000 || Math.abs(value) < 0.001))
    return value.toExponential(3);
  return number(value, 3);
}

function Mean({ value }: { value: Estimate }) {
  return (
    <td>
      <span title={value.mean?.toString()}>{format(value.mean)}</span>
      <small>n={value.count}</small>
    </td>
  );
}

function Results({ data }: { data: Data }) {
  const { groups, terms, episodes, missing } = data;
  const defaults = (label: string) =>
    groups.find((g) => g.outcome.trim().toLowerCase() === label);
  const failure = defaults("failure") ?? defaults("fail");
  const [first, setFirst] = useState(
    () => defaults("success") ?? groups.find((g) => g !== failure) ?? groups[0],
  );
  const [second, setSecond] = useState(
    () => failure ?? groups.find((g) => g !== first),
  );
  const [all, setAll] = useState(false);
  const paired = !all && groups.length > 1 && second;
  const incomplete = data.incomplete ?? [];
  const included = episodes - missing.length - incomplete.length;
  const items = [null, ...Object.keys(terms)].map((term) => {
    const x = all || !first ? pooled(groups, term) : getEstimate(first, term);
    const y = paired ? getEstimate(paired, term) : null;
    const delta = x.mean != null && y?.mean != null ? x.mean - y.mean : null;
    return { term, x, y, delta };
  });
  const peak = items.reduce(
    (max, row) => Math.max(max, Math.abs(row.delta ?? 0)),
    0,
  );

  function choose(which: 1 | 2, label: string) {
    const group = groups.find((g) => g.outcome === label)!;
    if (which === 1) {
      if (group === second) setSecond(first);
      setFirst(group);
    } else {
      if (group === first && second) setFirst(second);
      setSecond(group);
    }
  }
  return (
    <>
      <div className="stat-line">
        <strong>
          纳入 {included} / {episodes} 回合
        </strong>
        {groups.length > 1 && (
          <label>
            <input
              type="checkbox"
              checked={all}
              onChange={(e) => setAll(e.target.checked)}
            />
            合并全部类别
          </label>
        )}
      </div>
      {incomplete.length > 0 && (
        <details>
          <summary>已排除 {incomplete.length} 个未完成回合</summary>
          <ul>
            {incomplete.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </details>
      )}
      {missing.length > 0 && (
        <details>
          <summary>已排除 {missing.length} 个未计算回合</summary>
          <ul>
            {missing.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </details>
      )}
      {!first ? (
        <p role="status">没有与本配置匹配的计算结果。</p>
      ) : (
        <>
          {paired ? (
            <>
              {([1, 2] as const).map((n) => (
                <label className="stat-group" key={n}>
                  第 {n} 组
                  <select
                    aria-label={"第 " + n + " 组任务结果"}
                    value={(n === 1 ? first : paired).outcome}
                    onChange={(e) => choose(n, e.target.value)}
                  >
                    {groups.map((g) => (
                      <option key={g.outcome} value={g.outcome}>
                        {g.outcome} · {g.episodes} 回合
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              <small>按原始任务结果分组。Δ 为第 1 组均值减第 2 组均值。</small>
            </>
          ) : (
            <p>{all ? "全部已纳入回合" : "原始任务结果 · " + first.outcome}</p>
          )}
          <table className="stat-table" aria-label="回合奖励统计">
            <thead>
              <tr>
                <th scope="col">回合累计</th>
                {paired ? (
                  <>
                    <th scope="col">第 1 组</th>
                    <th scope="col">第 2 组</th>
                    <th scope="col">Δ</th>
                  </>
                ) : (
                  <th scope="col">均值</th>
                )}
              </tr>
            </thead>
            <tbody>
              {items.map(({ term, x, y, delta }) => (
                <tr key={term == null ? "total" : "term:" + term}>
                  <th scope="row">
                    {term == null ? "总回报" : terms[term] || term}
                    {term && terms[term] && terms[term] !== term && (
                      <small>{term}</small>
                    )}
                  </th>
                  <Mean value={x} />
                  {y && (
                    <>
                      <Mean value={y} />
                      <td title={delta?.toString()}>
                        {delta != null && delta > 0 ? "+" : ""}
                        {format(delta)}
                        {delta != null && (
                          <div className="stat-bar" aria-hidden="true">
                            <span
                              style={{
                                width:
                                  (100 * Math.abs(delta)) / (peak || 1) + "%",
                                background:
                                  delta < 0 ? "var(--target)" : "var(--accent)",
                              }}
                            />
                          </div>
                        )}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <small>
            先逐回合累加，再对有值的回合取均值。n
            为该项有效回合数，缺失值不计入。统计覆盖完整回合，与 Rollout
            选区无关。
          </small>
        </>
      )}
    </>
  );
}

// Remount on a new run/configuration. An older request cannot replace new results.
function Summary({ query }: { query: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    fetch("/api/statistics?" + query, { signal })
      .then(async (r) => {
        const payload = await r.json();
        if (!r.ok) throw new Error(payload.detail || r.statusText);
        if (!signal.aborted) setData(payload);
      })
      .catch((e) => {
        if (!signal.aborted) setError(String(e.message ?? e));
      });
    return () => controller.abort();
  }, [query, retry]);
  if (error)
    return (
      <div role="alert">
        <p>无法读取统计。{error}</p>
        <button
          onClick={() => {
            setError("");
            setRetry(retry + 1);
          }}
        >
          重试
        </button>
      </div>
    );
  if (!data) return <p role="status">正在读取各回合的奖励数据…</p>;
  return <Results data={data} />;
}

export function Statistics({
  path,
  result,
  preview,
  comparePath,
  compareResult,
}: Props) {
  const [side, setSide] = useState("A");
  const b = side === "B" && !!comparePath;
  const source = b ? comparePath : path;
  const profile = b ? compareResult : result;
  const query = new URLSearchParams({
    path: source,
    result: profile,
  }).toString();
  if (!source)
    return <p className="empty-small">选择一条轨迹查看所属录制的回合统计。</p>;
  return (
    <section
      className="run-statistics"
      aria-label="任务结果统计"
      data-testid="statistics"
    >
      <div className="stat-line">
        <strong>回合奖励均值</strong>
        {comparePath && (
          <select
            aria-label="统计配置"
            value={side}
            onChange={(e) => setSide(e.target.value)}
          >
            <option value="A">A 配置</option>
            <option value="B">B 配置</option>
          </select>
        )}
      </div>
      <small>
        {source.split("/episodes/")[0]} ·{" "}
        {profile ? profile.split("~").pop() : "原始记录"}
      </small>
      {preview && <p className="stat-note">未保存的草稿不参与统计。</p>}
      <Summary key={query} query={query} />
    </section>
  );
}
