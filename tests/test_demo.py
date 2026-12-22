import math

import pytest

from reward_shaper import read_episode
from reward_shaper.demo import generate_demo


def _read(run, number):
    return read_episode(run / "episodes" / f"episode_{number:03}.mcap")


def test_default_slalom_is_portable_and_motion_is_consistent(tmp_path):
    generate_demo(tmp_path)
    penalties = []
    for name in ("baseline", "smooth"):
        run = tmp_path / name
        capture = _read(run, 0)
        header, frames = capture["header"], capture["frames"]
        assert capture["schema"] == "reward-shaper/2"
        assert header["run_metadata"]["source"] == "synthetic"
        assert len(frames) == 601 and frames[-1]["t_ns"] == 12_000_000_000
        assert set(frames[-1]["actions"]) == {"forward", "turn"}
        assert set(frames[-1]["rewards"]) == {"progress", "outcome", "energy", "smoothness"}
        assert frames[0]["rewards"] is None and "rl" not in frames[0]
        scene = header["scene"]
        assert scene["primary"] == "robot"
        robot, marker = scene["entities"]
        assert robot["shape"] == "box" and marker["orientation_available"] is False
        cloud = (run / scene["pointclouds"][0]["file"]).read_text().splitlines()
        assert len(cloud) > 100
        assert max(float(row.split()[2]) for row in cloud) < min(f["signals"]["height"] for f in frames)
        for i in range(1, 600, 11):
            before, frame, after = frames[i-1:i+2]
            xyz = frame["entities"]["robot"]["position"]
            assert frame["signals"]["height"] == pytest.approx(xyz[2])
            for post in scene["obstacles"]:
                assert math.dist(xyz[:2], post["position"][:2]) > 1.5
            # Check recorded derivatives against centered finite differences in world coordinates.
            velocity = [frame["signals"][key] for key in robot["velocity_signals"]]
            acceleration = [frame["signals"][key] for key in robot["acceleration_signals"]]
            assert frame["signals"]["speed"] == pytest.approx(math.hypot(*velocity))
            assert velocity == pytest.approx([
                (b-a)/.04 for a, b in zip(before["entities"]["robot"]["position"],
                                           after["entities"]["robot"]["position"])], abs=.001)
            assert acceleration == pytest.approx([
                (after["signals"][key] - before["signals"][key])/.04
                for key in robot["velocity_signals"]], abs=.004)
        penalties.append(capture["summary"]["reward_sums"]["smoothness"])
    assert penalties[0] < penalties[1] < 0


@pytest.mark.parametrize("name", ["baseline", "smooth"])
def test_two_step_recorded_gae_matches_explicit_sum(tmp_path, name):
    generate_demo(tmp_path, steps=2)
    for number, outcome in enumerate(("success", "failure", "time_limit")):
        data = _read(tmp_path / name, number)
        config = data["header"]["metadata"]["rollout"]
        assert (config["gamma"], config["gae_lambda"], config["boundaries_known"]) == (.99, .95, True)
        assert data["summary"]["reason"] == outcome
        _, first, last = data["frames"]
        timeout = outcome == "time_limit"
        assert last["terminated"] != timeout and last["truncated"] == timeout
        assert last["task_outcome"] == outcome and last["events"] == [outcome]
        assert last["rl"]["trace_mask"] == 0 and last["rl"]["bootstrap_mask"] == int(timeout)
        assert last["rewards"]["outcome"] == (2., -2., 0.)[number]
        assert first["rl"]["trace_mask"] == first["rl"]["bootstrap_mask"] == 1
        fraction = .78 if timeout else 1.
        if name == "baseline":
            assert "heads" not in config
            expected = {"total": (1.2, .8)}
        else:
            assert set(config["heads"]) == {"task", "control"}
            expected = {"task": (1.6, .4), "control": (-.4, .4)}
        combined = 0.
        for key, (intercept, slope) in expected.items():
            if key == "total":
                a, b = first["rl"], last["rl"]
                r0, r1 = first["total_reward"], last["total_reward"]
            else:
                a, b = first["rl"]["heads"][key], last["rl"]["heads"][key]
                terms = config["heads"][key]["reward_terms"]
                r0 = sum(first["rewards"][term] for term in terms)
                r1 = sum(last["rewards"][term] for term in terms)
            v1 = intercept + slope * fraction / 2
            v2 = (intercept + slope * fraction) if timeout else 0.
            assert [a["value"], a["next_value"], b["value"], b["next_value"]] == pytest.approx(
                [intercept, v1, v1, v2])
            delta1 = r1 + .99 * v2 - v1
            advantage0 = r0 + .99 * v1 - intercept + .99 * .95 * delta1
            assert b["advantage"] == pytest.approx(delta1)
            assert a["advantage"] == pytest.approx(advantage0)
            combined += advantage0
        assert first["rl"]["advantage"] == pytest.approx(combined)


def test_demo_preserves_existing_runs_and_accepts_one_step(tmp_path):
    with pytest.raises(ValueError):
        generate_demo(tmp_path, steps=0)
    (tmp_path / "smooth").mkdir()
    with pytest.raises(FileExistsError):
        generate_demo(tmp_path)
    assert not (tmp_path / "baseline").exists()
    generate_demo(tmp_path / "other", episodes=1, steps=1)
    assert len(_read(tmp_path / "other" / "smooth", 0)["frames"]) == 2
