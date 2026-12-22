"""Append-only per-episode MCAP recording. No simulator, tensor or UI imports."""
from __future__ import annotations

from datetime import datetime, timezone
import json
import math
from pathlib import Path
import os
import tempfile
from typing import Any

from mcap.writer import Writer, CompressionType

from .state import validate_state
from .transition import validate_rollout, validate_rl
from .schema import (SCHEMA, identifier, json_copy, scalar, validate_definitions,
                     validate_entities, validate_scene, validate_values)


def write_json(path: Path, data: Any) -> None:
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, prefix='.' + path.name + '.', suffix='.tmp', delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


class RunRecorder:
    """Create a new run; start episodes; close to finalize unfinished episodes.

    This is a synchronous single-writer interface. Record selected environments
    in a dedicated rollout. Callers supply already-computed reward contributions.
    Existing directories are never overwritten. Each episode embeds its contract.
    """

    def __init__(self, directory: str | Path, *, scene: dict, rewards: dict,
                 signals: dict | None = None, metadata: dict | None = None,
                 config: dict | None = None, label: str | None = None,
                 schema: str = SCHEMA, state_definitions: dict | None = None, reward_aggregation: dict | None = None):
        self.directory = Path(directory).resolve()
        if schema not in (SCHEMA, "reward-shaper/2"):
            raise ValueError("Unsupported recording schema")
        self.reward_aggregation = json_copy(reward_aggregation or {'kind': 'sum'})
        aggregation = self.reward_aggregation
        if aggregation.get('kind') not in ('sum', 'project') or (aggregation['kind'] == 'project' and (schema == SCHEMA or not aggregation.get('version'))):
            raise ValueError('Project reward aggregation requires v2 and a version')
        self.schema = schema
        self.state_definitions = json_copy(state_definitions or {})
        self.scene = validate_scene(scene, optional=schema != SCHEMA)
        self.rewards = validate_definitions(rewards)
        self.signals = validate_definitions(signals or {})
        self.metadata = json_copy(metadata or {})
        self.config = json_copy(config or {})
        self.label = label or self.directory.name
        self.directory.mkdir(parents=True, exist_ok=False)
        (self.directory / "episodes").mkdir()
        self.active: dict[str, EpisodeRecorder] = {}
        self.closed = False
        self.manifest = {
            "schema": self.schema, "label": self.label, "metadata": self.metadata,
            "created_at": datetime.now(timezone.utc).isoformat(), "status": "recording",
            "rewards": self.rewards, "signals": self.signals,
        }
        write_json(self.directory / "manifest.json", self.manifest)
        write_json(self.directory / "scene.json", self.scene)
        write_json(self.directory / "config.json", self.config)

    def start_episode(self, episode_id: str, *, env_id: int, entities: dict | None = None,
                      signals: dict | None = None, metadata: dict | None = None,
                      states: dict | None = None) -> EpisodeRecorder:
        if self.closed:
            raise ValueError("Run is closed")
        identifier(episode_id)
        if type(env_id) is not int or env_id < 0:
            raise ValueError("env_id must be a non-negative integer")
        initial = validate_entities(entities or {}, self.scene)
        values = validate_values(signals or {}, self.signals)
        details = json_copy(metadata or {})
        states = validate_state(states or {}, self.state_definitions)
        if self.schema != SCHEMA:
            validate_rollout(details.get('rollout'), self.rewards)
        episode = EpisodeRecorder(self, episode_id, env_id, initial, values, details, states)
        self.active[episode_id] = episode
        return episode

    def close(self, reason: str = "recording_stopped") -> None:
        if self.closed:
            return
        for episode in list(self.active.values()):
            episode.finish(reason=reason, complete=False)
        self.closed = True
        self.manifest["status"] = "closed"
        write_json(self.directory / "manifest.json", self.manifest)

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close("recording_error" if exc_type else "recording_stopped")


