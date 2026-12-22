import { useMemo, useState } from "react";
import { indexAt, type Episode } from "../types";
import {
  analyze,
  defaultOptions,
  descriptor,
  labels,
  type Columns,
  type Options,
} from "./math";

const empty: Columns = {};

// A/B charts share the wall of elapsed simulation seconds, not array indexes.
// Include all B samples when A is showing the entire recording.
function alignedOptions(
  a: Episode,
  b: Episode,
  options: Options,
): Options | null {
  const head = options.head;
  if (head && !Object.hasOwn(descriptor(b).heads ?? {}, head)) return null;
  const length = b.frames.length - 1;
  if (length < 1) return null;
  const start = indexAt(b.frames, a.frames[options.start].t_ns / 1e9);
  const end =
    options.start === 0 && options.end === a.frames.length - 2
      ? length - 1
      : indexAt(b.frames, a.frames[options.end + 1].t_ns / 1e9) - 1;
  if (start > end) return null;
  const reference = descriptor(a);
  const referenceHeads = [
    ...new Set(["", ...Object.keys(descriptor(b).heads ?? {})]),
  ];
  const baseline =
    options.mode === "window"
      ? {
          reference: Object.fromEntries(
            referenceHeads.map((id) => [
              id,
              {
                weight: reference.heads?.[id]
                  ? (reference.heads[id].weight ?? 1)
                  : undefined,
                gamma: reference.heads?.[id]?.gamma ?? reference.gamma ?? 0.99,
                gae_lambda:
                  reference.heads?.[id]?.gae_lambda ??
                  reference.gae_lambda ??
                  0.95,
              },
            ]),
          ),
          normalization:
            options.normalization ?? reference.normalization ?? "none",
        }
      : {};
  return { ...options, ...baseline, start, end };
}

function selectedColumns(columns: Columns | undefined) {
  if (!columns) return empty;
  return Object.fromEntries(
    Object.entries(columns).filter(([, values]) =>
      values.some((x) => x != null),
    ),
  );
}

// Restore only compatible settings for the requested bag. A new selection
// starts with its own rollout length, head list and captured discounts.
function fromQuery(
  episode: Episode | null,
  path?: string,
  query?: URLSearchParams,
): Options {
  const result = defaultOptions(episode);
  if (!episode || !query || query.get("bag") !== path) return result;
  const start = Number(query.get("from") ?? 0);
  const end = Number(query.get("to") ?? result.end);
  if (
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start >= 0 &&
    start <= end &&
    end <= result.end
  ) {
    result.start = start;
    result.end = end;
  }
  for (const key of ["gamma", "lambda"] as const) {
    const raw = query.get(key);
    if (raw && +raw >= 0 && +raw <= 1) result[key] = +raw;
  }
  const head = query.get("critic");
  if (head && Object.hasOwn(descriptor(episode).heads ?? {}, head))
    result.head = head;
  const normalization = query.get("norm");
  if (
    normalization === "none" ||
    normalization === "before_fusion" ||
    normalization === "after_fusion"
  )
    result.normalization = normalization;
  if (query.get("context") === "original") result.mode = "original";
  if (query.get("bootstrap") === "0") result.bootstrap = false;
  return result;
}

export function useRollout(
  episode: Episode | null,
  compare: Episode | null,
  path?: string,
  query?: URLSearchParams,
) {
  const key =
    path ??
    (episode
      ? [
          episode.header.label,
          episode.header.episode_id,
          episode.summary.steps,
        ].join("/")
      : "");
  const defaults = useMemo(() => defaultOptions(episode), [episode]);
  const initial = useMemo(
    () => fromQuery(episode, path, query),
    [episode, path, query],
  );
  const [state, setState] = useState({ key: "", options: defaults });
  const options =
    state.key === key &&
    state.options.end <= defaults.end &&
    (!state.options.head ||
      Object.hasOwn(descriptor(episode).heads ?? {}, state.options.head))
      ? state.options
      : initial;
  const result = useMemo(() => {
    if (!episode || episode.frames.length < 2) return null;
    const original = analyze(episode, options);
    const isUnavailable =
      options.mode === "original" && !original.canUseOriginal;
    return isUnavailable
      ? analyze(episode, { ...options, mode: "window" })
      : original;
  }, [episode, options]);
  const mode = result?.mode ?? options.mode;
  const selected = useMemo(
    () => (mode === options.mode ? options : { ...options, mode }),
    [mode, options],
  );
  const comparison = useMemo(() => {
    if (!episode || !compare || !result) return null;
    const second = alignedOptions(episode, compare, selected);
    if (!second) return null;
    const values = analyze(compare, second);
    if (second.mode === "original" && !values.canUseOriginal) return null;
    return values;
  }, [episode, compare, result, selected]);
  const series = useMemo(() => selectedColumns(result?.columns), [result]);
  const compareSeries = useMemo(
    () => selectedColumns(comparison?.columns),
    [comparison],
  );
  const fields = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(labels).filter(
          ([key]) => series[key] || compareSeries[key],
        ),
      ),
    [series, compareSeries],
  );
  return {
    options: selected,
    setOptions: (change: Partial<Options>) =>
      setState({ key, options: { ...selected, ...change } }),
    reset: () => setState({ key, options: defaults }),
    result,
    comparison,
    series,
    compareSeries,
    labels: fields,
  };
}

export type RolloutModel = ReturnType<typeof useRollout>;
