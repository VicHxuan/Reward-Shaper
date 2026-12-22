import type { Episode, SceneEntity } from "./types";

export const entityColor = (entity: SceneEntity) =>
  entity.color ?? (entity.role === "obstacle" ? "#b35c18" : "#426eac");

export function velocityAt(
  episode: Episode,
  entity: SceneEntity,
  index: number,
) {
  const current = episode.frames[index];
  const keys = entity.velocity_signals ?? [];
  let vector = keys.map((key) => current.signals[key]);
  let source: "recorded" | "estimated" = "recorded";
  if (vector.length !== 3 || !vector.every(Number.isFinite)) {
    // Use the previous interval only. The start frame must never look ahead.
    const previous = episode.frames[index - 1];
    const dt = previous ? (current.t_ns - previous.t_ns) / 1e9 : 0;
    if (!previous || dt <= 0)
      return {
        vector: null,
        speed: null,
        direction: null,
        source: "unavailable" as const,
      };
    vector = current.entities[entity.id].position.map(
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

export function terminalVelocity(episode: Episode, entity: SceneEntity) {
  return velocityAt(episode, entity, episode.frames.length - 1);
}