class EpisodeRecorder:
    def __init__(self, run: RunRecorder, episode_id: str, env_id: int,
                 entities: dict, signals: dict, metadata: dict, states: dict):
        self.run, self.episode_id, self.env_id = run, episode_id, env_id
        self.rollout = metadata.get('rollout')
        self.path = run.directory / "episodes" / f"{episode_id}.mcap"
        self._file = self.path.open("xb")
        self._writer = Writer(self._file, compression=CompressionType.NONE, chunk_size=256 * 1024)
        self._writer.start(profile=run.schema, library="reward-shaper/0.5.0")
        self._channels = {}
        for kind in ("start", "step", "end"):
            schema_id = self._writer.register_schema(
                name=f"{run.schema}/{kind}", encoding="jsonschema",
                data=json.dumps({"type": "object", "required": ["schema", "kind", "t_ns"],
                                 "properties": {"schema": {"const": run.schema}, "kind": {"const": kind},
                                                "t_ns": {"type": "integer", "minimum": 0}}}).encode(),
            )
            self._channels[kind] = self._writer.register_channel(
                topic=f"/episode/{kind}", message_encoding="json", schema_id=schema_id)
        self.t_ns = 0
        self.steps = 0
        self.return_sum = 0.0
        self.sums = dict.fromkeys(run.rewards, 0.0)
        self.has_rewards = False
        self.ended = False
        self.last_terminated = self.last_truncated = False
        self._write("start", {
            "episode_id": episode_id, "env_id": env_id, "scene": run.scene,
            "rewards": run.rewards, "signal_definitions": run.signals,
            "run_metadata": run.metadata, "metadata": metadata, "config": run.config,
            "label": run.label, "entities": entities, "signals": signals,
            "states": states, "state_definitions": run.state_definitions,
            "reward_aggregation": run.reward_aggregation,
        })

    def _write(self, kind: str, payload: dict) -> None:
        data = json.dumps({"schema": self.run.schema, "kind": kind, "t_ns": self.t_ns, **payload},
                          allow_nan=False, separators=(",", ":")).encode()
        self._writer.add_message(self._channels[kind], log_time=self.t_ns, publish_time=self.t_ns,
                                 sequence=self.steps, data=data)

    def append(self, *, t_ns: int, entities: dict | None = None, rewards: dict | None = None,
               total_reward: float | None = None, actions: dict | None = None,
               signals: dict | None = None, terminated: bool = False,
               truncated: bool = False, events: list[str] | None = None,
               states: dict | None = None, task_outcome: str | None = None,
               rl: dict | None = None) -> None:
        if self.ended or self.last_terminated or self.last_truncated:
            raise ValueError("Cannot append after episode termination")
        if type(t_ns) is not int or t_ns <= self.t_ns:
            raise ValueError("Episode timestamps must be strictly increasing integer nanoseconds")
        if type(terminated) is not bool or type(truncated) is not bool or (self.run.schema == SCHEMA and terminated and truncated):
            raise ValueError("terminated/truncated must be exclusive booleans")
        poses = validate_entities(entities or {}, self.run.scene)
        state_values = validate_state(states or {}, self.run.state_definitions)
        if task_outcome is not None and not isinstance(task_outcome, str):
            raise ValueError("task_outcome must be a label or null")
        values = validate_values(signals or {}, self.run.signals)
        action_values = {identifier(k): scalar(v) for k, v in (actions or {}).items()}
        event_values = list(events or [])
        if not all(isinstance(x, str) and x for x in event_values):
            raise ValueError("Events must be nonempty strings")
        if self.run.rewards:
            if rewards is None or total_reward is None:
                raise ValueError("Declared rewards require components and actual total on every step")
            rewards = validate_values(rewards, self.run.rewards, complete=True)
            total_reward = scalar(total_reward)
            if self.run.reward_aggregation["kind"] == "sum" and not math.isclose(sum(rewards.values()), total_reward, rel_tol=1e-5, abs_tol=1e-6):
                raise ValueError("Reward contributions do not sum to actual total_reward")
        elif rewards is not None or total_reward is not None:
            raise ValueError("Reward-unavailable runs must use None, not fabricated zeros")
        if rl is not None:
            if self.run.schema == SCHEMA:
                raise ValueError('Use TrajectoryRecorder for rollout estimates')
            validate_rl(rl, self.rollout)
        previous = self.t_ns
        self.t_ns = t_ns
        self._write("step", {"step_index": self.steps, "t_start_ns": previous,
                              "entities": poses, "signals": values, "actions": action_values,
                              "rewards": rewards, "total_reward": total_reward,
                              "terminated": terminated, "truncated": truncated, "events": event_values,
                              "states": state_values, "task_outcome": task_outcome,
                              **({"rl": rl} if rl else {})})
        self.steps += 1
        self.last_terminated, self.last_truncated = terminated, truncated
        if rewards is not None:
            self.has_rewards = True
            self.return_sum += total_reward
            for name, value in rewards.items():
                self.sums[name] += value

    def finish(self, *, reason: str, complete: bool = True) -> dict:
        if self.ended:
            raise ValueError("Episode already closed")
        if self.run.schema == SCHEMA and complete and not (self.last_terminated or self.last_truncated):
            raise ValueError("Complete episodes need a terminal/truncated last step")
        row = {"episode_id": self.episode_id, "env_id": self.env_id,
               "file": f"episodes/{self.path.name}", "steps": self.steps,
               "duration_s": self.t_ns / 1e9, "return": self.return_sum if self.has_rewards else None,
               "reward_sums": self.sums if self.has_rewards else None,
               "complete": complete, "reason": str(reason)}
        self._write("end", row)
        self._writer.finish()
        self._file.close()
        self.ended = True
        self.run.active.pop(self.episode_id, None)
        with (self.run.directory / "episodes.jsonl").open("a") as stream:
            stream.write(json.dumps(row, allow_nan=False) + "\n")
        return row
