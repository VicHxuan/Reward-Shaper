"""Normalize legacy recordings and numeric arrays for the generic viewer."""
from copy import deepcopy


def present(episode):
    data = deepcopy(episode)
    h = data['header']
    if data['schema'] == 'reward-shaper/1':
        for entity in h['scene']['entities']:
            prefix = 'velocity' if entity['id'] == 'vehicle' else entity['id'] + '_velocity'
            entity.setdefault('velocity_signals', [prefix + '_' + a for a in 'xyz'])
        # Compatibility belongs here, never in a generic UI component.
        if h.get('run_metadata', {}).get('source') == 'pokrion':
            for entity in h['scene']['entities']:
                # Preserve the previous viewer's light-theme legacy palette.
                if entity.get('color') in ('#62dfc4', '#f5c477'):
                    entity['color'] = {'#62dfc4': '#007d83', '#f5c477': '#b35c18'}[entity['color']]
            for f in data['frames']:
                outcome = f['signals'].get('reward_terminal_outcome')
                if outcome is not None:
                    f['task_outcome'] = {1: '成功', -1: '失败', 0: '尚未判定'}.get(outcome, str(outcome))
    def flatten(value, name):
        if isinstance(value, list):
            for i, item in enumerate(value):
                yield from flatten(item, f'{name}[{i}]')
        else:
            yield name, value
    for f in data['frames']:
        for key, value in f.get('states', {}).items():
            definition = h.get('state_definitions', {}).get(key, {})
            for name, scalar in flatten(value, 'state.' + key):
                h['signal_definitions'][name] = {'label': name, 'unit': definition.get('unit', ''), 'group': 'state'}
                f['signals'][name] = scalar
    return data
