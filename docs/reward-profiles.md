# Reward profiles and offline evaluation

A profile is JSON or safe YAML data. No Python import or command from a profile is executed. Projects explicitly supply their Evaluator in their own environment. The default viewer computes declarative profiles locally and keeps project-specific requests pending.

## Use

```bash
reward-shaper check-profile run/episodes/episode.mcap candidate.yaml \
  --evaluator my_project.reward_adapter:Evaluator
reward-shaper evaluate run/episodes/episode.mcap candidate.yaml \
  --evaluator my_project.reward_adapter:Evaluator
reward-shaper serve run
```

The `module:factory` is an explicitly trusted CLI argument. It must construct an object with `describe()` and `evaluate_episode(trajectory, profile)`. For `recorded`, `scale` or `reweight` profiles without evaluated terms, omit it. Python callers can pass an Evaluator instance to `reward_shaper.rewards.evaluate` directly.

Evaluate requires a standard run/episodes bag; standalone files must first be imported into a run. It stores the profile in the run and a content-addressed result in `results/<episode>/`. Profile IDs are immutable: use a new ID for a revision. Presentation-only revisions share a computation cache. Refresh the viewer, select the A configuration and optionally compare the same trajectory using B. Configurations with no matching result are marked pending; compute them in the project environment first.

## Profile

```yaml
schema: reward-shaper/reward-profile/1
id: candidate-a
label: Candidate A
mode: evaluate
evaluator:
  id: navigation.reward
  version: "1"
  output: raw_terms
parameters:
  distance_scale_m: 10
terms:
  - id: progress
    weight: 1
    label: Progress
    color: "#007d83"
  - id: action_change
    weight: -0.05
    time_basis: per_transition
provenance:
  source: explicit_local
display:
  visible_terms: [progress, action_change]
  trajectory_color: progress
```

Term IDs are stable identifiers. Optional `source` selects a differently named evaluator/recorded term. Each term defaults to the profile's `mode`; a term's own `mode` may combine recorded, reweighted and evaluated terms on the same transition.

- **recorded:** read the actual weighted contribution. Weight must be 1 and time basis per-transition.
- **scale** multiplies a recorded, weighted contribution by a dimensionless factor. It uses per-transition timing and requires additive recorded totals. The engine never infers raw measurements in this mode.
- **reweight:** supply `raw_source: signals.some_scalar` or `states.some_scalar`, then `weight`. Alternatively declare `linear: true` and nonzero `original_weight` to recover a raw quantity from a recorded contribution. This declaration is an adapter responsibility; do not use it for clipped/noninvertible values. Zero original weights are rejected.
- **evaluate:** the supplied Evaluator's identity/version/output must match. `raw_terms` are multiplied once by weight; `time_basis: rate` also multiplies once by actual transition duration. `weighted_contributions` prohibit applying weight/dt again.

Default `aggregation: sum` totals the configured terms, distinct from the unmodified environment total. For nonlinear processing use `aggregation: evaluator`; `describe()` must provide `aggregation_version`, and each returned frame must include the actual `total`. Unknown or missing required terms make the complete total unavailable; `known_sum` and coverage remain available. An empty initial frame has no reward.

A display filter never changes total. The stacked chart's filtered net is the visible sum. Changing labels/colors/order/visibility does not invalidate computation. UI exports reflect the selected configuration; original rewards and return remain available in the analysis payload.

## Evaluator contract

`describe()` returns JSON-compatible data:

```python
{
    "id": "navigation.reward",
    "version": "1",
    "output": "raw_terms",
    "implementation": "sha256-of-code-and-relevant-dependencies",
    "terms": {
        "progress": {"requires": [
            {"path": "states.position", "shape": [3], "unit": "m", "frame": "world", "initial": True},
            "context.goal",
        ]},
    },
}
```

Requirements accept `states.*`, `signals.*`, `actions.*` or `context.*`. A dictionary requirement may assert shape/unit/frame against field definitions and require the initial sample. By default it checks transition endpoints. Missing required data disables the dependent term and reports why; a partial known sum is never promoted to a full total.

`evaluate_episode(trajectory, profile)` returns one frame per transition:

```python
{"frames": [
    {"terms": {"progress": 0.2}, "events": [], "task_outcome": None},
], "diagnostics": []}
```

Only available evaluated terms are requested. The evaluator receives the normalized computational profile; presentation fields such as profile ID/label/display and term labels/colors are omitted, so they cannot silently influence a shared cache. Each call starts its own history from recorded initial state/context and processes the full episode in order. Do not reuse mutable accumulator state across calls, episodes or environments. Do not advance the live environment or its RNG. Missing numerical results use null, never NaN or fabricated zero. The engine validates length and binds each result to its original step/time.

An Evaluator implementation fingerprint covers formula code, relevant dependencies, and any external computational inputs. Project configuration required by the reward belongs in bag context or profile parameters. Cache identity also includes the entire bag hash, normalized computational profile, capability declaration and engine implementation. If reward evaluation is stochastic, explicitly capture its seed/state and declare deterministic replay conditions.

Use `examples/state_only.py` for a complete, simulator-free example with an action-history reward.

## Scope of a candidate result

A new profile evaluates the fixed actions/states already in the bag. It cannot predict how a retrained policy would act or extend the trajectory after capture ends. Candidate task outcomes/events are displayed separately from original outcomes. If changing termination logic, the project Evaluator must explicitly define any resulting calculation mask and retain original recorded events.

## Editing and sharing

Open the weight editor (调权) on a recording. Changing a multiplier previews a new additive total and all dependent rollout curves in A. A previously saved multiplier is always applied to the original paid contribution. The editor can also load an existing profile JSON. Here is a complete two-term example.

```json
{
  "schema": "reward-shaper/reward-profile/1",
  "id": "effort-x2",
  "mode": "scale",
  "terms": [
    {"id": "progress", "weight": 1},
    {"id": "effort", "weight": 2}
  ]
}
```

Save to a new ID for one episode or all indexed episodes of a closed run. With a project-specific profile selected, numerical entries under `parameters` can be edited. By default the viewer only registers these requests. Use the CLI to compute them, or opt in to a specific trusted factory when starting the viewer inside the project environment.

```bash
reward-shaper serve recordings --evaluator my_project.reward_adapter:Evaluator
```

When explicitly enabled, each project evaluation runs in a local subprocess of the same Python environment, with a 180 second timeout per episode. Use trusted inputs and code. Process separation is not a security sandbox. Batch results are published per episode. If a later evaluation fails, finished results remain and the same revision can be retried. Statistics require the same computational profile, evaluator and engine identity on every included episode. Incomplete recordings and missing results are reported separately. Candidate summaries retain `original_return` and `original_reward_sums` alongside the selected totals.
