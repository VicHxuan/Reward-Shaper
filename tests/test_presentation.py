"""Derived display measurements stay out of training data and cached recordings."""
from copy import deepcopy

from reward_shaper import Dataset, read_episode
from reward_shaper.legacy import adapt_legacy
from reward_shaper.presentation import present


def sample(**entity):
    return {
        "schema": "reward-shaper/2",
        "header": {
            "scene": {"entities": [{"id": "probe", **entity}]},
            "signal_definitions": {},
        },
        "frames": [
            {"t_ns": t * 1_000_000_000, "signals": {},
             "entities": {"probe": {"position": [t*t, 0, 0]}}}
            for t in (0, 1, 3)
        ],
    }


def test_position_differences_respect_nonuniform_time_and_missing_first_samples():
    raw = sample()
    original = deepcopy(raw)
    display = present(raw)
    assert raw == original
    first, second, third = [f["signals"] for f in display["frames"]]
    assert first == {}
    assert second == {"motion.probe.speed": 1}
    assert third == {"motion.probe.speed": 4, "motion.probe.acceleration": 2}
    defs = display["header"]["signal_definitions"]
    assert defs["motion.probe.acceleration"]["method"] == "finite_difference"
    assert defs["motion.probe.acceleration"]["unit"] == "m/s²"
    assert defs["motion.probe.speed"]["unit"] == "m/s"
    assert present(display, copy=False) is display
    assert display == present(raw)


def test_explicit_vectors_have_priority_and_zero_is_a_measurement():
    episode = sample(velocity_signals=["vx", "vy", "vz"], acceleration_signals=["ax", "ay", "az"])
    episode["header"]["signal_definitions"] = {k: {} for k in ("vx", "vy", "vz", "ax", "ay", "az")}
    for f, xyz in zip(episode["frames"], ((3, 4, 0), (0, 0, 0), (-3, 0, 4))):
        f["signals"].update(zip(("vx", "vy", "vz"), xyz))
    episode["frames"][0]["signals"].update(ax=0, ay=0, az=2)
    present(episode, copy=False)
    signals = [frame["signals"] for frame in episode["frames"]]
    assert [s["motion.probe.speed"] for s in signals] == [5, 0, 5]
    assert [s["motion.probe.acceleration"] for s in signals] == [2, 5, 2.5]
    defs = episode["header"]["signal_definitions"]
    assert defs["motion.probe.speed"]["method"] == "vector_norm"
    assert defs["motion.probe.acceleration"]["method"] == "mixed"


def test_declared_norms_are_not_duplicated():
    raw = sample(speed_signal="ground_speed", acceleration_norm_signal="a_norm")
    raw["header"]["signal_definitions"] = {"ground_speed": {}, "a_norm": {}}
    raw["frames"][0]["signals"].update(ground_speed=2.0, a_norm=1.5)
    assert present(raw) == raw


def test_never_overwrite_declared_channels_or_add_duplicate_sdk_norms(tmp_path):
    ds = Dataset(tmp_path / "dataset")
    ds.create_episode("sample").add_trajectory(
        "probe", position=[[0, 0, 0]] * 3, dt=.02,
        velocity=[[0, 1, 2]] * 3, acceleration=[[3, 0, 4]] * 3,
    )
    ds.save()
    raw = read_episode(ds.directory / "episodes" / "sample.mcap")
    assert present(raw)["frames"] == raw["frames"]
    assert not any(k.startswith("motion.") for k in present(raw)["header"]["signal_definitions"])
    custom = sample()
    custom["header"]["signal_definitions"] = {"state.x": {}, "motion.probe.speed": {}}
    custom["frames"][1].update(states={"x": 3}, signals={"state.x": 4, "motion.probe.speed": 9})
    assert present(custom)["frames"][1]["signals"] == {"state.x": 4, "motion.probe.speed": 9}


def test_only_legacy_data_uses_old_project_bindings_and_task_outcomes():
    data = sample(id="vehicle", shape="drone", color="#62dfc4")
    data["header"]["run_metadata"] = {"source": "pokrion"}
    for frame in data["frames"]:
        frame["entities"]["vehicle"] = frame["entities"].pop("probe")
        frame["signals"]["reward_terminal_outcome"] = 1
    modern = present(data)
    assert modern["header"]["scene"]["entities"][0]["shape"] == "box"
    assert "velocity_signals" not in modern["header"]["scene"]["entities"][0]
    assert "task_outcome" not in modern["frames"][0]
    data["schema"] = "reward-shaper/1"
    adapt_legacy(data)
    subject = data["header"]["scene"]["entities"][0]
    assert subject["shape"] == "box" and subject["color"] == "#007d83"
    assert subject["velocity_signals"] == ["velocity_x", "velocity_y", "velocity_z"]
    assert data["frames"][0]["task_outcome"] == "成功"
