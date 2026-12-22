"""Offline reward profiles and immutable, content-addressed episode results.

Evaluators are supplied explicitly by a caller in its own environment. A profile
is data, never an import path. The viewer does not execute project code.
"""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
import math
from pathlib import Path
from typing import Protocol

from .reading import read_episode
from .recording import write_json
from .schema import identifier, json_copy, scalar

PROFILE_SCHEMA = 'reward-shaper/reward-profile/1'
RESULT_SCHEMA = 'reward-shaper/reward-result/1'
ENGINE = 'reward-shaper/evaluation/1'


class RewardEvaluator(Protocol):
    def describe(self) -> dict: ...
    def evaluate_episode(self, trajectory: dict, profile: dict) -> dict: ...


def digest(value) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'),
                                     allow_nan=False).encode()).hexdigest()


def file_digest(path) -> str:
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def load_profile(path) -> dict:
    import yaml
    return validate_profile(yaml.safe_load(Path(path).read_text()))


def validate_profile(value: dict) -> dict:
    p = json_copy(value)
    if not isinstance(p, dict) or p.get('schema') != PROFILE_SCHEMA:
        raise ValueError('Unsupported reward profile schema')
    identifier(p['id'])
    if p.get('mode') not in ('recorded', 'reweight', 'scale', 'evaluate'):
        raise ValueError('Profile mode must be recorded, reweight, scale or evaluate')
    if not isinstance(p.get('label', ''), str):
        raise ValueError("Profile label must be a string")
    terms = p.get('terms')
    if not isinstance(terms, list) or not terms or any(not isinstance(t, dict) for t in terms):
        raise ValueError('Profile requires a nonempty terms list')
    ids = []
    for term in terms:
        if any(not isinstance(term.get(key, ''), str) for key in ('label', 'unit', 'color', 'group')):
            raise ValueError('Term presentation fields must be strings')
        mode = term.get('mode', p['mode'])
        if mode not in ('recorded', 'reweight', 'scale', 'evaluate'):
            raise ValueError('Unknown term mode')
        ids.append(identifier(term['id']))
        term.setdefault('source', term['id'])
        identifier(term['source'])
        if term.get('time_basis', 'per_transition') not in ('per_transition', 'rate'):
            raise ValueError('time_basis must be per_transition or rate')
        scalar(term.get('weight', 1))
        if mode == 'recorded' and (term.get('weight', 1) != 1 or term.get('time_basis', 'per_transition') != 'per_transition'):
            raise ValueError('Recorded contributions cannot be weighted again; use reweight')
        if mode == 'scale' and (term.get('time_basis', 'per_transition') != 'per_transition' or
                                any(k in term for k in ('raw_source', 'original_weight', 'linear'))):
            raise ValueError('Scale applies only to paid contributions, without dt or inverse weighting')
        if mode == 'reweight':
            if term.get('raw_source'):
                if not term['raw_source'].startswith(('signals.', 'states.')):
                    raise ValueError('raw_source must bind signals or states')
            elif term.get('linear') is not True or scalar(term.get('original_weight', 0)) == 0:
                raise ValueError('Reweight requires raw_source or a nonzero original_weight and linear=true')
    if len(ids) != len(set(ids)):
        raise ValueError('Duplicate reward term')
    if any(t.get('mode', p['mode']) == 'evaluate' for t in terms):
        e = p.get('evaluator', {})
        if not isinstance(e, dict):
            raise ValueError('Evaluator declaration must be an object')
        identifier(e['id'])
        if not e.get('version') or e.get('output') not in ('raw_terms', 'weighted_contributions'):
            raise ValueError('Evaluator requires version and output semantics')
        if e['output'] == 'weighted_contributions' and any(t.get('weight', 1) != 1 or t.get('time_basis', 'per_transition') != 'per_transition' for t in terms if t.get('mode', p['mode']) == 'evaluate'):
            raise ValueError('Weighted contributions already include weights and dt')
    if p.get('aggregation', 'sum') not in ('sum', 'evaluator'):
        raise ValueError('Unknown aggregation')
    if p.get('aggregation') == 'evaluator' and not any(t.get('mode', p['mode']) == 'evaluate' for t in terms):
        raise ValueError('Custom aggregation requires evaluated terms')
    display = p.get('display', {})
    if not isinstance(display, dict):
        raise ValueError('Display settings must be an object')
    visible = display.get('visible_terms', ids)
    if not isinstance(visible, list) or any(not isinstance(k, str) or k not in ids for k in visible):
        raise ValueError('visible_terms must reference declared term IDs')
    if display.get('trajectory_color', '') not in ('', 'total', *ids):
        raise ValueError('trajectory_color must reference a declared term or total')
    return p


