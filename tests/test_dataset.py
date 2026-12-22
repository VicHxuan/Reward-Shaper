import math

import pytest

from reward_shaper import read_episode
from reward_shaper.coordinates import Coordinates
from reward_shaper.dataset import Dataset
from reward_shaper.importers import import_arrays, import_file


def load(run, key='episode'):
    return read_episode(run / 'episodes' / f'{key}.mcap')


def test_minimal_xyz_with_absolute_clock_and_no_fake_measurements(tmp_path):
    ds = Dataset(tmp_path / 'minimal')
    ep = ds.create_episode('first')
    epoch = 1_700_000_000_000_000_000
    ep.add_trajectory('tool', position=[[0, 1, 2], [1, 1, 2], [1, 1, 2]],
                      time=[epoch, epoch+20, epoch+57], time_unit='ns')
    data = load(ds.save(), 'first')
    header, frames = data['header'], data['frames']
    assert header['scene']['primary'] == 'tool'
    assert header['scene']['entities'][0]['orientation_available'] is False
    assert not header['metadata']['rollout']['boundaries_known']
    assert [f['t_ns'] for f in frames] == [0, 20, 57]
    assert frames[-1]['rewards'] is None and frames[-1]['signals'] == {}
    assert not data['summary']['reward_sums']
    with pytest.raises(FileExistsError):
        ds.save()


def test_multiple_entities_two_clocks_and_pre_reset_endpoint(tmp_path):
    ds = Dataset(tmp_path/'my-run')
    ep = ds.create_episode('episode')
    ep.add_trajectory('obstacle', role='obstacle', shape='cylinder', size=[1, 1, 2],
                      position=[[1, 0, 0]] * 3, dt=.02)
    ep.add_trajectory('arm', position=[[0, 0, 1], [1, 0, 1], [2, 0, 1]],
                      euler=[[0, 0, 90]] * 3, angle_unit='degree', velocity_frame='body',
                      velocity=[[1, 0, 0]] * 3, acceleration=[[0, 2, 0]] * 3, channels={'effort': [0, 1, 2]})
    ep.add_rollout(action=[[.1, .2], [.3, .4]], observation=[[1, 2], [3, 4], [5, 6]],
                   reward=[1, 3], value=[1.5, 2.5, 4.5], gamma=.91, gae_lambda=.8,
                   terminated=[False, False], truncated=[False, True],
                   bootstrap_mask=[1, 1], trace_mask=[1, 0], extras={'std': [[.1], [.2]]},
                   events=[[], ['timeout']], task_outcome=[None, 'timeout'])
    data = load(ds.save())
    assert data['header']['metadata']['rollout']['boundaries_known']
    assert data['header']['scene']['primary'] == 'arm'
    signals = data['header']['scene']['entities'][1]['velocity_signals']
    a, b, c = data['frames']
    acceleration = data['header']['scene']['entities'][1]['acceleration_signals']
    assert [c['signals'][k] for k in acceleration] == [0, 2, 0]
    assert [c['signals'][k] for k in signals] == pytest.approx([0, 1, 0])
    assert a['states'] == {'observation': [1, 2]}
    assert b['states']['std'] == [.1]
    assert c['actions'] == {'action_0': .3, 'action_1': .4}
    assert c['rewards'] == {'agent_total': 3.0}
    assert c['rl'] == {'value': 2.5, 'next_value': 4.5, 'bootstrap_mask': 1, 'trace_mask': 0}
    assert c['truncated'] and c['task_outcome'] == 'timeout'
    assert c['events'] == ['timeout']


