import json

import pytest
from fastapi.testclient import TestClient

from reward_shaper import TrajectoryRecorder, read_episode
from reward_shaper.rewards import PROFILE_SCHEMA, evaluate, file_digest, validate_profile
from reward_shaper.server import create_app

PROFILE = {'schema': PROFILE_SCHEMA, 'mode': 'scale', 'id': 'more_energy',
           'terms': [{'id': 'progress'}, {'id': 'energy', 'weight': 2}]}
HEADERS = {'X-Reward-Shaper': 'local-viewer'}


def library(root, aggregation=None):
    with TrajectoryRecorder(root / 'lab', rewards={'progress': {}, 'energy': {}},
                            reward_aggregation=aggregation) as run:
        for i, label in enumerate(('success', 'failure', None)):
            episode = run.start_episode(f'trial_{i}', env_id=0, metadata={
                'rollout': {'gamma': .9, 'gae_lambda': .5, 'boundaries_known': True}})
            for step in range(2):
                episode.append(t_ns=10+step, rewards={'progress': 3, 'energy': -i},
                               total_reward=3-i, terminated=bool(step), task_outcome=label if step else None,
                               rl={'value': 3, 'next_value': 2, 'bootstrap_mask': 1-step})
            episode.finish(reason='proximity')
    return 'lab/episodes/trial_1.mcap'


def test_fixed_trajectory_scale_original_sums_statistics_and_revision(tmp_path):
    path = library(tmp_path)
    original = file_digest(tmp_path/path)
    body = {'profile': PROFILE, 'scope': 'run'}
    with TestClient(create_app(tmp_path)) as api:
        url = '/api/profiles?path=' + path
        assert api.post(url, json=body).status_code == 403
        reply = api.post(url, json=body, headers=HEADERS)
        assert reply.status_code == 200 and reply.json()['count'] == 3
        selected = {'path': path, 'result': reply.json()['result']}
        data = api.get('/api/episode', params=selected).json()
        assert data['summary']['original_return'] == 4
        assert data['summary']['original_reward_sums'] == {'progress': 6., 'energy': -2.}
        assert data['summary']['return'] == 2
        assert data['summary']['reward_sums'] == {'progress': 6., 'energy': -4.}
        assert data['frames'][1]['original_rewards']['energy'] == -1
        assert data['frames'][1]['rl']['value'] == 3
        assert api.get('/api/episode', params={'path': path}).json()['summary']['return'] == 4
        stats = api.get('/api/statistics', params=selected).json()
        assert not stats['missing']
        groups = {g['outcome']: g for g in stats['groups']}
        assert groups.keys() == {'success', 'failure', '未标注'}
        assert groups['未标注']['terms']['energy'] == {'count': 1, 'mean': -8}
        assert groups['failure']['return'] == {'count': 1, 'mean': 2}
        other = {**PROFILE, 'terms': [{'id': 'progress', 'weight': 3}]}
        assert api.post(url, json={'profile': other}, headers=HEADERS).status_code == 409
        assert api.post(url, json={'profile': PROFILE, 'scope':'all'}, headers=HEADERS).status_code == 422
    assert original == file_digest(tmp_path/path)
    assert not evaluate(tmp_path/path, PROFILE)['frames'][0]['raw']


def test_unknown_inputs_and_missing_episodes_are_not_zero(tmp_path):
    path = library(tmp_path)
    body = {'profile': {**PROFILE, 'terms': [{'id': 'progress'}, {'id': 'unknown'}]}}
    with TestClient(create_app(tmp_path)) as api:
        result = api.post('/api/profiles?path='+path, json=body, headers=HEADERS).json()['result']
        params = {'path': path, 'result': result}
        data = api.get('/api/episode', params=params).json()
        assert data['summary']['return'] is None
        assert data['summary']['reward_sums'] == {'progress': 6, 'unknown': None}
        stats = api.get('/api/statistics', params=params).json()
        assert stats['missing'] == ['trial_0', 'trial_2']
        row, = stats['groups']
        assert row['terms']['unknown'] == row['return'] == {'count': 0, 'mean': None}


