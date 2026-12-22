"""Prepare display channels on a private copy of one recorded episode."""
from copy import deepcopy
import math

from .legacy import adapt_legacy


def _flatten(value, name):
    if isinstance(value, list):
        for i, item in enumerate(value):
            yield from _flatten(item, f"{name}[{i}]")
    else:
        yield name, value


def _bound(signals, names):
    if names and all(key in signals for key in names):
        return [signals[key] for key in names]
    return None


def _difference(vector, previous, dt_ns):
    if vector is None or previous is None or dt_ns <= 0:
        return None
    return [(a - b) / (dt_ns / 1e9) for a, b in zip(vector, previous)]


def _add_motion(entity, frames, definitions):
    """Use measured XYZ channels first. Derivatives use only available past samples."""
    key = entity["id"]
    speed = f"motion.{key}.speed"
    accel = f"motion.{key}.acceleration"
    # Prefer an explicitly bound magnitude or the norm written by Dataset.
    add_speed = not any(k in definitions for k in (
        speed, entity.get("speed_signal"), f"{key}_velocity_norm"))
    add_accel = not any(k in definitions for k in (
        accel, entity.get("acceleration_norm_signal"), f"{key}_acceleration_norm"))
    if not add_speed and not add_accel:
        return

    methods = {speed: set(), accel: set()}
    previous_position = previous_velocity = None
    previous_t = previous_velocity_t = 0
    for frame in frames:
        t = frame["t_ns"]
        position = frame["entities"][key]["position"]
        signals = frame["signals"]
        velocity = _bound(signals, entity.get("velocity_signals"))
        measured = velocity is not None
        if not measured:
            velocity = _difference(position, previous_position, t - previous_t)
        # A position difference estimates velocity at the interval midpoint.
        # Differencing successive midpoints handles unequal sampling intervals.
        velocity_t = t if measured else (t + previous_t) / 2
        if add_speed and velocity is not None:
            signals[speed] = math.hypot(*velocity)
            methods[speed].add("vector_norm" if measured else "finite_difference")
        if add_accel:
            acceleration = _bound(signals, entity.get("acceleration_signals"))
            supplied = acceleration is not None
            if not supplied:
                acceleration = _difference(velocity, previous_velocity, velocity_t - previous_velocity_t)
            if acceleration is not None:
                signals[accel] = math.hypot(*acceleration)
                methods[accel].add("vector_norm" if supplied else "finite_difference")
        previous_position, previous_t = position, t
        previous_velocity, previous_velocity_t = velocity, velocity_t

    for name, title, unit in ((speed, "速度模长", "m/s"), (accel, "加速度模长", "m/s²")):
        if not methods[name]:
            continue
        method = "mixed" if len(methods[name]) > 1 else next(iter(methods[name]))
        detail = {"mixed": "含差分估计", "vector_norm": "记录向量", "finite_difference": "差分估计"}[method]
        definitions[name] = {
            "label": f"{entity.get('label') or key} · {title}（{detail}）",
            "unit": unit, "group": key, "source": "derived", "method": method,
        }


def present(episode: dict, *, copy: bool = True) -> dict:
    """Return viewer data. Pass copy=False only for a private, disposable response."""
    data = deepcopy(episode) if copy else episode
    adapt_legacy(data)
    header = data["header"]
    definitions = header["signal_definitions"]
    for entity in header["scene"]["entities"]:
        if entity.get("role") != "obstacle":
            _add_motion(entity, data["frames"], definitions)
    reserved = set(definitions)
    for frame in data["frames"]:
        for key, value in frame.get("states", {}).items():
            definition = header.get("state_definitions", {}).get(key, {})
            for name, scalar in _flatten(value, "state." + key):
                if name in reserved:
                    continue
                if name not in definitions:
                    definitions[name] = {"label": name, "unit": definition.get("unit", ""), "group": "state"}
                frame["signals"][name] = scalar
    return data
