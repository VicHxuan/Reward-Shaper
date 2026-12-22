"""Version-two trajectories: numeric state, optional scene, independent rewards."""
from .recording import RunRecorder
from .schema import json_copy, scalar, identifier

V2 = 'reward-shaper/2'
SUPPORTED = ('reward-shaper/1', V2)


def validate_state(values, definitions):
    if not isinstance(values, dict) or set(values) - set(definitions):
        raise ValueError('Undeclared state field')
    def check(value, shape):
        if not shape:
            return scalar(value)
        if not isinstance(value, list) or len(value) != shape[0]:
            raise ValueError('State shape mismatch')
        return [check(v, shape[1:]) for v in value]
    return {k: check(v, definitions[k].get('shape', [])) for k, v in values.items()}


def state_definitions(values):
    values = json_copy(values)
    if not isinstance(values, dict):
        raise ValueError('State definitions must be an object')
    for k, d in values.items():
        identifier(k)
        if not isinstance(d, dict):
            raise ValueError('State field definitions must be objects')
        shape = d.get('shape', [])
        if not isinstance(shape, list) or any(type(v) is not int or v <= 0 for v in shape):
            raise ValueError('State shape must be positive integer dimensions')
    return values


class TrajectoryRecorder(RunRecorder):
    """Write v2; RunRecorder remains the compatible v1 writer.

    states may contain finite scalars and fixed-shape numeric arrays. Missing
    fields remain absent. scene=None supports non-spatial environments.
    """
    def __init__(self, directory, *, states=None, scene=None, rewards=None,
                 signals=None, context=None, metadata=None, label=None, reward_aggregation=None):
        super().__init__(directory, scene=scene or {'entities': []}, rewards=rewards or {},
                         signals=signals, metadata=metadata, config=context, label=label,
                         schema=V2, reward_aggregation=reward_aggregation, state_definitions=state_definitions(states or {}))