def test_ned_frd_and_xyzw_apply_to_body_and_world(tmp_path):
    ds = Dataset(tmp_path / 'convert')
    ep = ds.create_episode('episode')
    ep.add_trajectory(position=[[100, 200, -300]] * 2, dt=10, time_unit='ms',
                      orientation=[[0, 0, 0, 1]] * 2, orientation_format='xyzw',
                      world_frame='NED', body_frame='FRD', length_unit='cm',
                      velocity=[[100, 0, 0]] * 2, velocity_frame='body',
                      angular_velocity=[[0, 0, 180]] * 2, angle_unit='deg')
    f = load(ds.save())['frames'][1]
    pose = f['entities']['robot']
    assert pose['position'] == [2, 1, 3]
    assert pose['orientation'] == pytest.approx([math.sqrt(.5), 0, 0, math.sqrt(.5)])
    assert f['signals']['robot_velocity_y'] == pytest.approx(1.)
    assert f['signals']['robot_angular_velocity_z'] == pytest.approx(-math.pi)
    assert f['t_ns'] == 10_000_000


def test_orientation_composition_and_invalid_rotations():
    # Active +90° yaw then intrinsic +90° pitch: Rz Ry.
    expected = [.5, -.5, .5, .5]
    q, _ = Coordinates(orientation_format='euler', angle_unit='deg').orientation([0, 90, 90])
    assert q == pytest.approx(expected)
    q, _ = Coordinates(orientation_format='matrix', direction='world_to_body').orientation(
        [[0, 0, -1], [-1, 0, 0], [0, 1, 0]])
    assert q == pytest.approx(expected)
    q, _ = Coordinates(orientation_format='euler', angle_unit='deg', convention='extrinsic',
                       order='XYZ').orientation([0, 90, 90])
    assert q == pytest.approx(expected)
    q, _ = Coordinates(orientation_format='wxyz').orientation([0, 0, 1, 0])
    assert q == pytest.approx([0, 0, 1, 0])
    with pytest.raises(ValueError, match='quaternion'):
        Coordinates().orientation([0, 0, 0, 0])
    with pytest.raises(ValueError, match='orthonormal'):
        Coordinates(orientation_format='matrix').orientation([[1, 0, 0], [0, 1, 0], [0, 0, -1]])


def test_mapping_custom_csv_and_assets(tmp_path):
    source = tmp_path/'input.csv'
    source.write_text('ms,n,e,d,roll,pitch,yaw,reward_a,reward_b,q1,q2,t,c\n'
                      '12000,10,4,-2,0,0,0,,,1,2,,\n'
                      '12010,11,4,-2,0,0,0,1,-1,2,3,0,0\n'
                      '12030,13,4,-2,0,0,0,2,-1,3,4,1,0\n')
    assets = tmp_path/'assets'
    assets.mkdir()
    (assets/'cloud.xyz').write_text('1 2 3\n')
    cfg = tmp_path/'map.yaml'
    cfg.write_text('''
project: custom
time: {source: ms, unit: ms}
entities:
  - id: tracked
    position: {source: [n, e, d], frame: NED}
    orientation: {source: [roll, pitch, yaw], format: euler, unit: degree}
    body_frame: FRD
scene:
  pointclouds: [{file: assets/cloud.xyz}]
  obstacles: [{id: wall, position: [5, 1, 0], type: box, size: [2, 3, 2]}]
reward_terms:
  step: {source: reward_a, label: Progress}
  cost: reward_b
rl:
  terminated: t
  truncated: c
  gamma: 0.9
  gae_lambda: 0.8
  normalization: before_fusion
  value_heads:
    task: {value: q1, reward_terms: [step], weight: 0.75}
    reg: {value: q2, reward_terms: [cost], weight: 0.25}
''')
    run = import_file(source, tmp_path / 'run', cfg)
    data = load(run)
    assert (run/'assets/cloud.xyz').read_text() == '1 2 3\n'
    assert data['header']['scene']['obstacles'][0]['shape'] == 'box'
    assert data['header']['metadata']['rollout']['heads']['reg']['weight'] == .25
    assert data['header']['rewards']['step']['label'] == 'Progress'
    assert data['frames'][-1]['rl']['heads']['task'] == {'value': 2., 'next_value': 3.}
    assert data['frames'][-1]['entities']['tracked']['position'] == [4, 13, 2]
    assert [f['total_reward'] for f in data['frames']] == [None, 0, 1]
    assert data['frames'][-1]['terminated']


