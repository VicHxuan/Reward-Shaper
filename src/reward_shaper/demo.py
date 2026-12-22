"""Synthetic slalom captures for inspecting motion, rewards and GAE without a simulator."""
from __future__ import annotations

import math
from pathlib import Path

from .trajectory import TrajectoryRecorder

DT_NS = 20_000_000
GAMMA, GAE_LAMBDA = 0.99, 0.95
HEADS = {
    "task": {"reward_terms": ["progress", "outcome"], "weight": 1.0},
    "control": {"reward_terms": ["energy", "smoothness"], "weight": 1.0},
}
REWARDS = {
    "progress": {"label": "Progress", "group": "motion"},
    "energy": {"label": "Energy", "group": "control"},
    "smoothness": {"label": "Smoothness", "group": "control"},
    "outcome": {"label": "Outcome", "group": "task"},
}


def _world(x, y, z):
    """Rotate the course and all its tangent vectors around world Z."""
    return [(2*x - y) / math.sqrt(5), (x + 2*y) / math.sqrt(5), z]


def _scene():
    return {
        "primary": "robot",
        "entities": [
            {"id": "robot", "label": "Robot", "shape": "box", "color": "#006568",
             "size": [1.05, 0.54, 0.36], "orientation_available": True,
             "speed_signal": "speed", "velocity_signals": ["vx", "vy", "vz"],
             "acceleration_signals": ["ax", "ay", "az"]},
            {"id": "marker", "label": "Reference", "shape": "sphere", "color": "#bd5909",
             "size": [0.77] * 3, "orientation_available": False},
        ],
        "obstacles": [
            {"id": f"post_{i}", "shape": "cylinder", "position": _world(x, 0, 1.15),
             "radius": .52, "height": 2.3, "color": "#869db1"}
            for i, x in enumerate((-5.6, 0, 5.6))
        ],
        "pointclouds": [{"id": "banks", "file": "assets/banks.xyz", "point_size": .12}],
    }


def _write_cloud(run):
    """Two low, sampled banks leave the corridor clear. XYZRGB values are in metres and sRGB."""
    path = run.directory / run.scene["pointclouds"][0]["file"]
    path.parent.mkdir()
    with path.open("x", encoding="ascii") as output:
        for side in (-1, 1):
            for row in range(11):
                s = row / 10
                for column in range(133):
                    x = (column - 66) * .14
                    y = side * (3.55 + 1.55*s + .22*math.sin(.6*x + side))
                    z = .04 + math.sin(math.pi*s) * (.45 + .32*math.cos(.75*x + side))
                    r = 163 - round(50*z)
                    a, b, c = _world(x, y, z)
                    output.write(f"{a:.3f} {b:.3f} {c:.3f} {r} {r+21} {r+32}\n")


def _sample(p, rate, ripple, miss):
    # p is course progress. The analytic derivatives below use dp/dt = rate.
    a, b, c = 3*math.pi, 15*math.pi, 2*math.pi
    x = 16.8 * (p - .5)
    y = 2.65*math.sin(a*p) + ripple*math.sin(b*p) + miss*p**8
    z = 2.3 + .48*math.sin(c*p) - .34*math.cos(2*c*p)
    dy = 2.65*a*math.cos(a*p) + ripple*b*math.cos(b*p) + 8*miss*p**7
    dz = .48*c*math.cos(c*p) + .68*c*math.sin(2*c*p)
    ddy = -2.65*a*a*math.sin(a*p) - ripple*b*b*math.sin(b*p) + 56*miss*p**6
    ddz = -.48*c*c*math.sin(c*p) + 1.36*c*c*math.cos(2*c*p)
    velocity = _world(16.8 * rate, dy * rate, dz * rate)
    acceleration = _world(0, ddy * rate**2, ddz * rate**2)
    yaw = math.atan2(velocity[1], velocity[0])
    entities = {
        "robot": {"position": _world(x, y, z),
                  "orientation": [math.cos(yaw/2), 0, 0, math.sin(yaw/2)]},
        "marker": {"position": _world(9.4, 0, 1.96)},
    }
    signals = {"speed": math.hypot(*velocity), "height": z,
               **dict(zip(("vx", "vy", "vz"), velocity)),
               **dict(zip(("ax", "ay", "az"), acceleration))}
    # Dimensionless controls let a short test replay the identical spatial path.
    actions = {"forward": math.tanh(math.hypot(16.8, dy, dz) / 30),
               "turn": math.tanh(16.8 * ddy / (16.8**2 + dy**2) / 20)}
    return entities, signals, actions


