"""Optional v2 rollout fields. Missing estimates are distinct from zero."""
from .schema import identifier, scalar

_CRITIC = {'value', 'next_value', 'advantage'}
_MASKS = {'bootstrap_mask', 'trace_mask'}


def validate_rollout(config, rewards):
    if config is None:
        return
    if not isinstance(config, dict) or not isinstance(config.get("heads", {}), dict):
        raise ValueError('rollout and rollout.heads must be objects')
    if config.get('normalization', 'none') not in ('none', 'before_fusion', 'after_fusion'):
        raise ValueError('Invalid normalization')
    if type(config.get('boundaries_known', True)) is not bool:
        raise ValueError('boundaries_known must be a boolean')
    for name, head in config.get('heads', {}).items():
        identifier(name)
        if not isinstance(head, dict):
            raise ValueError('Invalid critic head')
        scalar(head.get('weight', 1))
        terms = head.get('reward_terms')
        if (not isinstance(terms, list) or not terms or any(identifier(k) not in rewards for k in terms)
                or len(set(terms)) != len(terms)):
            raise ValueError('Each head needs distinct, declared reward_terms')
    for entry in (config, *config.get('heads', {}).values()):
        for key in ('gamma', 'gae_lambda'):
            if key in entry and not 0 <= scalar(entry[key]) <= 1:
                raise ValueError(f'{key} must be in [0,1]')


def validate_rl(rl, config):
    if not isinstance(rl, dict) or set(rl) - _CRITIC - _MASKS - {'log_prob', 'entropy', 'heads'}:
        raise ValueError('Invalid transition rl fields')
    for key, value in rl.items():
        if key == 'heads':
            if not isinstance(value, dict) or set(value) - (config or {}).get('heads', {}).keys():
                raise ValueError('Undeclared critic head')
            for head in value.values():
                if not isinstance(head, dict) or set(head) - _CRITIC:
                    raise ValueError('Invalid critic estimate')
                for estimate in head.values():
                    scalar(estimate)
        elif key in _MASKS:
            if scalar(value) not in (0, 1):
                raise ValueError('Masks must be 0 or 1')
        else:
            scalar(value)