def test_trusted_worker_is_opt_in_and_profile_cannot_choose_code(tmp_path, monkeypatch):
    path = library(tmp_path)
    profile = {'schema': PROFILE_SCHEMA, 'mode': 'evaluate', 'id': 'project',
               'evaluator': {'id': 'custom', 'version': '1', 'output': 'raw_terms'},
               'terms': [{'id': 'effort'}], 'parameters': {'coef': 2}, 'module': 'unused:Unknown'}
    url = '/api/profiles?path=' + path
    with TestClient(create_app(tmp_path)) as api:
        reply = api.post(url, json={'profile': profile}, headers=HEADERS)
        assert reply.status_code == 200 and not reply.json()['ready']
        assert not (tmp_path/'lab/results').exists()
    (tmp_path/'trusted.py').write_text('''
class Evaluator:
    def describe(self):
        return dict(id="custom",version="1",output="raw_terms",implementation="test",
                    terms={"effort":{"requires":["rewards.energy"]}})
    def evaluate_episode(self, data, p):
        return {"frames":[{"terms":{"effort":p["parameters"]["coef"]*f["rewards"]["energy"]}}
                          for f in data["frames"][1:]]}
''')
    monkeypatch.setenv("PYTHONPATH", str(tmp_path))
    with TestClient(create_app(tmp_path, evaluator='trusted:Evaluator')) as api:
        reply = api.post(url, json={'profile': profile}, headers=HEADERS)
        assert reply.status_code == 200 and reply.json()['ready']
        data = api.get('/api/episode', params={'path':path, 'result': reply.json()['result']}).json()
        assert data['summary']['return'] == -4


def test_nonlinear_totals_and_untrusted_paths(tmp_path):
    path = library(tmp_path, {'kind': 'project', 'version': '1'})
    with pytest.raises(ValueError, match="project-specific"):
        evaluate(tmp_path/path, PROFILE)
    with pytest.raises(ValueError, match="Scale"):
        validate_profile({**PROFILE, 'terms': [{'id':'progress','time_basis':'rate'}]})
    index = tmp_path/'lab/episodes.jsonl'
    row = {'file': '../outside.mcap', 'episode_id': 'outside'}
    with index.open('a') as stream:
        stream.write(json.dumps(row) + '\n')
    with TestClient(create_app(tmp_path)) as api:
        assert api.get('/api/statistics',params={'path':path}).status_code == 422
        assert api.post('/api/profiles?path='+path, headers=HEADERS, json={'profile':PROFILE}).status_code == 422


def test_bad_rollout_fields_never_advance_writer(tmp_path):
    with TrajectoryRecorder(tmp_path/'rl') as run:
        for bad in [{'gamma': 1.1}, {'gae_lambda': -1}, {'boundaries_known': 1},
                    {'heads': {'task': {'reward_terms': ['missing']}}}]:
            with pytest.raises(ValueError):
                run.start_episode('test', env_id=0, metadata={'rollout': bad})
        ep = run.start_episode('test', env_id=0)
        for invalid in [{'value':float('nan')}, {'trace_mask':.1}, {'bootstrap_mask':2},
                        {'heads': {'task': {'value':1}}}, {'misspelled':1}]:
            with pytest.raises(ValueError):
                ep.append(t_ns=1, rl=invalid)
        ep.append(t_ns=1, rl={'value':0, 'log_prob':-3.5}, terminated=True)
        ep.finish(reason='done')
    assert read_episode(ep.path)['frames'][1]['rl']['value'] == 0


def test_partial_value_and_incomplete_capture(tmp_path):
    from reward_shaper import Dataset
    from reward_shaper.workbench import statistics
    ds = Dataset(tmp_path / 'data')
    for complete in [True, False]:
        e = ds.create_episode(str(complete), complete=complete)
        e.add_trajectory(dt=.1, position=[[0, 0, 0], [1, 0, 0], [2, 0, 0]])
        e.add_rollout(reward=[1., 2.], value=[3., 4., None], entropy=[None, .32],
                      terminated=[False, False], truncated=[False, True])
    root = ds.save()
    path = root / 'episodes/True.mcap'
    frames = read_episode(path)['frames']
    assert frames[1]['rl'] == {'value': 3, 'next_value': 4}
    assert frames[2]['rl'] == {'value': 4, 'entropy': .32}
    assert statistics(path)['incomplete'] == ['False']
