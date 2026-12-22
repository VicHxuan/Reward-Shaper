import { series, type Episode } from "./types";

type Values = (number | null)[];
export type RewardLayer = {
  key: string;
  values: Values;
  positiveBottom: Values;
  positiveTop: Values;
  negativeBottom: Values;
  negativeTop: Values;
};

// Split each component at zero before stacking. Total reward is never a layer.
export function rewardStack(
  episode: Episode,
  keys: string[],
  cumulative: boolean,
) {
  const layers: RewardLayer[] = keys.map((key) => ({
    key,
    values: series(episode, key, cumulative),
    positiveBottom: [],
    positiveTop: [],
    negativeBottom: [],
    negativeTop: [],
  }));
  const net: Values = [];
  for (let i = 0; i < episode.frames.length; i++) {
    const missing =
      !layers.length || layers.some((layer) => layer.values[i] == null);
    let positive = 0,
      negative = 0;
    for (const layer of layers) {
      const value = layer.values[i];
      layer.positiveBottom.push(missing ? null : positive);
      layer.negativeTop.push(missing ? null : negative);
      if (!missing) {
        positive += Math.max(value!, 0);
        negative += Math.min(value!, 0);
      }
      layer.positiveTop.push(missing ? null : positive);
      layer.negativeBottom.push(missing ? null : negative);
    }
    net.push(missing ? null : positive + negative);
  }
  return { times: episode.frames.map((f) => f.t_ns / 1e9), layers, net };
}
