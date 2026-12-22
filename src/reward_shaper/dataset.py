"""Build portable trajectory runs from in-memory arrays, without a simulator."""
from __future__ import annotations

import math
from pathlib import Path, PurePosixPath
import shutil
import tempfile

from .coordinates import Coordinates, transform
from .schema import identifier, json_copy, scalar
from .trajectory import TrajectoryRecorder


def as_list(values, name, count=None):
    if hasattr(values, 'tolist'):
        values = values.tolist()
    if not isinstance(values, (tuple, list)):
        raise ValueError(f'{name} must be an array')
    if count is not None and len(values) != count:
        raise ValueError(f'{name} expected {count} samples, received {len(values)}')
    return list(values)


def _timestamps(count, time, dt, unit):
    if count < 2 or (time is None) == (dt is None):
        raise ValueError('Trajectories need at least two positions and exactly one of time or dt')
    seconds = {'s': 1_000_000_000, 'ms': 1_000_000, 'us': 1000, 'ns': 1}.get(unit)
    if seconds is None:
        raise ValueError('time_unit must be s, ms, us or ns')
    if time is not None:
        ticks = as_list(time, 'time', count)
        for value in ticks:
            scalar(value)
        # Subtract first, preserving nanosecond precision for integer epoch clocks.
        result = [round((t - ticks[0]) * seconds) for t in ticks]
    else:
        result = [round(k * scalar(dt) * seconds) for k in range(count)]
    if any(a >= b for a, b in zip(result, result[1:])):
        raise ValueError('Time must be strictly increasing at nanosecond resolution')
    return result


def _shape(value):
    if not isinstance(value, (list, tuple)):
        scalar(value)
        return []
    if not value:
        raise ValueError('Empty state dimension')
    return [len(value), *_shape(value[0])]


def _flags(values, name, n):
    if values is None:
        return [False] * n
    seq = as_list(values, name, n)
    if any(v not in (0, 1) for v in seq):
        raise ValueError(f'{name} must contain booleans or 0/1')
    return [bool(v) for v in seq]


def _estimates(seq):
    return [None if value is None else scalar(value) for value in seq]


def _critic(values, n):
    """Attach V(s_t) and V(s_t+1) to each transition, never to the initial frame."""
    data = {}
    if values.get('value') is not None:
        v = as_list(values['value'], 'value', n if values.get('next_value') is not None else n + 1)
        data['value'] = _estimates(v[:n])
        if values.get('next_value') is None:
            data['next_value'] = _estimates(v[1:])
    for name in ('next_value', 'advantage'):
        if values.get(name) is not None:
            data[name] = _estimates(as_list(values[name], name, n))
    return data


def _at(columns, index):
    return {key: col[index] for key, col in columns.items()}


