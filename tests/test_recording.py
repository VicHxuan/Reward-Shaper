import json
import sys
import subprocess

import pytest
from fastapi.testclient import TestClient

from reward_shaper import RunRecorder, read_episode
from reward_shaper.reading import rebuild_index
from reward_shaper.server import create_app
from reward_shaper.batch import run_batch

SCENE = {"entities": [{"id": "robot", "shape": "box", "size": [1, 1, 1]}]}
REWARDS = {"a": {}, "b": {}}


def pose(x):
    return {"robot": {"position": [x, 0, 1], "orientation": [1, 0, 0, 0]}}


def make_episode(run, eid="one", env_id=0):
    ep = run.start_episode(eid, env_id=env_id, entities=pose(0))
    ep.append(t_ns=20_000_000, entities=pose(1), rewards={"a": 2, "b": -1}, total_reward=1,
              actions={"x": .5}, terminated=True, events=["finished"])
    ep.finish(reason="finished")
    return ep


def test_transition_terminal_and_index_roundtrip(tmp_path):
    with RunRecorder(tmp_path/"run", scene=SCENE, rewards=REWARDS) as run:
        ep = make_episode(run)
        make_episode(run, "two", 1)
    data = read_episode(ep.path)
    assert data["frames"][0]["rewards"] is None
    assert data["frames"][1]["entities"]["robot"]["position"] == [1, 0, 1]
    assert data["frames"][1]["step_index"] == 0
    assert data["frames"][1]["t_start_ns"] == 0
    assert data["frames"][1]["actions"] == {"x": .5}
    assert data["summary"]["return"] == 1
    assert data["summary"]["complete"]
    original = (run.directory/"episodes.jsonl").read_text()
    (run.directory/"episodes.jsonl").unlink()
    assert rebuild_index(run.directory) == 2
    assert [json.loads(x)["episode_id"] for x in original.splitlines()] == ["one", "two"]


def test_unfinished_and_missing_reward_are_not_fake_zero(tmp_path):
    with RunRecorder(tmp_path/"run", scene=SCENE, rewards={}) as run:
        ep = run.start_episode("one", env_id=0, entities=pose(0))
        ep.append(t_ns=20, entities=pose(2))
    result = read_episode(ep.path)
    assert result["summary"]["complete"] is False
    assert result["summary"]["return"] is None
    assert result["frames"][1]["rewards"] is None


@pytest.mark.parametrize("change", [
    {"t_ns": 0}, {"total_reward": 4}, {"rewards": {"a": 2}},
    {"entities": pose(float("nan"))}, {"terminated": True, "truncated": True},
    {"signals": {"unknown": 1}}, {"actions": {"a": float("inf")}},
])
def test_invalid_transitions_do_not_advance_writer(tmp_path, change):
    with RunRecorder(tmp_path/"run", scene=SCENE, rewards=REWARDS) as run:
        ep = run.start_episode("one", env_id=0, entities=pose(0))
        with pytest.raises(ValueError):
            ep.append(**{"t_ns": 20, "entities": pose(1), "rewards": {"a": 2, "b": -1}, "total_reward": 1, **change})
        assert ep.t_ns == 0 and ep.steps == 0


def test_no_overwrite_or_post_terminal_append(tmp_path):
    with RunRecorder(tmp_path/"run", scene=SCENE, rewards=REWARDS) as run:
        ep = make_episode(run)
        with pytest.raises(ValueError):
            ep.append(t_ns=30, entities=pose(2), rewards={"a": 2, "b": -1}, total_reward=1)
        with pytest.raises(FileExistsError):
            run.start_episode("one", env_id=0, entities=pose(0))
    with pytest.raises(FileExistsError):
        RunRecorder(tmp_path/"run", scene=SCENE, rewards=REWARDS)


def test_reader_and_sdk_import_without_simulator_or_viewer():
    result = subprocess.run([sys.executable, "-c", "import reward_shaper,sys; assert not any(m in sys.modules for m in ('torch','isaaclab','fastapi','numpy'))"],capture_output=True,text=True)
    assert result.returncode == 0, result.stderr


