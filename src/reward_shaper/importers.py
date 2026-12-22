"""Declarative CSV, NPY/NPZ and dictionary adapters. Mappings contain data, never Python."""
from __future__ import annotations

import csv
from pathlib import Path

import yaml
from .dataset import Dataset, as_list

_RL_FIELDS = ('reward', 'value', 'next_value', 'action', 'advantage', 'terminated',
              'truncated', 'log_prob', 'entropy', 'bootstrap_mask', 'trace_mask',
              'observation', 'events', 'task_outcome')


def _column(columns, spec):
    if isinstance(spec, dict):
        spec = spec['source']
    if isinstance(spec, (list, tuple)):
        if not spec:
            raise ValueError('Empty source list')
        return [list(row) for row in zip(*(_column(columns, item) for item in spec), strict=True)]
    if not isinstance(spec, str):
        raise ValueError('Source must be a column name or a list of column names')
    # A literal CSV key has priority over a nested mapping path.
    if spec in columns:
        value = columns[spec]
    else:
        value = columns
        for part in spec.split('.'):
            if not isinstance(value, dict) or part not in value:
                raise ValueError(f'Missing source field {spec!r}')
            value = value[part]
    return as_list(value, spec)


def _auto(columns):
    entity = {'id': 'robot', 'position': 'position' if 'position' in columns else ['x', 'y', 'z']}
    if 'orientation' in columns:
        entity['orientation'] = 'orientation'
    elif all(k in columns for k in ('qw', 'qx', 'qy', 'qz')):
        entity['orientation'] = ['qw', 'qx', 'qy', 'qz']
    elif all(k in columns for k in ('roll', 'pitch', 'yaw')):
        entity['euler'] = ['roll', 'pitch', 'yaw']
    if 'velocity' in columns:
        entity['velocity'] = 'velocity'
    elif all(k in columns for k in ('vx', 'vy', 'vz')):
        entity['velocity'] = ['vx', 'vy', 'vz']
    return {'entities': [entity], 'rl': {k: k for k in _RL_FIELDS if k in columns},
            'reward_terms': {k[7:]: k for k in columns if k.startswith('reward.')}}


def _pose_args(columns, row):
    config = dict(row)
    config['entity'] = config.pop('id')
    for field in ('position', 'orientation', 'euler', 'velocity', 'linear_velocity',
                  'angular_velocity', 'acceleration', 'linear_acceleration', 'angular_acceleration'):
        if field not in config:
            continue
        binding = config[field]
        config[field] = _column(columns, binding)
        if not isinstance(binding, dict):
            continue
        options = dict(binding)
        del options['source']
        if field == 'position':
            names = {'frame': 'world_frame', 'unit': 'length_unit'}
        elif field in ('orientation', 'euler'):
            names = {'format': 'orientation_format', 'unit': 'angle_unit', 'order': 'order',
                     'convention': 'convention', 'direction': 'direction'}
        else:
            names = {'frame': field.removeprefix('linear_') + '_frame'}
        for key, value in options.items():
            if key not in names:
                raise ValueError(f'Unknown {field} option {key!r}')
            config[names[key]] = value
    if 'channels' in config:
        config['channels'] = {key: _column(columns, spec) for key, spec in config['channels'].items()}
    return config


