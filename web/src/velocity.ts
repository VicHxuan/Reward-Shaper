import type { Episode, SceneEntity } from "./types";

export const entityColor = (entity: SceneEntity) => entity.color ?? "#426eac";

export function terminalVelocity(episode: Episode, entity: SceneEntity) {
  const last = episode.frames.at(-1)!;
  const keys = entity.velocity_signals ?? [];
  const measured = keys.map((key) => last.signals[key]);
  let source: "recorded" | "estimated" | "unavailable" = "recorded";
  let vector = measured;
  if (measured.length !== 3 || !measured.every(Number.isFinite)) {
    const previous = episode.frames.at(-2);
    const dt = previous ? (last.t_ns - previous.t_ns) / 1e9 : 0;
    if (!previous || dt <= 0)
      return {
        vector: null,
        speed: null,
        direction: null,
        source: "unavailable" as const,
      };
    vector = last.entities[entity.id].position.map(
      (v, i) => (v - previous.entities[entity.id].position[i]) / dt,
    );
    source = "estimated";
  }
  const speed = Math.hypot(...vector);
  return {
    vector,
    speed,
    direction: speed > 1e-6 ? vector.map((v) => v / speed) : null,
    source,
  };
}
