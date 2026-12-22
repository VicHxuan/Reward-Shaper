"""Local viewer with recoverable deletion inside the supplied recording root."""
from functools import lru_cache
from pathlib import Path


def create_app(root: str | Path):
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
            return {"profiles": result_options(contained(path, ".mcap"))}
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
                if profile_id:
                    profile_path = source.parent.parent / "profiles" / (identifier(profile_id) + ".json")
                    profile = load_profile(contained(profile_path.relative_to(root).as_posix(), ".json"))
                    if digest(computational_profile(profile)) != reward_result["identity"]["profile"]:
                        raise ValueError("Profile does not match cached computation")
                    reward_result["profile"] = profile
                data = apply_result(data, reward_result)
            data = present(data)
        except (McapError, ValueError, KeyError, TypeError, OSError) as exc:
            raise HTTPException(422, f"Cannot read recording: {exc}") from exc
        return data

    @app.get("/api/asset")
    def get_asset(episode: str, asset: str):
        source = contained(episode, ".mcap")
        run = source.parent.parent
        path = (run / asset).resolve()
        if not path.is_relative_to(run) or path.suffix != ".glb":
            raise HTTPException(400, "Invalid asset path")
        return FileResponse(contained(path.relative_to(root).as_posix(), ".glb"))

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
