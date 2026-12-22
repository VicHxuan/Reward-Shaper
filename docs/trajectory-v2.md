# TrajectoryBag v2

`TrajectoryRecorder` writes `reward-shaper/2`. `RunRecorder` remains a compatible v1 writer. `read_episode`, catalog, viewer, deletion and reindex accept both versions; old MCAPs are never rewritten by loading or evaluating them.

## Public interface

```python
from reward_shaper import TrajectoryRecorder

with TrajectoryRecorder(
    "recordings/example",
    states={"position": {"shape": [3], "unit": "m", "frame": "world"}},
    context={"goal": [5, 0, 0]},
    metadata={"source": "my-project"},
) as run:
    ep = run.start_episode("episode0", env_id=0, states={"position": [0, 0, 0]})
    ep.append(t_ns=100_000_000, states={"position": [0.1, 0, 0]},
              actions={"throttle": 0.2})
    ep.finish(reason="capture_stop")
```

The example has no scene and no recorded rewards. The viewer displays scalar/array state channels. Definitions use `shape: []` (default) for scalars and positive dimensions for fixed-shape arrays. Values are finite JSON numbers, not tensors, pickle objects or executable code. An absent field remains absent. Arrays flatten to labeled channels only in the viewer projection; the canonical bag retains arrays.

Optional `scene`, `signals`, `rewards` retain the v1 contracts. A scene uses RH_Z_UP metres and body-to-world WXYZ unit quaternions. Every declared scene entity has a pose on every frame. Entity labels, colors, shapes and `velocity_signals` bindings are explicit; no reserved robot/target names exist in v2. The legacy display adapter translates historical naming conventions. New writers declare explicit bindings. See [input conventions](dataset.md) and [scene assets](scene.md).

## Transition and end semantics

MCAP retains `/episode/start`, `/episode/step`, `/episode/end` JSON messages. Start embeds `state_definitions`, `states`, scene, context (`config` on disk), metadata and reward definitions. Steps add endpoint `states` and optional `task_outcome` to the existing transition contract.

- `s[k] --a[k]--> s[k+1]`; reward k is shown at the endpoint. Start has no reward.
- `t_ns` is simulation time relative to the captured initial state. `t_start_ns` is the previous endpoint. Time increases strictly; no transition follows environment termination/truncation.
- `terminated` and `truncated` preserve the environment flags; both may be true in v2.
- `task_outcome` is an optional project-supplied label. `events` carries task/event labels with their recorded frame time.
- `finish(reason=..., complete=True)` closes a deliberately completed capture, even if the environment is still running. `reason` is the capture-stop reason, not inferred task success.
- Context-manager shutdown closes unfinished captures with `complete=False`. Recorded complete/incomplete does not by itself classify success.

Record reset endpoints before autoreset and use distinct IDs per slot incarnation. A recorder is synchronous, single-writer, append-only. It does not reproduce simulator dynamics or restore checkpoints.

## Recorded reward aggregation

Default `reward_aggregation={"kind":"sum"}` requires complete, already-weighted contributions on every step and validates their sum against actual `total_reward`. Empty reward definitions require null reward values.

For a project with nonlinear final aggregation, v2 accepts `reward_aggregation={"kind":"project","version":"clip-v1", ...}`. The adapter records finite actual contributions and actual total; the reader preserves both without pretending they sum. Include the aggregation's parameters in context. Offline custom aggregation separately requires a versioned Evaluator and profile `aggregation: evaluator`.

## Optional training fields

The v2 channel layout is unchanged. An episode can declare training semantics independently of the scene. Use the high-level [Dataset](dataset.md) for arrays. For direct streaming, send the following fields before the environment resets.

```python
from reward_shaper import TrajectoryRecorder

scene = {"entities": [{"id": "base", "orientation_available": False, "shape": "point"}]}
with TrajectoryRecorder("recordings/stream", scene=scene, rewards={"progress": {}}) as run:
    ep = run.start_episode(
        "first", env_id=0, entities={"base": {"position": [0, 0, 0]}},
        metadata={"rollout": {"gamma": 0.99, "gae_lambda": 0.95, "boundaries_known": True}},
    )
    ep.append(
        t_ns=20_000_000, entities={"base": {"position": [0.1, 0, 0]}},
        rewards={"progress": 1.0}, total_reward=1.0, terminated=True,
        rl={"value": 0.8, "next_value": 0.0, "advantage": 0.2,
            "bootstrap_mask": 0, "trace_mask": 0},
        task_outcome="success",
    )
    ep.finish(reason="episode_end")
```

`metadata.rollout` supports `gamma`, `gae_lambda`, `boundaries_known`, `normalization` and `heads`. Mark boundaries known only if the adapter records both flags reliably. A head specifies a list of `reward_terms`, a fusion `weight` and optional discounts. In `rl.heads`, use the same head names with their own `value`, `next_value` and optional raw `advantage`. The step-level `rl` also accepts `log_prob`, `entropy` and binary masks. Omit unobserved estimates. See [rollout calculations](rollout.md) for boundary and normalization semantics.

## Layout and portability

```text
run/
  manifest.json
  scene.json
  config.json
  episodes.jsonl
  episodes/<episode>.mcap
  profiles/<profile-id>.json
  results/<episode>/<computation-key>.json
```

Result sidecars use JSON, so they can be inspected without an extra binary format. Each has a checksum, input fingerprint, profile, implementation identity, exact timeline, per-term values, validity and diagnostics. Results are published atomically only after whole-episode validation.

Copy a closed run directory, including profiles/results and any relative GLB and point cloud assets, to another machine to view it without the source project. A standalone MCAP retains its trajectory contract; independently generated results travel alongside the run. An arbitrary ROS bag/MCAP still requires a format-specific importer.

Deletion moves an episode and its result directory into `.trash/<id>/`. `recovery.json` records `original_path`, `results_path` and the index entry. To recover, move both back to their respective paths and run `reward-shaper reindex <run>`. Profiles are run-scoped and retained when only one episode is removed. Whole-run deletion moves all artifacts together.