def computational_profile(p):
    return {k: v for k, v in p.items() if k not in ('id', 'label', 'display', 'provenance', 'terms')} | {
        'terms': sorted(({k: v for k, v in t.items() if k not in ('label', 'color', 'group', 'unit')}
                         for t in p['terms']), key=lambda t: t['id'])}


def recorded_profile(episode):
    return {'schema': PROFILE_SCHEMA, 'id': 'recorded', 'label': '原始记录', 'mode': 'recorded',
            'terms': [{'id': k, **{a: b for a, b in v.items() if a in ('label', 'unit', 'group', 'color')}} for k, v in episode['header']['rewards'].items()],
            'provenance': episode['header'].get('run_metadata', {}).get('reward', {'source': 'recorded'})}


def _lookup(frame, path):
    value = frame
    for key in path.split('.'):
        if not isinstance(value, dict) or key not in value:
            return None
        value = value[key]
    return value


def capabilities(episode, profile, evaluator=None):
    p = validate_profile(profile)
    if any(t.get('mode', p['mode']) == 'scale' for t in p['terms']) and (
            episode['header'].get('reward_aggregation', {}).get('kind', 'sum') != 'sum'):
        raise ValueError('Cannot scale recorded terms with project-specific aggregation')
    desc = None
    if any(t.get('mode', p['mode']) == 'evaluate' for t in p['terms']):
        if evaluator is None:
            raise ValueError('Supply an explicitly registered evaluator for this profile')
        desc = json_copy(evaluator.describe())
        for field in ('id', 'version', 'output'):
            if desc.get(field) != p['evaluator'].get(field):
                raise ValueError(f'Evaluator {field} does not match profile')
        if not desc.get('implementation'):
            raise ValueError('Evaluator must fingerprint its code and relevant dependencies')
    report = {}
    for term in p['terms']:
        mode = term.get('mode', p['mode'])
        missing = []
        if mode == 'evaluate':
            spec = desc.get('terms', {}).get(term['source'])
            if spec is None:
                missing.append('unsupported term')
            else:
                for req in spec.get('requires', []):
                    req = {'path': req} if isinstance(req, str) else req
                    path = req['path']
                    if path.startswith('context.'):
                        if _lookup(episode['header']['config'], path[8:]) is None:
                            missing.append(path)
                        continue
                    frames = episode['frames'] if req.get('initial') else episode['frames'][1:]
                    if any(_lookup(f, path) is None for f in frames):
                        missing.append(path)
                    kind, _, name = path.partition('.')
                    definition = episode['header'].get({'states': 'state_definitions', 'signals': 'signal_definitions'}.get(kind, ''), {}).get(name, {})
                    for field in ('unit', 'shape', 'frame'):
                        if field in req and definition.get(field, [] if field == 'shape' else None) != req[field]:
                            missing.append(f'{path}: incompatible {field}')
        elif mode == 'recorded' or not term.get('raw_source'):
            if term['source'] not in episode['header']['rewards']:
                missing.append('recorded reward: ' + term['source'])
        elif any(_lookup(f, term['raw_source']) is None for f in episode['frames'][1:]):
            missing.append(term['raw_source'])
        report[term['id']] = {'available': not missing, 'missing': missing}
    return report, desc


