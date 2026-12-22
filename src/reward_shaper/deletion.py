"""Move closed recordings out of the library, retaining recovery material."""
import json
from pathlib import Path
from uuid import uuid4

from .recording import write_json
from .trajectory import SUPPORTED
from .schema import identifier


def discard(root: Path, value: str, scope: str) -> str:
    relative = Path(value)
    if relative.is_absolute() or not relative.parts or any(p in ("..", ".trash") for p in relative.parts):
        raise ValueError("Invalid recording path")
    source = root / relative
    # A library entry must own its files, never resolve through a symlink.
    if source.resolve() != source.absolute() or not source.resolve().is_relative_to(root):
        raise ValueError("Symlink or outside recording root")
    if not source.exists():
        raise FileNotFoundError(value)
    if scope == "episode":
        if source.suffix != ".mcap" or source.parent.name != "episodes":
            raise ValueError("Expected an episode MCAP")
        run = source.parent.parent
    elif scope == "run" and source.is_dir() and source != root:
        run = source
    else:
        raise ValueError("Invalid deletion scope")
    manifest = json.loads((run / "manifest.json").read_text())
    if manifest.get("schema") not in SUPPORTED:
        raise ValueError("Not a Reward-Shaper run")
    if manifest.get("status") != "closed":
        raise RuntimeError("录制尚未关闭，请先关闭录制程序后刷新。")
    index = run / "episodes.jsonl"
    rows = [json.loads(line) for line in index.read_text().splitlines() if line.strip()] if index.exists() else []
    entry = None
    if scope == "episode":
        entry = next((row for row in rows if row["file"] == source.relative_to(run).as_posix()), None)
        if entry is None:
            raise ValueError("Episode is not in the run index")
        identifier(entry["episode_id"])
    trash = root / ".trash"
    if trash.is_symlink():
        raise ValueError("Invalid recycle directory")
    destination = trash / uuid4().hex
    destination.mkdir(parents=True)
    write_json(destination / "recovery.json", {"original_path": value, "scope": scope, "index_entry": entry,
        "results_path": (run / "results" / entry["episode_id"]).relative_to(root).as_posix() if entry else None})
    moved = destination / source.name
    source.rename(moved)
    if scope == "episode":
        results = run / "results" / entry["episode_id"]
        if results.exists() and (results.is_symlink() or not results.resolve().is_relative_to(run.resolve())):
            moved.rename(source)
            raise ValueError("Invalid associated results directory")
        results_moved = False
        temporary = index.with_suffix(".delete.tmp")
        try:
            if results.exists():
                results.rename(destination / "results")
                results_moved = True
            temporary.write_text("".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows if row != entry))
            temporary.replace(index)
        except OSError:
            if results_moved:
                (destination / "results").rename(results)
            moved.rename(source)
            temporary.unlink(missing_ok=True)
            raise
    return destination.relative_to(root).as_posix()
