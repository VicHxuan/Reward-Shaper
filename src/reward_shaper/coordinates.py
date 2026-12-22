"""Convert source vectors and rotations to right-handed Z-up metres, body FLU, WXYZ.

A basis maps column vectors from a source frame into its canonical frame.
A body-to-world orientation therefore becomes B_world R_source B_body^T.
"""
from __future__ import annotations

import math
from .schema import vector

IDENTITY = ((1., 0., 0.), (0., 1., 0.), (0., 0., 1.))
_BASES = {
    'ENU': IDENTITY, 'RH_Z_UP': IDENTITY, 'FLU': IDENTITY,
    'NED': ((0., 1., 0.), (1., 0., 0.), (0., 0., -1.)),
    'FRD': ((1., 0., 0.), (0., -1., 0.), (0., 0., -1.)),
    'Y_UP': ((1., 0., 0.), (0., 0., -1.), (0., 1., 0.)),
}
_LENGTH = {'m': 1., 'meter': 1., 'cm': .01, 'mm': .001, 'km': 1000.}
_ANGLE = {'rad': 1., 'radian': 1., 'deg': math.pi / 180., 'degree': math.pi / 180.}


def _scale(table, unit):
    try:
        return table[unit]
    except KeyError:
        raise ValueError(f'Unsupported unit {unit!r}, expected one of {list(table)}') from None


def transpose(matrix):
    return tuple(zip(*matrix))


def transform(matrix, xyz, scale=1.):
    v = vector(xyz, 3)
    return [scale * sum(a * b for a, b in zip(row, v)) for row in matrix]


def multiply(a, b):
    return transpose(transform(a, col) for col in transpose(b))


def _rotation(rows):
    if not isinstance(rows, (list, tuple)) or len(rows) != 3:
        raise ValueError('Expected a 3x3 rotation matrix')
    a, b, c = matrix = [vector(row, 3) for row in rows]
    det = sum(a[i] * (b[i-2] * c[i-1] - b[i-1] * c[i-2]) for i in range(3))
    gram = multiply(matrix, transpose(matrix))
    if abs(det - 1.) > 1e-5 or any(
        abs(gram[i][j] - IDENTITY[i][j]) > 1e-5 for i in range(3) for j in range(3)
    ):
        raise ValueError('Expected a right-handed orthonormal rotation matrix')
    return matrix


def _basis(name):
    if not isinstance(name, str):
        return _rotation(name)
    try:
        return _BASES[name.upper().replace('-', '_')]
    except KeyError:
        raise ValueError(f'Unknown coordinate frame {name!r}') from None


def _from_quaternion(data, fmt):
    q = vector(data, 4)
    if fmt == 'xyzw':
        q = q[3:] + q[:3]
    norm = math.hypot(*q)
    if norm < 1e-12 or not math.isfinite(norm):
        raise ValueError('Invalid quaternion norm')
    w, x, y, z = (v / norm for v in q)
    return ((1-2*(y*y+z*z), 2*(x*y-w*z), 2*(x*z+w*y)),
            (2*(x*y+w*z), 1-2*(x*x+z*z), 2*(y*z-w*x)),
            (2*(x*z-w*y), 2*(y*z+w*x), 1-2*(x*x+y*y)))


def _to_quaternion(r):
    # Use the largest diagonal component to avoid loss of precision near pi.
    trace = sum(r[i][i] for i in range(3))
    if trace > 0:
        s = 2 * math.sqrt(1 + trace)
        q = [s/4, (r[2][1]-r[1][2])/s, (r[0][2]-r[2][0])/s, (r[1][0]-r[0][1])/s]
    else:
        i = max(range(3), key=lambda k: r[k][k])
        j, k = (i + 1) % 3, (i + 2) % 3
        s = 2 * math.sqrt(1 + r[i][i] - r[j][j] - r[k][k])
        q = [(r[k][j]-r[j][k])/s, 0., 0., 0.]
        q[i+1], q[j+1], q[k+1] = s/4, (r[i][j]+r[j][i])/s, (r[i][k]+r[k][i])/s
    norm = math.copysign(math.hypot(*q), q[0])
    return [v / norm for v in q]


class Coordinates:
    """The Euler input tuple is always [roll X, pitch Y, yaw Z]. Order controls composition."""

    def __init__(self, *, world_frame='ENU', body_frame='FLU', length_unit='m',
                 angle_unit='rad', orientation_format='wxyz', order='ZYX',
                 convention='intrinsic', direction='body_to_world'):
        self.world, self.body = _basis(world_frame), _basis(body_frame)
        self.length, self.angle = _scale(_LENGTH, length_unit), _scale(_ANGLE, angle_unit)
        self.fmt, self.order = orientation_format.lower(), order.upper()
        if self.fmt not in ('wxyz', 'xyzw', 'euler', 'rpy', 'matrix'):
            raise ValueError('orientation_format must be wxyz, xyzw, euler, rpy or matrix')
        if sorted(self.order) != list('XYZ') or convention not in ('intrinsic', 'extrinsic'):
            raise ValueError('Euler rotations require a permutation of XYZ and intrinsic or extrinsic convention')
        if direction not in ('world_to_body', 'body_to_world'):
            raise ValueError('Specify world_to_body or body_to_world direction')
        if convention == 'extrinsic':
            self.order = self.order[::-1]
        self.inverse = direction == 'world_to_body'

    def orientation(self, data):
        if self.fmt == 'matrix':
            r = _rotation(data)
        elif self.fmt in ('euler', 'rpy'):
            angles = vector(data, 3)
            r = IDENTITY
            for axis in self.order:
                i = 'XYZ'.index(axis)
                j, k = (i+1) % 3, (i+2) % 3
                theta = self.angle * angles[i]
                rotation = [list(row) for row in IDENTITY]
                rotation[j][j] = rotation[k][k] = math.cos(theta)
                rotation[j][k], rotation[k][j] = -math.sin(theta), math.sin(theta)
                r = multiply(r, rotation)
        else:
            r = _from_quaternion(data, self.fmt)
        if self.inverse:
            r = transpose(r)
        world_from_source_body = multiply(self.world, r)
        return _to_quaternion(multiply(world_from_source_body, transpose(self.body))), world_from_source_body