def import_arrays(columns, output, mapping=None, *, dt=None, episode_id='episode', asset_root=None):
    """Apply a declarative mapping to a dictionary of arrays and publish one episode."""
    if mapping is None:
        mapping = _auto(columns)
    if not isinstance(mapping, dict):
        raise ValueError('Expected a mapping object')
    allowed = {'project', 'label', 'time', 'entities', 'rl', 'reward_terms', 'scene', 'context', 'metadata',
               'alignment', 'reward_aggregation', 'reason', 'complete', 'env_id', 'value_heads'}
    if unknown := set(mapping) - allowed:
        raise ValueError(f'Unknown mapping keys: {sorted(unknown)}')
    alignment = mapping.get('alignment', 'end')
    if alignment not in ('start', 'end'):
        raise ValueError('Alignment must be start or end')
    timing = mapping.get('time', {})
    if isinstance(timing, str):
        timing = {'source': timing}
    if not isinstance(timing, dict) or set(timing) - {'source', 'dt', 'unit'}:
        raise ValueError('Time mapping expects source or dt and optional unit')
    if dt is not None and timing:
        raise ValueError('Choose either --dt (seconds) or a time mapping')
    dt = timing.get('dt', dt)
    if dt is not None and 'source' in timing:
        raise ValueError('Time mapping must choose either source or dt')
    time = _column(columns, timing.get('source', 'time')) if dt is None else None
    ds = Dataset(output, label=mapping.get('label'),
                 metadata={'source': mapping.get('project', 'arrays'), **mapping.get('metadata', {})},
                 context=mapping.get('context'), scene=mapping.get('scene'), asset_root=asset_root,
                 reward_aggregation=mapping.get('reward_aggregation'))
    ep = ds.create_episode(episode_id, env_id=mapping.get('env_id', 0),
                           reason=mapping.get('reason', 'capture_stop'), complete=mapping.get('complete', True))
    for entity in mapping.get('entities', []):
        ep.add_trajectory(**_pose_args(columns, entity), time=time, dt=dt, time_unit=timing.get('unit', 's'))

    def transitions(spec):
        data = _column(columns, spec)
        if len(data) == ep.n + 1:
            return data[1:] if alignment == 'end' else data[:-1]
        return data

    def critic_values(spec):
        # A contiguous V sequence has N+1 state samples. Explicit V and V' are transition pairs.
        result = dict(spec)
        for field in ('value', 'next_value', 'advantage'):
            if field in spec:
                result[field] = (_column(columns, spec[field]) if field == 'value' and 'next_value' not in spec
                                 else transitions(spec[field]))
        return result

    rl = critic_values(mapping.get('rl', {}))
    for field in set(rl) & set(_RL_FIELDS) - {'value', 'next_value', 'advantage'}:
        if field == 'observation':
            rl[field] = _column(columns, rl[field])
        elif field == 'action' and isinstance(rl[field], dict) and 'source' not in rl[field]:
            rl[field] = {k: transitions(v) for k, v in rl[field].items()}
        elif field == 'events':
            rl[field] = [v if isinstance(v, list) else [v] if v else [] for v in transitions(rl[field])]
        else:
            rl[field] = transitions(rl[field])
    if 'extras' in rl:
        rl['extras'] = {k: transitions(v) for k, v in rl['extras'].items()}
    if 'value_heads' in mapping:
        if 'value_heads' in rl:
            raise ValueError('Declare value_heads only once')
        rl['value_heads'] = mapping['value_heads']
    if 'value_heads' in rl:
        heads = rl['value_heads']
        if isinstance(heads, list):
            group = {}
            for head in heads:
                h = dict(head)
                key = h.pop('id')
                if key in group:
                    raise ValueError(f'Duplicate value head {key}')
                group[key] = h
            heads = group
        rl['value_heads'] = {key: critic_values(head) for key, head in heads.items()}
    ep.add_rollout(**rl)
    terms = mapping.get('reward_terms', {})
    ep.add_reward_terms({k: transitions(v) for k, v in terms.items()},
                        definitions={k: {field: value for field, value in v.items() if field != 'source'}
                                     for k, v in terms.items() if isinstance(v, dict)})
    return ds.save()


def _cell(value):
    value = value.strip()
    if not value:
        return None
    if value.lower() in ('true', 'false'):
        return value.lower() == 'true'
    try:
        return int(value)
    except ValueError:
        try:
            return float(value)
        except ValueError:
            return value


def _csv(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.reader(stream)
        names = next(reader, [])
        if not names or any(not n for n in names) or len(set(names)) != len(names):
            raise ValueError('CSV requires a header with unique nonempty names')
        columns = {k: [] for k in names}
        for row in reader:
            if row:
                for key, value in zip(names, row, strict=True):
                    columns[key].append(_cell(value))
        return columns


def import_file(source, output, mapping=None, *, dt=None, episode_id='episode'):
    """Import a CSV or non-pickled NPY/NPZ. Resolve assets relative to the mapping or source."""
    path = Path(source)
    asset_root = path.parent
    if isinstance(mapping, (str, Path)):
        config = Path(mapping)
        asset_root = config.parent
        mapping = yaml.safe_load(config.read_text(encoding='utf-8'))
        if not isinstance(mapping, dict):
            raise ValueError('Expected a YAML or JSON mapping')
    if path.suffix.lower() == '.csv':
        columns = _csv(path)
    elif path.suffix.lower() in ('.npy', '.npz'):
        try:
            import numpy as np
        except ImportError:
            raise ImportError('NumPy files need the optional reward-shaper[numpy] extra') from None
        if path.suffix.lower() == '.npz':
            with np.load(path, allow_pickle=False) as archive:
                columns = {name: archive[name] for name in archive.files}
        else:
            data = np.load(path, allow_pickle=False)
            if data.dtype.names:
                columns = {key: data[key] for key in data.dtype.names}
            elif data.ndim == 2 and data.shape[1] in (3, 4):
                columns = {'position': data[:, -3:]}
                if data.shape[1] == 4:
                    columns['time'] = data[:, 0]
            else:
                raise ValueError('NPY requires named fields or [N,3] XYZ / [N,4] time+XYZ')
    else:
        raise ValueError('Expected a CSV, NPY or NPZ file')
    return import_arrays(columns, output, mapping, dt=dt, episode_id=episode_id, asset_root=asset_root)
