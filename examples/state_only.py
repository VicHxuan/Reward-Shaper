"""Non-spatial reference adapter: scalar state and a history-dependent reward.

python examples/state_only.py --output recordings/state-only
"""
import argparse
import hashlib
import math
from pathlib import Path
from reward_shaper import TrajectoryRecorder
from reward_shaper.rewards import evaluate, save_profile


class PendulumReward:
    def describe(self):
        return {'id': 'pendulum.reward', 'version': '1', 'output': 'raw_terms',
                'implementation': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                'terms': {
                    'angle': {'requires': [{'path': 'states.angle', 'unit': 'rad'}]},
                    'action_change': {'requires': ['actions.torque', 'context.initial_torque']}}}

    def evaluate_episode(self, trajectory, profile):
        previous = trajectory['header']['config']['initial_torque']
        frames = []
        for f in trajectory['frames'][1:]:
            action = f['actions']['torque']
            frames.append({'terms': {'angle': f['states']['angle'] ** 2,
                                    'action_change': (action - previous) ** 2}})
            previous = action
        return {'frames': frames}


def generate(output):
    with TrajectoryRecorder(output, states={'angle': {'unit': 'rad'}, 'angular_velocity': {'unit': 'rad/s'}},
                            context={'initial_torque': 0.}, metadata={'source': 'reference_pendulum', 'synthetic': True},
                            label='Pendulum · state only') as run:
        angle, velocity = .8, 0.
        ep = run.start_episode('swing', env_id=0, states={'angle': angle, 'angular_velocity': velocity})
        for i in range(200):
            torque = -2 * angle - .4 * velocity
            velocity += .02 * (-math.sin(angle) + torque)
            angle += .02 * velocity
            ep.append(t_ns=(i+1)*20_000_000, actions={'torque': torque},
                      states={'angle': angle, 'angular_velocity': velocity}, truncated=i == 199)
        ep.finish(reason='time_limit')
    bag = Path(output)/'episodes/swing.mcap'
    for weight in (.1, 1.):
        p = {'schema': 'reward-shaper/reward-profile/1', 'id': 'smooth-' + str(weight),
             'label': f'动作变化权重 {weight}', 'mode': 'evaluate',
             'evaluator': {'id': 'pendulum.reward', 'version': '1', 'output': 'raw_terms'},
             'terms': [{'id': 'angle', 'weight': -1, 'label': '角度代价'},
                       {'id': 'action_change', 'weight': -weight, 'label': '动作变化'}],
             'provenance': {'source': 'reference_example'}}
        save_profile(output, p)
        evaluate(bag, p, PendulumReward())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    generate(parser.parse_args().output)