def _estimates(rewards, progress, heads, terminal):
    """Synthetic linear critics, with explicit bootstrapping at a time limit."""
    streams = {}
    for name, spec in heads.items():
        # Task V(p)=1.6+0.4p, control V(p)=-0.4(1-p). Baseline uses their sum.
        intercept, slope = {"task": (1.6, .4), "control": (-.4, .4), "total": (1.2, .8)}[name]
        values = [intercept + slope*p for p in progress]
        if terminal:
            values[-1] = 0.
        following = 0.
        estimates = []
        for i in reversed(range(len(rewards))):
            reward = sum(rewards[i][key] for key in spec["reward_terms"])
            delta = reward + GAMMA * values[i+1] - values[i]
            following = delta + GAMMA * GAE_LAMBDA * following
            estimates.append({"value": values[i], "next_value": values[i+1], "advantage": following})
        streams[name] = estimates[::-1]
    return streams


def _episode(run, number, steps, smooth):
    reason = ("success", "failure", "time_limit")[number % 3]
    terminal = reason != "time_limit"
    end = 1. if terminal else .78
    rate = end / (steps * DT_NS / 1e9)
    progress = [end * i / steps for i in range(steps+1)]
    ripple = .045 if smooth else .18
    miss = 3.2 if reason == "failure" else 0.
    samples = [_sample(p, rate, ripple, miss) for p in progress]
    rewards = [
        {"progress": .025 * actions["forward"], "energy": -.008 * (.5 + actions["forward"]**2),
         "smoothness": -.01 * actions["turn"]**2, "outcome": 0.}
        for _, _, actions in samples[1:]
    ]
    rewards[-1]["outcome"] = {"success": 2., "failure": -2., "time_limit": 0.}[reason]
    config = {"gamma": GAMMA, "gae_lambda": GAE_LAMBDA, "normalization": "none", "boundaries_known": True}
    if smooth:
        config["heads"] = HEADS
    streams = _estimates(rewards, progress, config.get("heads", {"total": {"reward_terms": list(REWARDS)}}), terminal)
    ep = run.start_episode(f"episode_{number:03}", env_id=number, entities=samples[0][0], signals=samples[0][1],
                           metadata={"rollout": config, "course_fraction": end})
    for i, (poses, signals, actions) in enumerate(samples[1:]):
        last = i == steps - 1
        if smooth:
            heads = {key: stream[i] for key, stream in streams.items()}
            rl = {"heads": heads, "advantage": sum(HEADS[k]["weight"] * h["advantage"] for k, h in heads.items())}
        else:
            rl = streams["total"][i]
        # Evaluate both synthetic controls at the mean of an isotropic 2-D Gaussian.
        sigma = .20 + .08 * abs(actions["turn"])
        log_prob = -math.log(2 * math.pi * sigma**2)
        rl.update(bootstrap_mask=int(not (last and terminal)), trace_mask=int(not last),
                  log_prob=log_prob, entropy=1. - log_prob)
        ep.append(t_ns=(i+1) * DT_NS, entities=poses, signals=signals, actions=actions,
                  rewards=rewards[i], total_reward=sum(rewards[i].values()), rl=rl,
                  terminated=last and terminal, truncated=last and not terminal,
                  task_outcome=reason if last else None, events=[reason] if last else [])
    ep.finish(reason=reason)


def generate_demo(root: str | Path, *, episodes: int = 3, steps: int = 600) -> None:
    """Generate two independent synthetic runs. Outcomes cycle success, failure, timeout."""
    if episodes < 1 or steps < 1:
        raise ValueError("episodes and steps must be positive")
    root = Path(root)
    for name in ("baseline", "smooth"):
        if (root / name).exists():
            raise FileExistsError(root / name)
    signals = {"speed": {"label": "Speed", "unit": "m/s"}, "height": {"label": "Height", "unit": "m"}}
    for prefix, unit in (("v", "m/s"), ("a", "m/s²")):
        for axis in "xyz":
            signals[prefix + axis] = {"unit": unit, "frame": "world", "source": "synthetic"}
    for variant, label in enumerate(("Baseline · 合成示例", "Smooth motion · 合成示例")):
        with TrajectoryRecorder(root / ("baseline" if variant == 0 else "smooth"), scene=_scene(),
                                signals=signals, rewards=REWARDS, label=label,
                                metadata={"source": "synthetic", "variant": variant},
                                context={"dt_s": DT_NS / 1e9, "course": "synthetic_slalom",
                                         "policy": "Gaussian mean actions, std=0.2+0.08*abs(turn)"}) as run:
            _write_cloud(run)
            for number in range(episodes):
                _episode(run, number, steps, smooth=bool(variant))