def test_start_alignment_nested_dict_and_separate_values(tmp_path):
    src = {'s': {'xyz': [[1, 2, 3]] * 3}, 'r': [2., 3., None],
           'current': [4, 5, None], 'next': [5, 6, None], 'flag': [0, 1, None]}
    mapping = {'entities': [{'id': 'tcp', 'position': 's.xyz'}], 'alignment': 'start',
               'time': {'dt': .01}, 'rl': {'value': 'current', 'next_value': 'next',
                                          'reward': 'r', 'terminated': 'flag'}}
    d = load(import_arrays(src, tmp_path / 'run', mapping))
    assert [f['total_reward'] for f in d['frames']] == [None, 2., 3.]
    assert d['frames'][-1]['rl']['next_value'] == 6.
    assert not d['header']['metadata']['rollout']['boundaries_known']


def test_npz_arrays_and_pickle_rejection(tmp_path):
    np = pytest.importorskip('numpy')
    src = tmp_path / 'sample.npz'
    np.savez(src, position=np.ones((4, 3)), time=np.arange(4), value=np.arange(4),
             reward=np.arange(3), action=np.zeros((3, 2)))
    assert load(import_file(src, tmp_path/'safe'))['summary']['return'] == 3
    np.save(tmp_path/'xyz.npy', np.array([[1,2,3], [3,4,5]], dtype=float))
    xyz = load(import_file(tmp_path/'xyz.npy', tmp_path/'no-clock', dt=.1))
    assert xyz['frames'][-1]['entities']['robot']['position'] == [3, 4, 5]
    np.savez(src, position=np.array([{'bad': True}], dtype=object))
    with pytest.raises(ValueError, match='Object arrays'):
        import_file(src, tmp_path/'unsafe')
    assert not (tmp_path/'unsafe').exists()


def test_invalid_alignment_and_no_partial_runs(tmp_path):
    ds = Dataset(tmp_path / 'run')
    ep = ds.create_episode()
    ep.add_trajectory(position=[[0, 0, 0]] * 3, dt=.01)
    with pytest.raises(ValueError, match='sample clock'):
        ep.add_trajectory('another', position=[[1, 0, 0]] * 3, dt=.02)
    with pytest.raises(ValueError, match='reset'):
        ep.add_rollout(terminated=[True, False])
    with pytest.raises(ValueError, match='value expected'):
        ep.add_rollout(value=[0, 1])
    ep.add_rollout(reward=[2, 3])
    ep.add_reward_terms({'x': [2, 4]})
    with pytest.raises(ValueError, match='sum'):
        ds.save()
    assert not ds.directory.exists()


def test_two_episode_distinct_ids_and_private_assets(tmp_path):
    ds = Dataset(tmp_path/'multi')
    for num in range(2):
        ep = ds.create_episode(env_id=num)
        ep.add_trajectory(position=[[0, 0, 0], [1, 0, 0]], dt=.02)
    assert load(ds.save(), 'episode_0001')['header']['env_id'] == 1
    root = tmp_path/'bundle'
    (root/'assets').mkdir(parents=True)
    (tmp_path/'outside.xyz').write_text('0 0 1\n')
    (root/'assets/map.xyz').symlink_to(tmp_path/'outside.xyz')
    ds = Dataset(tmp_path/'private', scene={'pointclouds': [{'file': 'assets/map.xyz'}]}, asset_root=root)
    ds.create_episode().add_trajectory(position=[[0, 0, 0]] * 2, dt=1.)
    with pytest.raises(ValueError, match='outside'):
        ds.save()
    assert not ds.directory.exists()
