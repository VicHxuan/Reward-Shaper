"""Local viewer with recoverable deletion inside the supplied recording root."""
from functools import lru_cache
from pathlib import Path


def create_app(root: str | Path, *, evaluator: str | None = None):
    from fastapi import FastAPI, HTTPException, Query, Header
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles
    from mcap.exceptions import McapError
    from .catalog import catalog
    from .reading import read_episode
    from .deletion import discard
    from .presentation import present
    from .rewards import result_options, read_result, apply_result, load_profile, computational_profile, digest
    import re
    from .workbench import publish, statistics
    from threading import Lock
    mutation = Lock()

    root = Path(root).resolve(strict=True)
    app = FastAPI(title="Reward-Shaper", docs_url=None, redoc_url=None)

    def contained(value: str, suffix: str) -> Path:
        path = (root / value).resolve()
        if not path.is_relative_to(root) or ".trash" in path.relative_to(root).parts or path.suffix != suffix:
            raise HTTPException(400, "File outside recording root or wrong type")
        if not path.is_file():
            raise HTTPException(404, "Recording or asset not found")
        return path

    @lru_cache(maxsize=4)
    def load(path: str, mtime: int):
        return read_episode(path)

    @app.get("/api/catalog")
    def get_catalog():
        return catalog(root)

    @app.delete("/api/recordings")
    def delete_recording(path: str, scope: str = "episode", x_reward_shaper: str = Header(default="")):
        # Cross-origin sites cannot send this header without an approved preflight.
        if x_reward_shaper != "local-viewer":
            raise HTTPException(403, "Use the local viewer to delete recordings")
        try:
            with mutation:
                destination = discard(root, path, scope)
        except FileNotFoundError as exc:
            raise HTTPException(404, "Recording not found; refresh the library") from exc
        except RuntimeError as exc:
            raise HTTPException(409, str(exc)) from exc
        except (ValueError, KeyError) as exc:
            raise HTTPException(400, str(exc)) from exc
        except OSError as exc:
            raise HTTPException(409, "无法移动数据，请检查目录权限并重试。") from exc
        load.cache_clear()
        return {"deleted": path, "recovery": destination}

    @app.get("/api/profiles")
    def get_profiles(path: str):
        try:
            source = contained(path, ".mcap")
            info = load(str(source), source.stat().st_mtime_ns)
            return {"profiles": result_options(source, info)}
        except (McapError, ValueError, KeyError, TypeError, OSError) as exc:
            raise HTTPException(422, str(exc)) from exc

    @app.get("/api/episode")
    def get_episode(path: str = Query(...), result: str = ""):
        source = contained(path, ".mcap")
        try:
            data = load(str(source), source.stat().st_mtime_ns)
            if result:
                result, _, profile_id = result.partition("~")
                if not re.fullmatch(r"[0-9a-f]{64}", result):
                    raise ValueError("Invalid result identity")
                from .schema import identifier
                result_path = source.parent.parent / "results" / identifier(data["header"]["episode_id"]) / (result + ".json")
                result_path = contained(result_path.relative_to(root).as_posix(), ".json")
                reward_result = read_result(result_path, source)
                if reward_result["key"] != result:
                    raise ValueError("Result identity mismatch")
                if profile_id:
                    profile_path = source.parent.parent / "profiles" / (identifier(profile_id) + ".json")
                    profile = load_profile(contained(profile_path.relative_to(root).as_posix(), ".json"))
                    if digest(computational_profile(profile)) != reward_result["identity"]["profile"]:
                        raise ValueError("Profile does not match cached computation")
                    reward_result["profile"] = profile
                data = apply_result(data, reward_result)
            data = present(data, copy=not bool(result))
        except (McapError, ValueError, KeyError, TypeError, OSError) as exc:
            raise HTTPException(422, f"Cannot read recording: {exc}") from exc
        return data

    @app.post("/api/profiles")
    def create_profile(path: str, body: dict, x_reward_shaper: str = Header(default="")):
        if x_reward_shaper != "local-viewer":
            raise HTTPException(403, "Use the local viewer to save profiles")
        try:
            with mutation:
                source = contained(path, ".mcap")
                if source != root / path:
                    raise ValueError("Invalid recording path")
                return publish(source, body['profile'], body.get('scope', 'episode'), evaluator=evaluator)
        except FileExistsError as exc:
            raise HTTPException(409, "配置 ID 已存在，请使用新 ID。") from exc
        except (McapError, ValueError, KeyError, TypeError, OSError, AttributeError, OverflowError) as exc:
            raise HTTPException(422, str(exc)) from exc

    @app.get("/api/statistics")
    def run_statistics(path: str, result: str = ""):
        source = contained(path, ".mcap")
        try:
            identity = get_episode(path, result)['analysis']['identity'] if result else None
            return statistics(source, identity)
        except (McapError, ValueError, KeyError, TypeError, OSError) as exc:
            raise HTTPException(422, str(exc)) from exc

    @app.get("/api/asset")
    def get_asset(episode: str, asset: str):
        source = contained(episode, ".mcap")
        run = source.parent.parent
        path = (run / asset).resolve()
        if (source.parent.name != "episodes" or not run.is_relative_to(root)
                or not path.is_relative_to(run) or path.suffix.lower() not in (".glb", ".pcd", ".ply", ".xyz")):
            raise HTTPException(400, "Invalid asset path")
        scene = load(str(source), source.stat().st_mtime_ns)["header"]["scene"]
        declared = {item.get("asset") for item in scene["entities"] + scene.get("obstacles", [])}
        declared.update(item["file"] for item in scene.get("pointclouds", []))
        if asset not in declared:
            raise HTTPException(400, "Asset not declared in this scene")
        return FileResponse(contained(path.relative_to(root).as_posix(), path.suffix))

    @app.get("/api/download")
    def download(path: str):
        source = contained(path, ".mcap")
        return FileResponse(source, filename=source.name, media_type="application/vnd.mcap")

    static = Path(__file__).parent / "static"
    if (static / "index.html").is_file():
        app.mount("/", StaticFiles(directory=static, html=True), name="viewer")
    else:
        @app.get("/")
        def not_built():
            raise HTTPException(503, "Viewer assets missing. Run npm ci && npm run build in web/.")
    return app