class Episode:
    """One continuous capture with aligned N+1 sample points and N transitions."""

    def __init__(self, episode_id, env_id, metadata, reason, complete):
        self.id, self.env_id = identifier(episode_id), env_id
        self.metadata = json_copy(metadata or {})
        self.reason, self.complete = reason, complete
        self.times = None
        self.entities, self.poses = {}, {}
        self.signals, self.signal_defs = {}, {}
        self.states, self.state_defs = {}, {}
        self.terms, self.reward_defs = {}, {}
        self.actions, self.rl, self.heads = {}, {}, {}
        self.rollout = self.total = self.outcomes = self.events = None

    @property
    def n(self):
        if self.times is None:
            raise ValueError('Add an XYZ trajectory before attaching rollout data')
        return len(self.times) - 1

    def _signal(self, name, values, **definition):
        identifier(name)
        if name in self.signals:
            raise ValueError(f'Duplicate signal {name}')
        self.signals[name] = values
        self.signal_defs[name] = definition

    def _state(self, name, values, *, endpoints=False):
        identifier(name)
        if name in self.states:
            raise ValueError(f'Duplicate state {name}')
        seq = as_list(values, name, self.n if endpoints else self.n + 1)
        self.state_defs[name] = {'shape': _shape(seq[0])}
        self.states[name] = [None, *seq] if endpoints else seq

    def add_trajectory(self, entity='robot', *, position, time=None, dt=None, time_unit='s',
                       orientation=None, euler=None, orientation_format='wxyz', order='ZYX',
                       convention='intrinsic', direction='body_to_world', angle_unit='rad',
                       world_frame='ENU', body_frame='FLU', length_unit='m',
                       velocity=None, linear_velocity=None, angular_velocity=None,
                       acceleration=None, linear_acceleration=None, angular_acceleration=None,
                       velocity_frame='world', angular_velocity_frame='world',
                       acceleration_frame='world', angular_acceleration_frame='world',
                       channels=None, shape=None, size=None, color=None, label=None,
                       role=None, asset=None):
        """Positions and optional motion fields share a sample clock for all entities."""
        entity = identifier(entity)
        if entity in self.entities:
            raise ValueError(f'Duplicate entity {entity}')
        positions = as_list(position, 'position')
        count = len(positions)
        if self.times is None or time is not None or dt is not None:
            stamps = _timestamps(count, time, dt, time_unit)
            if self.times is not None and self.times != stamps:
                raise ValueError('All entities must use the same sample clock')
            self.times = stamps
        elif count != len(self.times):
            raise ValueError('Entity position count must match the shared sample clock')
        if euler is not None:
            if orientation is not None:
                raise ValueError('Supply either euler or orientation')
            orientation, orientation_format = euler, 'euler'
        if velocity is not None and linear_velocity is not None:
            raise ValueError('Supply either velocity or linear_velocity')
        if acceleration is not None and linear_acceleration is not None:
            raise ValueError('Supply either acceleration or linear_acceleration')
        coords = Coordinates(world_frame=world_frame, body_frame=body_frame, length_unit=length_unit,
                             angle_unit=angle_unit, orientation_format=orientation_format,
                             order=order, convention=convention, direction=direction)
        available = orientation is not None
        rotations = [coords.orientation(row) for row in as_list(orientation, 'orientation', count)] if available else []
        self.poses[entity] = [
            {'position': transform(coords.world, xyz, coords.length),
             'orientation': rotations[i][0] if available else [1., 0., 0., 0.]}
            for i, xyz in enumerate(positions)
        ]
        spec = {'id': entity, 'orientation_available': available,
                'shape': shape or ('box' if available else 'sphere'),
                'size': [0.25] * 3 if size is None else as_list(size, 'size', 3)}
        for key, value in (('label', label), ('asset', asset), ('color', color), ('role', role)):
            if value is not None:
                spec[key] = value
        fields = [
            ('velocity', velocity if velocity is not None else linear_velocity, velocity_frame, coords.length, 'm/s'),
            ('angular_velocity', angular_velocity, angular_velocity_frame, coords.angle, 'rad/s'),
            ('acceleration', acceleration if acceleration is not None else linear_acceleration, acceleration_frame, coords.length, 'm/s²'),
            ('angular_acceleration', angular_acceleration, angular_acceleration_frame, coords.angle, 'rad/s²'),
        ]
        for field, values, frame, scale, unit in fields:
            if values is None:
                continue
            if frame not in ('world', 'body') or (frame == 'body' and not available):
                raise ValueError(f'{field} requires world or body frame; body vectors require orientation')
            vectors = [transform(coords.world if frame == 'world' else rotations[i][1], v, scale)
                       for i, v in enumerate(as_list(values, field, count))]
            names = [f'{entity}_{field}_{axis}' for axis in 'xyz']
            for name, components in zip(names, zip(*vectors)):
                self._signal(name, components, unit=unit, frame='world', group=entity, source='measured')
            if field in ('velocity', 'acceleration'):
                spec[f'{field}_signals'] = names
            self._signal(f'{entity}_{field}_norm', [math.hypot(*v) for v in vectors],
                         unit=unit, group=entity, source='derived')
        for name, values in (channels or {}).items():
            self._signal(name, as_list(values, name, count), group=entity, source='measured')
        self.entities[entity] = spec
        return self

    def add_reward_terms(self, terms, *, definitions=None):
        """Terms are already weighted contributions, never multiplied again."""
        for key, seq in terms.items():
            identifier(key)
            if key in self.terms:
                raise ValueError(f'Duplicate reward term {key}')
            self.terms[key] = list(map(scalar, as_list(seq, key, self.n)))
            self.reward_defs[key] = (definitions or {}).get(key, {})
        return self

    def add_rollout(self, *, reward=None, action=None, value=None, next_value=None,
                    terminated=None, truncated=None, gamma=None, gae_lambda=None, advantage=None,
                    log_prob=None, entropy=None, bootstrap_mask=None, trace_mask=None,
                    value_heads=None, normalization='none', observation=None, extras=None,
                    events=None, task_outcome=None):
        if self.rollout is not None:
            raise ValueError('Attach one rollout per episode')
        n = self.n
        self.terminated = _flags(terminated, 'terminated', n)
        self.truncated = _flags(truncated, 'truncated', n)
        if any(self.terminated[:-1]) or any(self.truncated[:-1]):
            raise ValueError('Split input at each reset; transition after episode end')
        if normalization not in ('none', 'before_fusion', 'after_fusion'):
            raise ValueError('Unknown advantage normalization')
        config = {'normalization': normalization,
                  'boundaries_known': ((terminated is not None and truncated is not None)
                                       or (bootstrap_mask is not None and trace_mask is not None))}
        if reward is not None:
            self.total = list(map(scalar, as_list(reward, 'reward', n)))
        self.rl = _critic({'value': value, 'next_value': next_value, 'advantage': advantage}, n)
        for name, seq in (('log_prob', log_prob), ('entropy', entropy)):
            if seq is not None:
                self.rl[name] = _estimates(as_list(seq, name, n))
        for name, seq in (('bootstrap_mask', bootstrap_mask), ('trace_mask', trace_mask)):
            if seq is not None:
                self.rl[name] = list(map(int, _flags(seq, name, n)))
        if value_heads:
            config['heads'] = {}
            for key, head in value_heads.items():
                identifier(key)
                if set(head) - {'value', 'next_value', 'advantage', 'reward_terms', 'weight', 'gamma', 'gae_lambda'}:
                    raise ValueError(f'Unknown field in value head {key}')
                terms = as_list(head.get('reward_terms'), 'reward_terms')
                if not terms or len(set(terms)) != len(terms):
                    raise ValueError(f'Head {key} needs distinct reward terms')
                self.heads[key] = _critic(head, n)
                config['heads'][key] = {'reward_terms': [identifier(k) for k in terms],
                                        'weight': scalar(head.get('weight', 1.))}
                _discount(config['heads'][key], head.get('gamma'), head.get('gae_lambda'))
        _discount(config, gamma, gae_lambda)
        if action is not None:
            if isinstance(action, dict):
                self.actions = {identifier(k): as_list(arr, k, n) for k, arr in action.items()}
            else:
                rows = as_list(action, 'action', n)
                if isinstance(rows[0], (list, tuple)):
                    if not rows[0] or any(len(r) != len(rows[0]) for r in rows):
                        raise ValueError('Expected a fixed action dimension')
                    self.actions = {f'action_{j}': col for j, col in enumerate(zip(*rows))}
                else:
                    self.actions = {'action': rows}
        if observation is not None:
            self._state('observation', observation)
        for name, seq in (extras or {}).items():
            self._state(name, seq, endpoints=True)
        if task_outcome is not None:
            self.outcomes = as_list(task_outcome, 'task_outcome', n)
        if events is not None:
            self.events = as_list(events, 'events', n)
            if any(not isinstance(v, (list, tuple)) for v in self.events):
                raise ValueError('Each transition needs a list of event labels')
        self.rollout = config
        return self

    def _prepare(self):
        n = self.n
        if self.rollout is None:
            self.add_rollout()
        if self.total is not None and not self.terms:
            self.add_reward_terms({'agent_total': self.total})
        for key, head in self.rollout.get('heads', {}).items():
            if set(head['reward_terms']) - self.terms.keys():
                raise ValueError(f'Head {key} references unavailable reward terms')
        if self.terms and self.total is None:
            self.total = [math.fsum(items) for items in zip(*self.terms.values())]
        return n

    def _sample(self, index):
        return {'entities': _at(self.poses, index), 'signals': _at(self.signals, index),
                'states': {k: seq[index] for k, seq in self.states.items() if seq[index] is not None}}

    def _write(self, run):
        def estimates(fields, i):
            return {k: col[i] for k, col in fields.items() if col[i] is not None}

        ep = run.start_episode(self.id, env_id=self.env_id, **self._sample(0),
                               metadata={**self.metadata, 'rollout': self.rollout})
        for i in range(self.n):
            rl = estimates(self.rl, i)
            if self.heads:
                rl['heads'] = {key: estimates(head, i) for key, head in self.heads.items()}
            ep.append(t_ns=self.times[i+1], **self._sample(i+1), actions=_at(self.actions, i),
                      rewards=_at(self.terms, i) or None, total_reward=None if self.total is None else self.total[i],
                      terminated=self.terminated[i], truncated=self.truncated[i], rl=rl,
                      events=None if self.events is None else self.events[i],
                      task_outcome=None if self.outcomes is None else self.outcomes[i])
        ep.finish(reason=self.reason, complete=self.complete)


