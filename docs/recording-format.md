# Recording format v1

MCAP profile/schema: `reward-shaper/1`. Messages use JSON, JSON Schema descriptors,
indexed chunks and MCAP checksums. Chunks are uncompressed for straightforward
synchronous selected-slot recording. Unknown major schemas are rejected. No pickle
or executable objects are stored.

## Coordinates and identity

- World: right-handed, +Z up, metres. Orientations are body-to-world WXYZ unit
  quaternions. The adapter converts project coordinates and body axes.
- Entities have stable IDs, optional labels, positive XYZ `size` in metres,
  `box|sphere|drone|plane` fallback shapes and optional `#RRGGBB` colors.
- Poses contain `position[3]`, `orientation[4]`, optional positive `scale[3]`.
  Every frame contains every declared entity. Missing poses are not inferred.
- Optional `asset` is a run-relative self-contained GLB. Author local geometry
  at the physical origin, +X forward/+Z up; convert asset axes before export.
- Named finite scalar signals/rewards have optional label/unit/group/kind.
  Adapters flatten vector channels into named axes. Signals may be absent;
  declared rewards must be complete every step.
- `env_id` identifies a slot; `episode_id` identifies one incarnation. Episode
  IDs are unique within a run, using letters, digits, `_`, `-`, `.`.

## Time and messages

Each message has `schema`, `kind`, integer `t_ns` relative to episode start.
MCAP log/publish times use these nanoseconds. Wall-clock recording start is stored
in run metadata; processing time is never used as simulation time.

| Topic | Contents |
| --- | --- |
| `/episode/start` | t=0, identity, scene, reward/signal definitions, config, provenance, initial poses/signals |
| `/episode/step` | step_index, t_start_ns, endpoint t_ns, endpoint poses, actions, signals, rewards, actual total_reward, terminal flags, event labels |
| `/episode/end` | steps, duration, return, reward sums, complete flag, reason, file identity |

Transition k is `s[k] --action[k]--> s[k+1]`. Reward k is displayed at its endpoint,
`t[k+1]`. `t_start_ns` equals the preceding frame time; endpoint time strictly
increases. Initial state has no action/reward. Rewards are **actual weighted
contributions**, already including project dt factors. The SDK checks their sum
against the environment total (rtol 1e-5, atol 1e-6). Raw/unweighted quantities
belong in separately named signals.

`terminated` and `truncated` are exclusive. Complete episodes require a final step
with one flag. Shutdown/manual reset/budget cutoff finalizes an incomplete episode.
No transition follows a terminal sample. Unavailable rewards use empty definitions
and null reward/total, never fabricated zero values.

## Replay and recording

Seeking selects the latest sample at or before the cursor. States, actions and
rewards do not interpolate. Comparison aligns episode starts. Shorter episodes
hold their last scene sample and are labeled ended; curves have no zero tail.
Exact values always use full arrays, even when plots reduce data by bucket extrema.

Recorder is synchronous and single-writer. Copy selected-slot state before reset,
without recomputing reward or consuming simulation RNG. Finalized MCAPs embed the
contract; `episodes.jsonl` can be rebuilt. Abrupt process death before finalization
does not produce an advertised valid episode. A recording is not a resumable
simulator-state checkpoint.

实体可选 `velocity_signals: ["vx", "vy", "vz"]`，绑定到同一帧中世界坐标系 XYZ 速度信号（m/s）。查看器优先使用绑定；旧数据兼容 `vehicle` 的 `velocity_x/y/z` 和其他实体的 `<id>_velocity_x/y/z`，缺失时使用相邻位置差分并标为估计。速度箭头和姿态箭头含义不同。