def test_catalog_select_episode_and_containment(tmp_path):
    with RunRecorder(tmp_path/"run", scene=SCENE, rewards=REWARDS) as run:
        make_episode(run)
    with TestClient(create_app(tmp_path)) as client:
        response = client.get("/api/catalog")
        row = response.json()["runs"][0]["episodes"][0]
        assert client.get("/api/episode", params={"path": row["path"]}).json()["summary"]["return"] == 1
        assert client.get("/api/episode", params={"path": "../outside.mcap"}).status_code == 400
        assert client.get("/api/asset", params={"episode": row["path"], "asset": "../../secret.glb"}).status_code == 400
        assert client.get("/api/download", params={"path": row["path"]}).status_code == 200
        (tmp_path/"corrupt.mcap").write_bytes(b"not an mcap recording")
        assert client.get("/api/episode", params={"path": "corrupt.mcap"}).status_code == 422


def test_batch_completed_jobs_are_not_reexecuted(tmp_path):
    plan = tmp_path/"plan.json"
    # A minimal external producer exercises the command seam without shell parsing.
    code = "from reward_shaper import RunRecorder; import sys; r=RunRecorder(sys.argv[1],scene="+repr(SCENE)+",rewards={}); r.close(); (r.directory/'episodes.jsonl').touch()"
    plan.write_text(json.dumps({"jobs": [{"name": "one", "command": [sys.executable, "-c", code, "{output}"]}]}))
    first = run_batch(plan, tmp_path/"out")
    assert first["jobs"]["one"]["status"] == "completed"
    assert run_batch(plan, tmp_path/"out") == first
    plan.write_text(plan.read_text()+"\n")
    with pytest.raises(ValueError, match="different plan"):
        run_batch(plan, tmp_path/"out")


def test_delete_bag_and_run_preserves_recovery_and_updates_catalog(tmp_path):
    with RunRecorder(tmp_path / "run", scene=SCENE, rewards=REWARDS) as run:
        one = make_episode(run)
        make_episode(run, "two")
    original = one.path.read_bytes()
    with TestClient(create_app(tmp_path)) as client:
        headers = {"X-Reward-Shaper": "local-viewer"}
        path = "run/episodes/one.mcap"
        assert client.get("/api/episode", params={"path": path}).status_code == 200
        result = client.delete("/api/recordings", params={"path": path}, headers=headers)
        assert result.status_code == 200
        recovery = tmp_path / result.json()["recovery"]
        assert (recovery / "one.mcap").read_bytes() == original
        assert json.loads((recovery / "recovery.json").read_text())["index_entry"]["episode_id"] == "one"
        assert client.get("/api/episode", params={"path": path}).status_code == 404
        assert [e["episode_id"] for e in client.get("/api/catalog").json()["runs"][0]["episodes"]] == ["two"]
        assert client.get("/api/download", params={"path": str((recovery / "one.mcap").relative_to(tmp_path))}).status_code == 400
        assert client.delete("/api/recordings", params={"path": path}, headers=headers).status_code == 404
        result = client.delete("/api/recordings", params={"path": "run", "scope": "run"}, headers=headers)
        assert result.status_code == 200
        assert (tmp_path / result.json()["recovery"] / "run" / "episodes" / "two.mcap").is_file()
        assert client.get("/api/catalog").json()["runs"] == []


def test_delete_rejects_active_cross_origin_traversal_and_symlinks(tmp_path):
    with RunRecorder(tmp_path / "run", scene=SCENE, rewards=REWARDS) as run:
        ep = make_episode(run)
        with TestClient(create_app(tmp_path)) as client:
            headers = {"X-Reward-Shaper": "local-viewer"}
            params = {"path": "run/episodes/one.mcap"}
            assert client.delete("/api/recordings", params=params).status_code == 403
            assert client.delete("/api/recordings", params=params, headers=headers).status_code == 409
            for path in ("../outside.mcap", str(ep.path), ".trash/file.mcap"):
                assert client.delete("/api/recordings", params={"path": path}, headers=headers).status_code == 400
            (tmp_path / "alias").symlink_to(run.directory, target_is_directory=True)
            assert client.delete("/api/recordings", params={"path": "alias", "scope": "run"}, headers=headers).status_code == 400
            assert ep.path.exists()


@pytest.mark.parametrize("binding", [["vx", "vy"], ["vx", "vx", "vz"], [{}, "vy", "vz"]])
def test_velocity_binding_rejects_malformed_xyz_names(tmp_path, binding):
    scene = {"entities": [{**SCENE["entities"][0], "velocity_signals": binding}]}
    with pytest.raises(ValueError, match="velocity_signals"):
        RunRecorder(tmp_path / "run", scene=scene, rewards={})