def evaluate(path, profile, evaluator=None):
    """Compute/cache a complete episode; original bag is never modified."""
    path = Path(path)
    p = validate_profile(profile)
    if path.parent.name != 'episodes' or not (path.parent.parent / 'manifest.json').is_file():
        raise ValueError('Evaluate expects a standard run/episodes bag; import standalone files into a run first')
    episode = read_episode(path)
    report, desc = capabilities(episode, p, evaluator)
    identity = {'trajectory': file_digest(path), 'profile': digest(computational_profile(p)),
                'evaluator': desc, 'engine': {'version': ENGINE, 'implementation': file_digest(__file__)}}
    key = digest(identity)
    directory = path.parent.parent / 'results' / identifier(episode['header']['episode_id'])
    if not directory.resolve().is_relative_to(path.parent.parent.resolve()):
        raise ValueError('Results directory escapes its recording run')
    result_path = directory / f'{key}.json'
    if result_path.is_symlink():
        raise ValueError('Result files cannot be symbolic links')
    if result_path.exists():
        result = read_result(result_path, path)
        # Presentation is not part of the computation identity.
        result['profile'] = p
        result.pop('checksum', None)
        result['checksum'] = digest(result)
        return result
    available = [t for t in p['terms'] if report[t['id']]['available'] and t.get('mode', p['mode']) == 'evaluate']
    computed = None
    if desc and available:
        active = computational_profile(p)
        available_ids = {t['id'] for t in available}
        active['terms'] = [t for t in active['terms'] if t['id'] in available_ids]
        computed = json_copy(evaluator.evaluate_episode(deepcopy(episode), active))
        if len(computed['frames']) != len(episode['frames']) - 1:
            raise ValueError('Evaluator result length does not match transitions')
    frames = []
    for i, f in enumerate(episode['frames'][1:]):
        raw, contributions = {}, {}
        row = computed['frames'][i] if computed is not None else {}
        for term in p['terms']:
            mode = term.get('mode', p['mode'])
            name, source = term['id'], term['source']
            value = None
            if report[name]['available']:
                if mode == 'evaluate':
                    value = row['terms'].get(source)
                elif mode in ('recorded', 'scale'):
                    value = (f['rewards'] or {}).get(source)
                elif term.get('raw_source'):
                    value = _lookup(f, term['raw_source'])
                else:
                    paid = (f['rewards'] or {}).get(source)
                    value = None if paid is None else paid / term['original_weight']
            if value is not None:
                value = scalar(value)
                if mode == 'scale':
                    value *= term.get('weight', 1)
                if mode == 'reweight' or (mode == 'evaluate' and desc['output'] == 'raw_terms'):
                    raw[name] = value
                    value *= term.get('weight', 1)
                    if term.get('time_basis') == 'rate':
                        value *= (f['t_ns'] - f['t_start_ns']) / 1e9
                value = scalar(value)
            contributions[name] = value
        complete = all(v is not None for v in contributions.values())
        total = math.fsum(contributions[k] for k in sorted(contributions)) if complete else None
        aggregation = p.get('aggregation', 'sum')
        if aggregation not in ('sum', 'evaluator'):
            raise ValueError('Unknown aggregation')
        if aggregation == 'evaluator':
            if not desc or not desc.get('aggregation_version'):
                raise ValueError('Custom aggregation requires a versioned evaluator')
            total = scalar(row['total']) if complete and row.get('total') is not None else None
        elif complete and row.get('total') is not None and len(available) == len(p['terms']) == len(desc.get('terms', {})):
            if not math.isclose(total, row['total'], rel_tol=1e-5, abs_tol=1e-6):
                raise ValueError('Evaluator contributions disagree with total')
        events = row.get('events', [])
        if not isinstance(events, list) or any(not isinstance(e, str) for e in events):
            raise ValueError('Result events must be strings')
        frames.append({'step_index': f['step_index'], 't_ns': f['t_ns'], 'rewards': contributions,
                       'raw': raw, 'total_reward': total, 'known_sum': math.fsum(contributions[k] for k in sorted(contributions) if contributions[k] is not None),
                       'coverage': sum(v is not None for v in contributions.values()) / len(contributions),
                       'events': events, 'task_outcome': row.get('task_outcome')})
    result = {'schema': RESULT_SCHEMA, 'key': key, 'identity': identity, 'profile': p,
              'episode_id': episode['header']['episode_id'], 'capabilities': report, 'frames': frames,
              'diagnostics': computed.get('diagnostics', []) if computed else [],
              'semantics': 'fixed_trajectory', 'total_semantics': p.get('aggregation', 'sum')}
    result['checksum'] = digest(result)
    directory.mkdir(parents=True, exist_ok=True)
    write_json(result_path, result)
    return result


