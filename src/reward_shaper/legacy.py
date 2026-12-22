"""Compatibility projection for old recordings. Called only on viewer-owned data."""
from .legacy_shapes import LEGACY_SHAPES


def adapt_legacy(data: dict) -> None:
    """Adapt legacy descriptors in place, preserving explicitly supplied bindings."""
    header = data["header"]
    entities = header["scene"]["entities"]
    for entity in entities:
        if entity.get("shape") in LEGACY_SHAPES:
            entity["shape"] = LEGACY_SHAPES[entity["shape"]]
    if data["schema"] != "reward-shaper/1":
        return
    for entity in entities:
        prefix = "velocity" if entity["id"] == "vehicle" else entity["id"] + "_velocity"
        entity.setdefault("velocity_signals", [prefix + "_" + axis for axis in "xyz"])
    if header.get("run_metadata", {}).get("source") == "pokrion":
        palette = {"#62dfc4": "#007d83", "#f5c477": "#b35c18"}
        for entity in entities:
            if entity.get("color") in palette:
                entity["color"] = palette[entity["color"]]
        for frame in data["frames"]:
            outcome = frame["signals"].get("reward_terminal_outcome")
            if outcome is not None and frame.get("task_outcome") is None:
                frame["task_outcome"] = {1: "成功", -1: "失败", 0: "尚未判定"}.get(outcome, str(outcome))
