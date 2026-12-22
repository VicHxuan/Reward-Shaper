from __future__ import annotations
import argparse
import csv
import json
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description="Offline trajectory and reward inspection")
    commands = parser.add_subparsers(dest="command", required=True)
    demo = commands.add_parser("demo", help="Generate two synthetic demonstration runs")
    demo.add_argument("--output", type=Path, default=Path("recordings/demo"))
    demo.add_argument("--episodes", type=int, default=3)
    demo.add_argument("--steps", type=int, default=600)
    ingest = commands.add_parser("import", help="Convert CSV, NPY or NPZ arrays into an offline run")
    ingest.add_argument("source", type=Path)
    ingest.add_argument("--output", required=True, type=Path)
    ingest.add_argument("--mapping", type=Path, help="Project column mapping in YAML or JSON")
    ingest.add_argument("--episode-id", default="episode")
    ingest.add_argument("--dt", type=float, help="Sample period in seconds when timestamps are absent")
    serve = commands.add_parser("serve", help="Open the local viewer")
    serve.add_argument("root", type=Path)
    serve.add_argument("--evaluator", help="Opt into a trusted module:factory in a separate local process")
    serve.add_argument("--port", type=int, default=8765)
    inspect = commands.add_parser("inspect", help="Validate an MCAP and print its episode summary")
    inspect.add_argument("path", type=Path)
    reindex = commands.add_parser("reindex", help="Rebuild a run's episode index from MCAPs")
    reindex.add_argument("directory", type=Path)
    batch = commands.add_parser("batch", help="Execute an explicit JSON command-list plan sequentially")
    batch.add_argument("plan", type=Path)
    batch.add_argument("--output", type=Path, required=True)
    export = commands.add_parser("export-csv", help="Export exact transition values, without decimation")
    export.add_argument("path", type=Path)
    export.add_argument("output", type=Path)
    evaluate = commands.add_parser("evaluate", help="Compute a profile in the current project environment")
    evaluate.add_argument("path", type=Path)
    evaluate.add_argument("profile", type=Path)
    evaluate.add_argument("--key-only", action="store_true", help="Print only the result key for automation")
    evaluate.add_argument("--evaluator", help="Explicit trusted module:factory; never read from the profile")
    check = commands.add_parser("check-profile", help="Check required trajectory fields before computation")
    check.add_argument("path", type=Path)
    check.add_argument("profile", type=Path)
    check.add_argument("--evaluator")
    args = parser.parse_args()
    if args.command in ("evaluate", "check-profile"):
        from .rewards import load_profile, evaluate, capabilities, save_profile
        from .reading import read_episode
        evaluator = None
        if args.evaluator:
            import importlib
            module, sep, name = args.evaluator.partition(":")
            if not sep:
                parser.error("--evaluator requires module:factory")
            evaluator = getattr(importlib.import_module(module), name)()
        profile = load_profile(args.profile)
        if args.command == "check-profile":
            print(json.dumps(capabilities(read_episode(args.path), profile, evaluator)[0], ensure_ascii=False, indent=2))
        else:
            save_profile(args.path.parent.parent, profile)
            result = evaluate(args.path, profile, evaluator)
            print(result["key"] if args.key_only else json.dumps({"key": result["key"], "capabilities": result["capabilities"]}, ensure_ascii=False, indent=2))
        return
    if args.command == "import":
        from .importers import import_file
        print(import_file(args.source, args.output, args.mapping, dt=args.dt, episode_id=args.episode_id))
    elif args.command == "demo":
        from .demo import generate_demo
        generate_demo(args.output, episodes=args.episodes, steps=args.steps)
        print(args.output.resolve())
    elif args.command == "serve":
        import uvicorn
        from .server import create_app
        print(f"Reward-Shaper: http://127.0.0.1:{args.port}", flush=True)
        uvicorn.run(create_app(args.root, evaluator=args.evaluator), host="127.0.0.1", port=args.port)
    elif args.command == "inspect":
        from .reading import read_episode
        print(json.dumps(read_episode(args.path)["summary"], ensure_ascii=False, indent=2))
    elif args.command == "reindex":
        from .reading import rebuild_index
        print(f"Indexed {rebuild_index(args.directory)} episodes")
    elif args.command == "batch":
        from .batch import run_batch
        run_batch(args.plan, args.output)
    elif args.command == "export-csv":
        from .reading import read_episode
        data = read_episode(args.path)
        rows = []
        for frame in data["frames"][1:]:
            row = {"step": frame["step_index"], "time_s": frame["t_ns"]/1e9,
                   "total_reward": frame["total_reward"], "terminated": frame["terminated"],
                   "truncated": frame["truncated"], "events": ";".join(frame["events"])}
            for kind in ("rewards", "signals", "actions"):
                row.update({f"{kind}.{key}": value for key, value in (frame[kind] or {}).items()})
            for key, value in frame.get("rl", {}).items():
                if key == "heads":
                    for head, estimates in value.items():
                        row.update({f"rl.heads.{head}.{k}": v for k, v in estimates.items()})
                else:
                    row["rl." + key] = value
            for entity, pose in frame["entities"].items():
                row.update({f"{entity}.{axis}": v for axis, v in zip("xyz", pose["position"])})
            rows.append(row)
        fields = list(dict.fromkeys(key for row in rows for key in row))
        with args.output.open("x", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=fields)
            writer.writeheader()
            writer.writerows(rows)


if __name__ == "__main__":
    main()
