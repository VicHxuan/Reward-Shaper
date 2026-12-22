"""Validation shared by the v2 writer and reader."""
from .schema import identifier, json_copy, scalar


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
