import json
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from reward_shaper import TrajectoryRecorder, read_episode
from reward_shaper.rewards import (PROFILE_SCHEMA, evaluate, capabilities, file_digest,
    validate_profile, read_result, apply_result, save_profile)
from reward_shaper.server import create_app
from reward_shaper.deletion import discard


class Stateful:
    calls = 0
    def describe(self):
        return {'id': 'test.history', 'version': '1', 'output': 'raw_terms', 'implementation': 'test-code-1',
                'terms': {'delta': {'requires': [{'path': 'states.x', 'shape': [2], 'unit': 'm', 'initial': True}]}}}
    def evaluate_episode(self, e, p):
        self.calls += 1
        previous = e['frames'][0]['states']['x'][0]
        frames = []
        for f in e['frames'][1:]:
            current = f['states']['x'][0]
            frames.append({'terms': {'delta': current - previous}})
            previous = current
        return {'frames': frames}


def make(tmp_path, missing=False):
    with TrajectoryRecorder(tmp_path/'run', states={'x': {'shape': [2], 'unit': 'm'}}) as r:
        e = r.start_episode('episode', env_id=0, states={'x': [0, 0]})
        for i in range(1, 4):
            e.append(t_ns=i * 100_000_000, states={} if missing and i == 2 else {'x': [i*i, 0]},
                     actions={'a': i}, terminated=i == 3, truncated=i == 3,
                     task_outcome='success' if i == 3 else None)
        e.finish(reason='capture_finished')
    return tmp_path/'run/episodes/episode.mcap'


def profile(weight=2):
    return {'schema': PROFILE_SCHEMA, 'id': 'candidate', 'mode': 'evaluate',
            'evaluator': {'id': 'test.history', 'version': '1', 'output': 'raw_terms'},
            'terms': [{'id': 'delta', 'weight': weight}]}


def test_v2_nonspatial_history_cache_and_immutable_input(tmp_path):
    path = make(tmp_path)
    before = file_digest(path)
    evaluator = Stateful()
    a = evaluate(path, profile(), evaluator)
    assert [r['total_reward'] for r in a['frames']] == [2, 6, 10]
    assert evaluator.calls == 1
    b = evaluate(path, {**profile(), 'label': 'Other presentation'}, evaluator)
    assert b['key'] == a['key'] and evaluator.calls == 1
    c = evaluate(path, profile(3), evaluator)
    assert c['key'] != a['key'] and evaluator.calls == 2
    assert file_digest(path) == before
    e = read_episode(path)
    assert e['header']['scene']['entities'] == []
    assert e['frames'][-1]['terminated'] and e['frames'][-1]['truncated']
    view = apply_result(e, a)
    assert view['summary']['return'] == 18 and e['summary']['return'] is None


def test_missing_dependency_remains_unavailable(tmp_path):
    path = make(tmp_path, missing=True)
    evaluator = Stateful()
    result = evaluate(path, profile(), evaluator)
    assert evaluator.calls == 0
    assert not result['capabilities']['delta']['available']
    assert all(f['total_reward'] is None and f['rewards']['delta'] is None and f['coverage'] == 0 for f in result['frames'])


def test_units_and_implementation_identity(tmp_path):
    path = make(tmp_path)
    evaluator = Stateful()
    d = evaluator.describe()
    a = evaluate(path, profile(), evaluator)
    d['implementation'] = 'changed-code'
    evaluator.describe = lambda: d
    b = evaluate(path, profile(), evaluator)
    assert a['key'] != b['key']
    d['terms']['delta']['requires'][0]['unit'] = 'cm'
    report, _ = capabilities(read_episode(path), profile(), evaluator)
    assert not report['delta']['available']


def test_result_integrity_and_cross_trajectory(tmp_path):
    path = make(tmp_path)
    a = evaluate(path, profile(), Stateful())
    result_path = path.parent.parent/'results/episode'/f'{a["key"]}.json'
    other = tmp_path/'different.mcap'
    other.write_bytes(b'different bytes')
    with pytest.raises(ValueError, match='different trajectory'):
        read_result(result_path, other)
    data = json.loads(result_path.read_text()); data['frames'][0]['total_reward'] = 77
    result_path.write_text(json.dumps(data))
    with pytest.raises(ValueError, match='checksum'):
        read_result(result_path)


def test_reweight_and_zero_weight_rejection(tmp_path):
    path = make(tmp_path)
    p = {'schema': PROFILE_SCHEMA, 'id': 'weights', 'mode': 'reweight', 'terms': [{'id': 'cost', 'original_weight': 0, 'linear': True}]}
    with pytest.raises(ValueError, match='nonzero'):
        validate_profile(p)
    p['terms'] = [{'id': 'effort', 'raw_source': 'states.x', 'weight': -1}]
    with pytest.raises(ValueError, match='scalar'):
        evaluate(path, p)


def test_rate_and_no_double_weight(tmp_path):
    path = make(tmp_path)
    p = profile(2); p['terms'][0]['time_basis'] = 'rate'
    result = evaluate(path, p, Stateful())
    assert result['frames'][0]['total_reward'] == pytest.approx(.2)
    p['evaluator']['output'] = 'weighted_contributions'
    with pytest.raises(ValueError, match='already include'):
        validate_profile(p)