def _discount(config, gamma, gae_lambda):
    for name, value in (('gamma', gamma), ('gae_lambda', gae_lambda)):
        if value is not None:
            if not 0 <= scalar(value) <= 1:
                raise ValueError(f'{name} must be in [0, 1]')
            config[name] = value


def _copy_assets(scene, root, destination):
    resources = [item.get('asset') for group in ('entities', 'obstacles') for item in scene.get(group, [])]
    resources.extend(cloud.get('file') for cloud in scene.get('pointclouds', []))
    for name in set(resources) - {None}:
        rel = PurePosixPath(name)
        if rel.is_absolute() or '..' in rel.parts or not rel.parts or rel.parts[0] != 'assets':
            raise ValueError('Assets must be relative paths under assets/')
        src = (root / rel).resolve(strict=True)
        if not src.is_relative_to(root) or not src.is_file():
            raise ValueError('Asset outside asset_root or not a file')
        dst = destination / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)


class Dataset:
    """Collect compatible episodes, then publish one run in a new directory."""

    def __init__(self, directory, *, label=None, metadata=None, context=None, scene=None,
                 asset_root=None, reward_aggregation=None):
        self.directory = Path(directory)
        self.label = label or self.directory.name
        self.metadata, self.context = metadata or {}, context or {}
        self.scene = json_copy(scene or {})
        if 'entities' in self.scene:
            raise ValueError('Declare moving entities using add_trajectory')
        self.asset_root = Path(asset_root or '.').resolve()
        self.aggregation = reward_aggregation
        self.episodes = {}

    def create_episode(self, episode_id=None, *, env_id=0, metadata=None, reason='capture_stop', complete=True):
        key = episode_id if episode_id is not None else f'episode_{len(self.episodes):04d}'
        identifier(key)
        if key in self.episodes:
            raise ValueError(f'Duplicate episode ID {key}')
        ep = Episode(key, env_id, metadata, reason, complete)
        self.episodes[key] = ep
        return ep

    def save(self):
        if not self.episodes:
            raise ValueError('Dataset has no episodes')
        if self.directory.exists():
            raise FileExistsError(self.directory)
        first = next(iter(self.episodes.values()))
        for ep in self.episodes.values():
            if (self.aggregation or {}).get('kind') == 'project' and ep.terms and ep.total is None:
                raise ValueError('Project aggregation requires the actual total reward')
            ep._prepare()
            if any(getattr(ep, field) != getattr(first, field)
                   for field in ('entities', 'signal_defs', 'state_defs', 'reward_defs')):
                raise ValueError('Episodes in one run must declare the same entities, signals, states and rewards')
        primary = next((key for key, spec in first.entities.items() if spec.get('role') != 'obstacle'),
                       next(iter(first.entities)))
        scene = {'primary': primary, **self.scene, 'entities': list(first.entities.values())}
        self.directory.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=self.directory.parent, prefix='.dataset-') as folder:
            tmp = Path(folder) / 'run'
            with TrajectoryRecorder(tmp, scene=scene, signals=first.signal_defs, states=first.state_defs,
                                    rewards=first.reward_defs, context=self.context, metadata=self.metadata,
                                    label=self.label, reward_aggregation=self.aggregation) as run:
                _copy_assets(scene, self.asset_root, tmp)
                for ep in self.episodes.values():
                    ep._write(run)
            tmp.rename(self.directory)
        return self.directory
