import type { Episode } from "./types";
import { number } from "./types";
import { entityColor, terminalVelocity } from "./velocity";

export function TerminalVectors({
  episode,
  onSeek,
}: {
  episode: Episode;
  onSeek: () => void;
}) {
  const last = episode.frames.at(-1)!;
  const outcome = last.task_outcome;
  const subjects = episode.header.scene.entities.filter(
    (entity) => entity.role !== "obstacle",
  );
  const spatial = subjects.length > 0;
  return (
    <section className="terminal-vectors" aria-label="末帧速度方向">
      <div className="terminal-heading">
        <h2>
          {spatial
            ? episode.summary.complete
              ? "终点速度"
              : "最后记录速度"
            : "回合结束信息"}
        </h2>
        <button onClick={onSeek}>
          {spatial ? "查看末帧与方向" : "查看末帧"}
        </button>
      </div>
      <p>
        {number(last.t_ns / 1e9, 3)} s · 录制结束：{episode.summary.reason} ·
        {spatial ? "世界坐标 XYZ" : "状态序列"}
      </p>
      {outcome != null && (
        <p>
          Reward 任务结果：
          {outcome}
        </p>
      )}
      {last.candidate_outcome && <p>候选配置结果：{last.candidate_outcome}</p>}
      <div className="velocity-rows">
        {subjects.map((entity) => {
          const v = terminalVelocity(episode, entity);
          return (
            <div
              className="velocity-row"
              key={entity.id}
              data-testid={`terminal-velocity-${entity.id}`}
            >
              <strong style={{ color: entityColor(entity) }}>
                {entity.label ?? entity.id}
              </strong>
              <b>
                {number(v.speed, 2)} <small>m/s</small>
              </b>
              <span>
                方向{" "}
                {v.direction
                  ? `[${v.direction.map((x) => number(x, 3)).join(", ")}]`
                  : v.speed === null
                    ? "不可用"
                    : "静止，无方向"}
              </span>
              <small>
                {v.source === "recorded"
                  ? "记录值"
                  : v.source === "estimated"
                    ? "末两帧差分估计"
                    : "缺少速度与相邻帧"}
              </small>
            </div>
          );
        })}
      </div>
      {spatial && (
        <small>
          末帧箭头沿世界坐标下的速度方向，长度按统一比例表示速率。静止时不画箭头。
        </small>
      )}
    </section>
  );
}