def read_result(path, trajectory=None):
    result = json.loads(Path(path).read_text())
    checksum = result.pop('checksum')
    if result.get('schema') != RESULT_SCHEMA or digest(result) != checksum or digest(result['identity']) != result['key']:
        raise ValueError('Invalid reward result checksum or identity')
    if trajectory is not None and result['identity']['trajectory'] != file_digest(trajectory):
        raise ValueError('Reward result belongs to a different trajectory')
    result['checksum'] = checksum
    return result


def save_profile(run, profile):
    p = validate_profile(profile)
    directory = Path(run) / 'profiles'
    if not directory.resolve().is_relative_to(Path(run).resolve()):
        raise ValueError('Profiles directory escapes its recording run')
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f'{p["id"]}.json'
    if path.is_symlink():
        raise ValueError('Profile files cannot be symbolic links')
    # Publish a complete revision exactly once, also for simultaneous requests.
    import os
    from tempfile import NamedTemporaryFile
    with NamedTemporaryFile(mode='w', dir=directory, encoding='utf-8') as tmp:
        json.dump(p, tmp, ensure_ascii=False, indent=2, allow_nan=False)
        tmp.flush()
        try:
            os.link(tmp.name, path)
        except FileExistsError:
            if json.loads(path.read_text()) != p:
                raise FileExistsError('Profile ID already exists; use a new ID for a revision')
    return path


def result_options(path, episode=None):
    path = Path(path)
    episode = episode or read_episode(path)
    options = [{'id': '', 'label': '原始记录', 'mode': 'recorded', 'ready': True}]
    directory = path.parent.parent / 'results' / identifier(episode['header']['episode_id'])
    trajectory_hash = file_digest(path) if directory.is_dir() else None
    results = []
    for file in sorted(directory.glob('*.json')):
        if not file.resolve().is_relative_to(path.parent.parent.resolve()):
            continue
        try:
            result = read_result(file)
            if result['identity']['trajectory'] == trajectory_hash:
                results.append(result)
        except (ValueError, KeyError):
            continue
    claimed = set()
    for file in sorted((path.parent.parent / 'profiles').glob('*.json')):
        if not file.resolve().is_relative_to(path.parent.parent.resolve()):
            continue
        p = load_profile(file)
        matches = [r for r in results if r['identity']['profile'] == digest(computational_profile(p))]
        if matches:
            for r in matches:
                claimed.add(r['key'])
                options.append({'id': r['key'] + '~' + p['id'], 'label': p.get('label', p['id']) + (' · ' + r['key'][:8] if len(matches) > 1 else ''),
                                'mode': p['mode'], 'ready': True, 'capabilities': r['capabilities']})
        else:
            options.append({'id': 'pending~' + p['id'], 'label': p.get('label', p['id']), 'mode': p['mode'], 'ready': False})
    for r in results:
        if r['key'] not in claimed:
            p = r['profile']
            options.append({'id': r['key'], 'label': p.get('label', p['id']), 'mode': p['mode'], 'ready': True, 'capabilities': r['capabilities']})
    return options


def apply_result(episode, result):
    data = deepcopy(episode)
    if len(result['frames']) != len(data['frames']) - 1:
        raise ValueError('Result transition count mismatch')
    p = result['profile']
    data['header']['rewards'] = {t['id']: {k: v for k, v in t.items() if k in ('label', 'unit', 'group', 'color')}
                                 for t in p['terms']}
    data['analysis'] = {k: result[k] for k in ('key', 'identity', 'profile', 'capabilities', 'diagnostics', 'semantics', 'total_semantics')}
    data['summary']['original_return'] = data['summary']['return']
    data['summary']['original_reward_sums'] = data['summary'].get('reward_sums')
    totals = []
    for f, r in zip(data['frames'][1:], result['frames']):
        if f['step_index'] != r['step_index'] or f['t_ns'] != r['t_ns']:
            raise ValueError('Reward result timeline mismatch')
        f['original_rewards'], f['original_total_reward'] = f['rewards'], f['total_reward']
        f.update({k: r[k] for k in ('rewards', 'total_reward', 'coverage', 'known_sum')})
        f['candidate_events'], f['candidate_outcome'] = r['events'], r['task_outcome']
        totals.append(r['total_reward'])
    def complete_sum(values):
        return math.fsum(values) if values and None not in values else None

    data['summary']['return'] = complete_sum(totals)
    data['summary']['reward_sums'] = {
        k: complete_sum([row['rewards'][k] for row in result['frames']])
        for k in data['header']['rewards']
    }
    return data
