"""Read exact samples; never recalculate rewards or interpolate episode boundaries."""
from __future__ import annotations

import json
import math
from pathlib import Path
from mcap.reader import make_reader

from .trajectory import SUPPORTED
from .state import validate_state
from .transition import validate_rollout, validate_rl
from .schema import SCHEMA, scalar, validate_scene, validate_entities, validate_definitions, validate_values


def read_episode(path: str | Path) -> dict:
    start = end = None
    frames = []
    with Path(path).open("rb") as stream:
        for schema, channel, message in make_reader(stream, validate_crcs=True).iter_messages(log_time_order=False):
            if channel.topic not in ("/episode/start", "/episode/step", "/episode/end"):
                continue
            row = json.loads(message.data)
            if row.get("schema") not in SUPPORTED or (start is not None and row["schema"] != start["schema"]):
                raise ValueError("Unsupported recording schema")
            kind = row["kind"]
            if end is not None:
                raise ValueError("Messages after episode end")
            if kind == "start":
                if start is not None or row["t_ns"] != 0:
                    raise ValueError("Invalid episode start")
                start = row
                start["scene"] = validate_scene(start["scene"], optional=start["schema"] != SCHEMA)
                aggregation = start.get("reward_aggregation", {"kind": "sum"})
                if aggregation.get("kind") not in ("sum", "project") or (aggregation["kind"] == "project" and (start["schema"] == SCHEMA or not aggregation.get("version"))):
                    raise ValueError("Invalid reward aggregation")
                validate_definitions(start["rewards"])
                if start['schema'] != SCHEMA:
                    validate_rollout(start['metadata'].get('rollout'), start['rewards'])
                validate_definitions(start["signal_definitions"])
                row["entities"] = validate_entities(row["entities"], start["scene"])
                frames.append({**row, "step_index": -1, "rewards": None, "total_reward": None,
                               "actions": {}, "events": ["episode_start"],
                               "terminated": False, "truncated": False})
            elif kind == "step":
                if start is None or row["t_ns"] <= frames[-1]["t_ns"]:
                    raise ValueError("Invalid step timeline")
                if frames[-1]["terminated"] or frames[-1]["truncated"]:
                    raise ValueError("Transition after a terminal sample")
                if row["step_index"] != len(frames) - 1 or row["t_start_ns"] != frames[-1]["t_ns"]:
                    raise ValueError("Discontinuous transition sequence")
                if start["rewards"]:
                    validate_values(row["rewards"], start["rewards"], complete=True)
                    total = scalar(row["total_reward"])
                    if start.get("reward_aggregation", {}).get("kind", "sum") == "sum" and not math.isclose(sum(row["rewards"].values()), total, rel_tol=1e-5, abs_tol=1e-6):
                        raise ValueError("Recorded reward contributions disagree with total")
                elif row["rewards"] is not None or row["total_reward"] is not None:
                    raise ValueError("Undeclared reward values")
                if type(row["terminated"]) is not bool or type(row["truncated"]) is not bool or (start["schema"] == SCHEMA and row["terminated"] and row["truncated"]):
                    raise ValueError("Invalid terminal flags")
                for value in row["actions"].values():
                    scalar(value)
                if 'rl' in row:
                    validate_rl(row['rl'], start['metadata'].get('rollout'))
                row["entities"] = validate_entities(row["entities"], start["scene"])
                frames.append(row)
            elif kind == "end":
                if start is None or row["steps"] != len(frames) - 1 or row["t_ns"] != frames[-1]["t_ns"]:
                    raise ValueError("Invalid episode end")
                if start["schema"] == SCHEMA and row["complete"] and not (frames[-1]["terminated"] or frames[-1]["truncated"]):
                    raise ValueError("Complete episode has no terminal sample")
                end = row
            else:
                raise ValueError("Invalid message kind")
            if kind in ("start", "step"):
                validate_state(row.get("states", {}), start.get("state_definitions", {}))
                validate_values(row["signals"], start["signal_definitions"])
    if start is None or end is None:
        raise ValueError("Incomplete MCAP: missing episode start/end")
    return {"schema": start["schema"], "header": start, "summary": end, "frames": frames}


def rebuild_index(run_directory: str | Path) -> int:
    directory = Path(run_directory)
    rows = [read_episode(path)["summary"] for path in sorted((directory / "episodes").glob("*.mcap"))]
    temporary = directory / "episodes.jsonl.tmp"
    temporary.write_text("".join(json.dumps(row, allow_nan=False) + "\n" for row in rows))
    temporary.replace(directory / "episodes.jsonl")
    return len(rows)
