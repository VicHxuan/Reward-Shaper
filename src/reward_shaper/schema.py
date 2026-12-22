"""Versioned, simulator-independent JSON contracts (SI, right-handed Z-up, WXYZ)."""
from __future__ import annotations

import json
import math
import re
from pathlib import PurePosixPath
from typing import Any, TypedDict

from .legacy_shapes import LEGACY_SHAPES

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


def _quaternion(value: Any) -> list[float]:
    q = vector(value, 4)
    if abs(sum(x*x for x in q) - 1) > 0.002:
        raise ValueError("Orientation must be a unit WXYZ quaternion")
    return q


def _asset(value: Any, suffixes: tuple[str, ...]) -> None:
    if not isinstance(value, str) or "\\" in value or ":" in value or "\x00" in value:
        raise ValueError("Assets must use relative POSIX paths")
    path = PurePosixPath(value)
    if path.is_absolute() or ".." in path.parts or path.suffix.lower() not in suffixes:
        raise ValueError(f"Expected relative scene asset of type {', '.join(suffixes)}")


def _positive(value: Any, name: str) -> float:
    result = scalar(value)
    if result <= 0:
        raise ValueError(f"{name} must be positive")
    return result


def _geometry(spec: dict) -> None:
    """Accept friendly shape notation and publish one size convention (full XYZ lengths)."""
    alias = spec.pop("type", None)
    if alias is not None and "shape" in spec and alias != spec["shape"]:
        raise ValueError("Conflicting shape and type")
    shape = spec.setdefault("shape", alias if alias is not None else "box")
    if shape not in ("box", "point", "sphere", "cylinder", "capsule", "mesh", *LEGACY_SHAPES):
        raise ValueError("Unknown fallback shape")
    if "radius" in spec or "height" in spec:
        if "size" in spec or shape not in ("sphere", "capsule", "cylinder"):
            raise ValueError("Use either size or radius/height for a round shape")
        diameter = 2 * _positive(spec.pop("radius", None), "Radius")
        if shape == "sphere" and "height" in spec:
            raise ValueError("Sphere only takes a radius")
        height = diameter if shape == "sphere" else _positive(spec.pop("height", None), "Height")
        spec["size"] = [diameter, diameter, height]
    size = vector(spec.get("size", [1, 1, 1]), 3)
    if min(size) <= 0:
        raise ValueError("Entity dimensions must be positive")
    if shape == "capsule" and (size[0] != size[1] or size[2] < size[0]):
        raise ValueError("Capsules need equal X/Y diameters and total height >= diameter")
    spec["size"] = size
    if shape == "mesh" and "asset" not in spec:
        raise ValueError("Mesh requires a self-contained GLB asset")
    if "asset" in spec:
        _asset(spec["asset"], (".glb",))


def validate_scene(scene: dict, *, optional: bool = False) -> dict:
    scene = json_copy(scene)
    if not isinstance(scene, dict) or scene.get("frame", "RH_Z_UP") != "RH_Z_UP":
        raise ValueError("Adapters must convert coordinates to RH_Z_UP metres / WXYZ")
    scene["frame"] = "RH_Z_UP"
    entities = scene.setdefault("entities", [])
    if not entities and not optional:
        raise ValueError("Scene requires at least one entity")
    ids = set()
    for kind in ("entities", "obstacles", "pointclouds"):
        entries = scene.get(kind, [])
        if not isinstance(entries, list) or not all(isinstance(s, dict) for s in entries):
            raise ValueError(f"Scene {kind} must be a list of objects")
        for i, spec in enumerate(entries):
            if kind == "pointclouds":
                spec.setdefault("id", f"cloud_{i}")
            eid = identifier(spec.get("id"))
            if eid in ids:
                raise ValueError("Duplicate scene object ID")
            ids.add(eid)
            if spec.get("label") is not None and not isinstance(spec["label"], str):
                raise ValueError("Scene label must be a string")
            if "color" in spec and not re.fullmatch(r"#[0-9a-fA-F]{6}", str(spec["color"])):
                raise ValueError("Scene color must be #RRGGBB")
            if kind != "entities":
                spec["position"] = vector(spec.get("position", [0, 0, 0] if kind == "pointclouds" else None), 3)
                spec["orientation"] = _quaternion(spec.get("orientation", [1, 0, 0, 0]))
            if kind == "pointclouds":
                _asset(spec.get("file"), (".pcd", ".ply", ".xyz"))
                if spec.get("frame", "world") != "world":
                    raise ValueError("Point clouds must be registered in the world frame")
                spec["scale"] = _positive(spec.get("scale", 1), "Point-cloud scale")
                spec["point_size"] = _positive(spec.get("point_size", .04), "Point size")
            else:
                _geometry(spec)
    if "primary" in scene and identifier(scene["primary"]) not in {e["id"] for e in entities}:
        raise ValueError("Scene primary must reference an entity")
    for entity in entities:
        if type(entity.get("orientation_available", True)) is not bool:
            raise ValueError("orientation_available must be boolean")
        for field in ("speed_signal", "acceleration_norm_signal"):
            if field in entity:
                identifier(entity[field])
        for field in ("velocity_signals", "acceleration_signals"):
            if field not in entity:
                continue
            binding = entity[field]
            if (not isinstance(binding, list) or len(binding) != 3
                    or any(not isinstance(name, str) for name in binding) or len(set(binding)) != 3):
                raise ValueError(f"{field} must bind three distinct XYZ signal names")
            for name in binding:
                identifier(name)
    return scene


def validate_entities(entities: dict, scene: dict) -> dict:
    if not isinstance(entities, dict) or set(entities) != {e["id"] for e in scene["entities"]}:
        raise ValueError("Pose entities must match the scene")
    result = {}
    for spec in scene["entities"]:
        eid = spec["id"]
        pose = entities[eid]
        if not isinstance(pose, dict) or "position" not in pose:
            raise ValueError(f"Missing XYZ position for {eid}")
        # Identity is a transport placeholder only when explicitly marked unavailable.
        default = None if spec.get("orientation_available", True) else [1, 0, 0, 0]
        q = _quaternion(pose.get("orientation", default))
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
