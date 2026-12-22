"""Versioned, simulator-independent JSON contracts (SI, right-handed Z-up, WXYZ)."""
from __future__ import annotations

import json
import math
import re
from typing import Any, TypedDict

SCHEMA = "reward-shaper/1"


class EntityPose(TypedDict):
    position: list[float]
    orientation: list[float]
    scale: list[float]


def identifier(value: str) -> str:
    if not isinstance(value, str) or re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", value) is None or value in (".", ".."):
        raise ValueError(f"Invalid identifier: {value!r}")
    return value


def json_copy(value: Any) -> Any:
    """Reject non-finite/non-JSON data and detach caller-owned mutable storage."""
    return json.loads(json.dumps(value, allow_nan=False))


def scalar(value: Any) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"Expected finite numeric scalar, got {value!r}")
    return float(value)


def vector(value: Any, length: int) -> list[float]:
    if not isinstance(value, (list, tuple)) or len(value) != length:
        raise ValueError(f"Expected {length} components")
    return [scalar(x) for x in value]


def validate_scene(scene: dict, *, optional: bool = False) -> dict:
    scene = json_copy(scene)
    if scene.get("frame", "RH_Z_UP") != "RH_Z_UP":
        raise ValueError("Adapters must convert coordinates to RH_Z_UP metres / WXYZ")
    scene["frame"] = "RH_Z_UP"
    entities = scene.get("entities", [])
    if not entities and not optional:
        raise ValueError("Scene requires at least one entity")
    ids = set()
    for entity in entities:
        eid = identifier(entity["id"])
        if eid in ids:
            raise ValueError("Duplicate scene entity")
        ids.add(eid)
        if entity.get("shape", "box") not in ("box", "sphere", "drone", "plane"):
            raise ValueError("Unknown fallback shape")
        entity["size"] = vector(entity.get("size", [1, 1, 1]), 3)
        if min(entity["size"]) <= 0:
            raise ValueError("Entity dimensions must be positive")
        if not re.fullmatch(r"#[0-9a-fA-F]{6}", entity.get("color", "#5eead4")):
            raise ValueError("Entity color must be #RRGGBB")
        if "velocity_signals" in entity:
            binding = entity["velocity_signals"]
            if not isinstance(binding, list) or len(binding) != 3 or any(not isinstance(name, str) for name in binding) or len(set(binding)) != 3:
                raise ValueError("velocity_signals must bind three distinct XYZ signal names")
            for name in binding:
                identifier(name)
        if "asset" in entity:
            from pathlib import PurePosixPath
            asset = PurePosixPath(entity["asset"])
            if asset.is_absolute() or ".." in asset.parts or asset.suffix != ".glb":
                raise ValueError("Assets must be relative self-contained .glb files")
    return scene


def validate_entities(entities: dict, scene: dict) -> dict:
    if set(entities) != {e["id"] for e in scene["entities"]}:
        raise ValueError("Pose entities must match the scene")
    result = {}
    for eid, pose in entities.items():
        q = vector(pose["orientation"], 4)
        if abs(sum(x*x for x in q) - 1) > 0.002:
            raise ValueError("Orientation must be a unit WXYZ quaternion")
        scale = vector(pose.get("scale", [1, 1, 1]), 3)
        if min(scale) <= 0:
            raise ValueError("Scale must be positive")
        result[eid] = {"position": vector(pose["position"], 3), "orientation": q, "scale": scale}
    return result


def validate_definitions(definitions: dict) -> dict:
    definitions = json_copy(definitions)
    for name, spec in definitions.items():
        identifier(name)
        if not isinstance(spec, dict):
            raise ValueError("Signal definitions must be objects")
        if spec.get("kind", "continuous") not in ("continuous", "discrete"):
            raise ValueError("Signal kind must be continuous or discrete")
    return definitions


def validate_values(values: dict, definitions: dict, *, complete: bool = False) -> dict:
    if not isinstance(values, dict) or set(values) - set(definitions):
        raise ValueError("Undeclared signal/reward")
    if complete and set(values) != set(definitions):
        raise ValueError("Reward components must match declared rewards")
    return {key: scalar(value) for key, value in values.items()}
