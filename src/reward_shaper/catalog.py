"""Small run index; episode samples are loaded only on selection."""
import json
from pathlib import Path
from .trajectory import SUPPORTED


def catalog(root: Path) -> dict:
    runs, errors = [], []
    for manifest in sorted(root.rglob("manifest.json")):
        if ".trash" in manifest.relative_to(root).parts:
            continue
        try:
            data = json.loads(manifest.read_text())
            if data.get("schema") not in SUPPORTED:
                continue
            directory = manifest.parent
            index = directory / "episodes.jsonl"
            episodes = [json.loads(line) for line in index.read_text().splitlines() if line.strip()] if index.exists() else []
            for row in episodes:
                row["path"] = (directory / row["file"]).relative_to(root).as_posix()
            runs.append({**data, "id": directory.relative_to(root).as_posix(), "episodes": episodes})
        except (ValueError, OSError, KeyError) as exc:
            errors.append({"path": manifest.relative_to(root).as_posix(), "error": str(exc)})
    return {"runs": runs, "errors": errors}
