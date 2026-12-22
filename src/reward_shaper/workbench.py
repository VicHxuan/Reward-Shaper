"""Local run operations. A selected MCAP anchors every read and write."""
from __future__ import annotations

from collections import defaultdict
import json
import math
from pathlib import Path
import subprocess
import sys

from .reading import read_episode
from .rewards import (apply_result, capabilities, digest, evaluate, file_digest,
                      read_result, save_profile, validate_profile)
from .schema import identifier
from .trajectory import SUPPORTED


def members(source: Path, *, closed=False):
    run = source.parent.parent
    if source.parent.name != 'episodes' or source.suffix != '.mcap':
        raise ValueError('Expected run/episodes/<episode>.mcap')
    manifest, index = run / 'manifest.json', run / 'episodes.jsonl'
    if any(p.is_symlink() for p in (manifest, index)):
        raise ValueError('Run metadata cannot be symbolic links')
    meta = json.loads(manifest.read_text())
    if meta.get('schema') not in SUPPORTED or (closed and meta.get('status') != 'closed'):
        raise ValueError('请先关闭录制，再保存配置。')
    paths = []
    for line in index.read_text().splitlines():
        if not line.strip():
            continue
        row = json.loads(line)
        path = run / row['file']
        if (path.parent != source.parent or path.suffix != '.mcap' or
                path.resolve() != path or path.name != identifier(row['episode_id']) + '.mcap'):
            raise ValueError('Invalid indexed episode path')
        paths.append(path)
    if source not in paths or len(set(paths)) != len(paths):
        raise ValueError('Invalid or missing episode index entry')
    return paths


def publish(source, profile, scope, *, evaluator=None):
    if scope not in ('episode', 'run'):
        raise ValueError('Choose episode or run')
    paths = members(source, closed=True)
    if scope == 'episode':
        paths = [source]
    profile = validate_profile(profile)
    external = any(t.get('mode', profile['mode']) == 'evaluate' for t in profile['terms'])
    if not external:
        # Validate all selected inputs before publishing a named revision.
        for path in paths:
            capabilities(read_episode(path), profile)
    saved = save_profile(source.parent.parent, profile)
    if external and not evaluator:
        return {'ready': False, 'count': 0, 'profile': saved.name}
    selected = None
    for path in paths:
        if external:
            # Only an operator-supplied factory can run, never a module named by a bag.
            command = [sys.executable, '-m', 'reward_shaper.cli', 'evaluate',
                       str(path), str(saved), '--evaluator', evaluator, '--key-only']
            try:
                response = subprocess.run(command, capture_output=True, text=True, check=True, timeout=180)
                key = response.stdout.splitlines()[-1]
                if len(key) != 64 or any(c not in '0123456789abcdef' for c in key):
                    raise ValueError('Invalid evaluator response')
            except (subprocess.SubprocessError, ValueError, IndexError, KeyError) as exc:
                raise ValueError(f'{path.name} 的外部计算失败，配置已保存。请在项目环境用 evaluate 检查。') from exc
        else:
            key = evaluate(path, profile)['key']
        if path == source:
            selected = key + '~' + profile['id']
    return {'ready': True, 'count': len(paths), 'result': selected, 'profile': saved.name}


def _calculation(identity):
    return {key: identity[key] for key in ('profile', 'evaluator', 'engine')}


def _matching_result(path, episode, identity):
    folder = path.parent.parent / 'results' / identifier(episode['header']['episode_id'])
    if not folder.resolve().is_relative_to(path.parent.parent):
        raise ValueError('Invalid results directory')
    key = digest({'trajectory': file_digest(path), **_calculation(identity)})
    result = folder / (key + '.json')
    if result.is_symlink() or not result.is_file():
        return None
    row = read_result(result, path)
    if row['key'] != key:
        raise ValueError('Unexpected calculation identity')
    return apply_result(episode, row)


def _summary(values):
    return {'count': len(values), 'mean': math.fsum(values) / len(values) if values else None}


def statistics(source, identity=None):
    """Compare per-episode sums. Keep outcome labels separate from stop reasons."""
    from .legacy import adapt_legacy
    paths = members(source)
    groups = defaultdict(list)
    missing, incomplete, terms = [], [], {}
    for path in paths:
        data = read_episode(path)
        if not data['summary']['complete']:
            incomplete.append(path.stem)
            continue
        if identity is not None:
            data = _matching_result(path, data, identity)
            if data is None:
                missing.append(path.stem)
                continue
        if data['schema'] == 'reward-shaper/1':
            adapt_legacy(data)
        last = data['frames'][-1]
        label = last.get('task_outcome') or '未标注'
        terms.update({k: spec.get('label', k) for k, spec in data['header']['rewards'].items()})
        groups[label].append(data['summary'])
    rows = []
    for label, summaries in groups.items():
        rows.append({
            'outcome': label, 'episodes': len(summaries),
            'return': _summary([s['return'] for s in summaries if s.get('return') is not None]),
            'terms': {term: _summary([s['reward_sums'][term] for s in summaries
                                      if (s.get('reward_sums') or {}).get(term) is not None]) for term in terms},
        })
    return {'episodes': len(paths), 'missing': missing, 'incomplete': incomplete, 'terms': terms, 'groups': rows}
