"""Sequential, explicit command-list jobs. No shell interpolation or GPU scheduler."""
import hashlib
import json
from pathlib import Path
import subprocess
from .recording import write_json
from .schema import identifier


def run_batch(plan_path: str | Path, output: str | Path) -> dict:
    plan_path, output = Path(plan_path).resolve(), Path(output).resolve()
    plan = json.loads(plan_path.read_text())
    jobs = plan["jobs"]
    if not isinstance(jobs, list) or not jobs:
        raise ValueError("Batch requires nonempty jobs")
    names = [identifier(job["name"]) for job in jobs]
    if len(set(names)) != len(names):
        raise ValueError("Batch job names must be unique")
    for job in jobs:
        command = job["command"]
        if not isinstance(command, list) or not command or not all(isinstance(x, str) and x for x in command):
            raise ValueError("Commands must be nonempty argument arrays")
        if not any("{output}" in x for x in command):
            raise ValueError("Each command must use {output} for its new recording directory")
    output.mkdir(parents=True, exist_ok=True)
    state_file = output / "batch-status.json"
    fingerprint = hashlib.sha256(plan_path.read_bytes()).hexdigest()
    state = json.loads(state_file.read_text()) if state_file.exists() else {"plan_sha256": fingerprint, "jobs": {}}
    if state["plan_sha256"] != fingerprint:
        raise ValueError("Output belongs to a different plan; choose a new output directory")
    for job in jobs:
        name = job["name"]
        if state["jobs"].get(name, {}).get("status") == "completed":
            continue
        destination = output / name
        if destination.exists():
            raise ValueError(f"Unfinished output exists for {name}; preserve it and choose a new batch directory")
        cwd = (plan_path.parent / job.get("cwd", ".")).resolve(strict=True)
        command = [part.replace("{output}", str(destination)) for part in job["command"]]
        state["jobs"][name] = {"status": "running"}
        write_json(state_file, state)
        print(f"[BATCH] {name}", flush=True)
        with (output / f"{name}.log").open("x") as log:
            result = subprocess.run(command, cwd=cwd, stdout=log, stderr=subprocess.STDOUT, check=False)
        from .catalog import catalog
        recorded = catalog(destination) if destination.is_dir() else {"runs": [], "errors": []}
        valid = bool(recorded["runs"]) and not recorded["errors"] and all(
            run.get("status") == "closed" for run in recorded["runs"])
        status = "completed" if result.returncode == 0 and valid else "failed"
        state["jobs"][name] = {"status": status, "returncode": result.returncode}
        write_json(state_file, state)
        if status == "failed":
            raise RuntimeError(f"Job {name} failed; see {output / (name + '.log')}")
    return state