def test_api_projection_and_result_recycling(tmp_path):
    path = make(tmp_path)
    p = profile()
    save_profile(path.parent.parent, p)
    a = evaluate(path, p, Stateful())
    client = TestClient(create_app(tmp_path))
    relative = 'run/episodes/episode.mcap'
    options = client.get('/api/profiles', params={'path': relative}).json()['profiles']
    assert len(options) == 2
    response = client.get('/api/episode', params={'path': relative, 'result': a['key']})
    assert response.status_code == 200
    data = response.json()
    assert data['frames'][1]['signals']['state.x[0]'] == 1
    assert data['analysis']['profile']['mode'] == 'evaluate'
    assert client.get('/api/episode', params={'path': relative, 'result': '../bad'}).status_code == 422
    trash = discard(tmp_path, relative, 'episode')
    assert (tmp_path/trash/'results'/f'{a["key"]}.json').exists()
    assert not path.exists() and not (path.parent.parent/'results/episode').exists()


def test_no_scene_capture_end_without_task_end(tmp_path):
    with TrajectoryRecorder(tmp_path/'run') as r:
        e = r.start_episode('partial_task', env_id=0)
        e.append(t_ns=1)
        e.finish(reason='proximity')
    data = read_episode(tmp_path/'run/episodes/partial_task.mcap')
    assert not data['frames'][-1]['terminated']
    assert data['summary']['reason'] == 'proximity'


def test_mixed_recorded_reweight_and_evaluated_terms(tmp_path):
    with TrajectoryRecorder(tmp_path/'run', states={'x': {'shape': [2], 'unit': 'm'}},
                            signals={'raw': {}}, rewards={'paid': {}}) as r:
        e=r.start_episode('mixed',env_id=0,states={'x':[0,0]})
        e.append(t_ns=100_000_000,states={'x':[2,0]},signals={'raw':3},rewards={'paid':4},total_reward=4)
        e.finish(reason='capture_stop')
    p=profile()
    p['terms'] += [{'id':'paid','mode':'recorded'}, {'id':'cost','mode':'reweight','raw_source':'signals.raw','weight':-2}]
    result=evaluate(tmp_path/'run/episodes/mixed.mcap',p,Stateful())
    assert result['frames'][0]['rewards']=={'delta':4,'paid':4,'cost':-6}
    assert result['frames'][0]['total_reward']==2


def test_same_calculation_new_presentation_without_recompute(tmp_path):
    from reward_shaper.rewards import result_options
    path=make(tmp_path);p=profile();evaluator=Stateful()
    save_profile(path.parent.parent,p);a=evaluate(path,p,evaluator)
    p['id']='different-label';p['label']='New label';p['terms'][0]['color']='#123456'
    save_profile(path.parent.parent,p);b=evaluate(path,p,evaluator)
    assert a['key']==b['key'] and evaluator.calls==1
    options=result_options(path)
    assert len(options)==3 and any(o['label']=='New label' for o in options)
    client=TestClient(create_app(tmp_path))
    choice=next(o['id'] for o in options if o['label']=='New label')
    data=client.get('/api/episode',params={'path':'run/episodes/episode.mcap','result':choice}).json()
    assert data['header']['rewards']['delta']['color']=='#123456'


def test_nonlinear_recording_and_custom_result_total(tmp_path):
    with TrajectoryRecorder(tmp_path/'run', rewards={'cost': {}},
                            reward_aggregation={'kind':'project','version':'clip-v1'}) as r:
        e=r.start_episode('clipped',env_id=0)
        e.append(t_ns=1, rewards={'cost':-5},total_reward=-1)
        e.finish(reason='stop')
    path=tmp_path/'run/episodes/clipped.mcap'
    assert read_episode(path)['frames'][1]['total_reward']==-1
    class Clip:
        def describe(self):
            return {'id':'clip','version':'1','output':'weighted_contributions','implementation':'clip1',
                    'aggregation_version':'clip-v1','terms':{'cost':{'requires':[]}}}
        def evaluate_episode(self,e,p):
            return {'frames':[{'terms':{'cost':-5},'total':-1}]}
    p={'schema':PROFILE_SCHEMA,'id':'clipped','mode':'evaluate','aggregation':'evaluator',
       'evaluator':{'id':'clip','version':'1','output':'weighted_contributions'},'terms':[{'id':'cost'}]}
    result=evaluate(path,p,Clip())
    assert result['frames'][0]['known_sum']==-5 and result['frames'][0]['total_reward']==-1


def test_yaml_profile_and_unknown_version(tmp_path):
    from reward_shaper.rewards import load_profile
    path=tmp_path/'profile.yaml'
    path.write_text('schema: reward-shaper/reward-profile/1\nid: recorded\nmode: recorded\nterms:\n  - id: progress\n')
    assert load_profile(path)['terms'][0]['source']=='progress'
    with pytest.raises(ValueError,match='Unsupported'):
        validate_profile({**profile(),'schema':'reward-shaper/reward-profile/99'})


def test_evaluation_does_not_write_outside_recording_run(tmp_path):
    path=make(tmp_path)
    standalone=tmp_path/'standalone.mcap';standalone.write_bytes(path.read_bytes())
    with pytest.raises(ValueError,match='standard run'):
        evaluate(standalone,profile(),Stateful())
    outside=tmp_path/'outside';outside.mkdir()
    (path.parent.parent/'results').symlink_to(outside,target_is_directory=True)
    with pytest.raises(ValueError,match='escapes'):
        evaluate(path,profile(),Stateful())
    assert list(outside.iterdir())==[]
