"""Generic scene contracts are portable across trajectories and old recordings."""
import pytest
from fastapi.testclient import TestClient

from reward_shaper import TrajectoryRecorder, read_episode
from reward_shaper.schema import validate_entities, validate_scene
from reward_shaper.server import create_app


def test_scene_round_trip(tmp_path):
    scene = {
        "primary": "object",
        "entities": [
            {"id": "barrier", "shape": "box", "role": "obstacle"},
            {"id": "object", "shape": "point", "orientation_available": False},
        ],
        "obstacles": [
            {"id": "post", "type": "cylinder", "radius": .5, "height": 3, "position": [1, 2, 3]},
            {"id": "cap", "shape": "capsule", "radius": .3, "height": 1, "position": [0, 3, 4]},
            {"id": "ball", "type": "sphere", "radius": .1, "position": [0, 1, 2]},
            {"id": "room", "shape": "mesh", "asset": "assets/room.glb", "position": [0, 0, 0]},
        ],
        "pointclouds": [
            {"file": "assets/scan.pcd", "scale": .001, "position": [2, 3, 4]},
            {"file": "assets/map.ply", "color": "#a1c4f3", "point_size": .3},
            {"file": "assets/grid.xyz", "orientation": [0, 0, 1, 0]},
        ],
    }

    def poses(i):
        return {
            "object": {"position": [i, 0, 0]},
            "barrier": {"position": [5, i, 2], "orientation": [1, 0, 0, 0]},
        }

    with TrajectoryRecorder(tmp_path / "run", scene=scene) as run:
        episode = run.start_episode("first", env_id=0, entities=poses(0))
        episode.append(t_ns=50_000_000, entities=poses(1))
        episode.finish(reason="stop")

    data = read_episode(episode.path)
    result = data["header"]["scene"]
    assert result == validate_scene(scene) == validate_scene(result)
    assert result["primary"] == "object"
    assert result["entities"][1]["orientation_available"] is False
    assert result["entities"][0]["role"] == "obstacle"
    assert data["frames"][1]["entities"]["object"]["orientation"] == [1, 0, 0, 0]
    assert data["frames"][1]["entities"]["barrier"]["position"] == [5, 1, 2]
    post, cap, ball, room = result["obstacles"]
    assert post["shape"] == "cylinder" and post["size"] == [1, 1, 3]
    assert cap["size"] == [.6, .6, 1]
    assert ball["size"] == [.2] * 3
    assert room["asset"] == "assets/room.glb"
    scan, mesh, grid = result["pointclouds"]
    assert scan["id"] == "cloud_0" and scan["scale"] == .001
    assert mesh["orientation"] == [1, 0, 0, 0]
    assert grid["position"] == [0, 0, 0] and grid["point_size"] > 0
    assert "size" not in scene["obstacles"][0]  # caller-owned input not mutated

    assets = run.directory / "assets"
    assets.mkdir()
    files = ["room.glb", "scan.pcd", "map.ply", "grid.xyz"]
    for name in [*files, "extra.xyz"]:
        (assets / name).write_bytes(name.encode())
    with TestClient(create_app(tmp_path)) as client:
        path = episode.path.relative_to(tmp_path).as_posix()
        for name in files:
            r = client.get("/api/asset", params={"episode": path, "asset": f"assets/{name}"})
            assert r.status_code == 200 and r.content == name.encode()
        r = client.get("/api/asset", params={"episode": path, "asset": "assets/extra.xyz"})
        assert r.status_code == 400


@pytest.mark.parametrize("patch", [
    {"entities": [{"id": "obj", "orientation_available": 0}]},
    {"entities": [{"id": "obj", "velocity_signals": ["a", "b", "a"]}]},
    {"entities": [{"id": "obj", "acceleration_signals": ["a", "b"]}]},
    {"primary": "not_an_entity"},
    {"obstacles": [{"id": "obj", "position": [0, 0, 0]}]},
    {"obstacles": [{"id": "box", "position": [0, 1]}]},
    {"obstacles": [{"id": "box", "position": [0, 0, 0], "orientation": [0] * 4}]},
    {"obstacles": [{"id": "box", "position": [0, 0, 0], "size": [1, -1, 2]}]},
    {"obstacles": [{"id": "cap", "position": [0]*3, "type": "capsule", "radius": 1, "height": 1}]},
    {"obstacles": [{"id": "model", "position": [0]*3, "shape": "mesh"}]},
    {"pointclouds": [{"file": "assets/map.pcd", "scale": 0}]},
    {"pointclouds": [{"file": "assets/map.pcd", "point_size": -1}]},
    {"pointclouds": [{"file": "assets/map.ply", "frame": "sensor"}]},
    {"pointclouds": [{"file": "assets/map.ply", "color": "red"}]},
    {"pointclouds": [{"file": "assets/map.glb"}]},
    {"pointclouds": [{"file": "assets/map.xyz", "id": "obj"}]},
    {"pointclouds": [{"file": "assets/../map.xyz"}]},
    {"pointclouds": [{"file": "https://example.com/cloud.ply"}]},
    {"pointclouds": [{"file": "C:\\map.xyz"}]},
    {"pointclouds": [{"file": "/tmp/map.pcd"}]},
])
def test_invalid_scene(patch):
    with pytest.raises(ValueError):
        validate_scene({"entities": [{"id": "obj"}], **patch})


def test_legacy_pose_is_still_checked():
    scene = validate_scene({"entities": [{"id": "obj"}]})
    with pytest.raises(ValueError):
        validate_entities({"obj": {"position": [1, 2, 3]}}, scene)
