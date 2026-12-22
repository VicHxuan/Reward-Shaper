"""Version-two trajectories: numeric state, optional scene, independent rewards."""
from .recording import RunRecorder
from .state import state_definitions, validate_state

V2 = 'reward-shaper/2'
SUPPORTED = ('reward-shaper/1', V2)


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
