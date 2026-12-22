"""Synthetic motion example, intentionally independent of any training project."""
import math
from pathlib import Path
from .recording import RunRecorder


def generate_demo(root: str | Path, *, episodes: int = 3, steps: int = 600) -> None:
    if episodes < 1 or steps < 1:
        raise ValueError("episodes and steps must be positive")
    root = Path(root)
    for variant, label in enumerate(("Baseline · 合成示例", "Smooth motion · 合成示例")):
        scene = {"entities": [
            {"id": "robot", "label": "Robot", "shape": "drone", "size": [1.2, 1.2, 0.3], "color": "#62dfc4"},
            {"id": "marker", "label": "Reference", "shape": "sphere", "size": [0.65, 0.65, 0.65], "color": "#ffc873"},
        ]}
        rewards = {
            "progress": {"label": "Progress", "group": "motion"},
            "energy": {"label": "Energy", "group": "control"},
            "smoothness": {"label": "Smoothness", "group": "control"},
            "outcome": {"label": "Outcome", "group": "task"},
        }
        signals = {"speed": {"label": "Speed", "unit": "m/s"}, "height": {"label": "Height", "unit": "m"}}
        def pose(t, phase):
            theta = t * 0.45 + phase
            q = [math.cos((theta + math.pi/2)/2), 0, 0, math.sin((theta + math.pi/2)/2)]
            return {"robot": {"position": [8*math.cos(theta), 8*math.sin(theta), 3+math.sin(t*0.7)], "orientation": q},
                    "marker": {"position": [0, 0, 3], "orientation": [1, 0, 0, 0]}}
        with RunRecorder(root / ("baseline" if variant == 0 else "smooth"), scene=scene, rewards=rewards,
                         signals=signals, metadata={"source": "synthetic", "variant": variant},
                         config={"dt_s": 0.02}, label=label) as run:
            for number in range(episodes):
                phase = number * 0.4
                ep = run.start_episode(f"episode_{number:03}", env_id=number,
                                       entities=pose(0, phase), signals={"speed": 3.6, "height": 3})
                for step in range(1, steps+1):
                    t = step * 0.02
                    components = {"progress": .02*(1+0.5*math.sin(t)),
                                  "energy": -.008*(1+0.3*math.cos(t*2)),
                                  "smoothness": -.004*(1+variant*-0.65)*(math.sin(t*4)**2),
                                  "outcome": 2.0 if step == steps else 0.0}
                    ep.append(t_ns=step*20_000_000, entities=pose(t, phase), rewards=components,
                              total_reward=sum(components.values()), signals={"speed": 3.6, "height": 3+math.sin(t*.7)},
                              actions={"forward": .45, "turn": .3*math.sin(t)}, truncated=step == steps,
                              events=["time_limit"] if step == steps else [])
                ep.finish(reason="time_limit")
