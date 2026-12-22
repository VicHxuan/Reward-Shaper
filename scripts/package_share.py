"""Build a self-contained share ZIP (Python dependencies installed on first use).

Run with the SDK environment: .venv/bin/python scripts/package_share.py
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = '0.5.0'
NAME = f'Reward-Shaper-{VERSION}-share'


def main():
    target = ROOT / 'dist' / f'{NAME}.zip'
    if target.exists():
        raise SystemExit(f'Refusing to overwrite existing deliverable: {target}')
    wheel = ROOT / 'dist' / f'reward_shaper-{VERSION}-py3-none-any.whl'
    # Refuse a stale wheel: ship exactly the Python code and viewer in source/.
    with zipfile.ZipFile(wheel) as archive:
        for path in (ROOT / 'src/reward_shaper').rglob('*'):
            if path.is_file() and '__pycache__' not in path.parts:
                name = path.relative_to(ROOT / 'src').as_posix()
                if archive.read(name) != path.read_bytes():
                    raise SystemExit(f'Wheel is stale; rebuild before packaging: {name}')
    with tempfile.TemporaryDirectory(prefix='reward-shaper-share-') as temporary:
        bundle = Path(temporary) / NAME
        bundle.mkdir()
        for file in ('README.md', 'start.py'):
            shutil.copy2(ROOT / 'share' / file, bundle / file)
        (bundle / 'wheel').mkdir()
        shutil.copy2(wheel, bundle / 'wheel' / wheel.name)
        source = bundle / 'source'
        source.mkdir()
        ignore = shutil.ignore_patterns('__pycache__', '*.pyc', '*.egg-info', 'node_modules',
                                       '.pytest_cache', 'test-results', 'playwright-report')
        # Legacy project walkthroughs and their screenshots stay in the development repo.
        def share_ignore(path, entries):
            names = set(ignore(path, entries))
            if Path(path) == ROOT / 'docs':
                names.update({'graft.md', 'pokrion.md', 'validation-v02.md'})
            elif Path(path) == ROOT / 'docs/images':
                names.update({'graft-profile-comparison.png', 'pokrion-replay.png', 'stacked-rewards.png'})
            return names

        for directory in ('src', 'web', 'docs', 'examples', 'skills', 'scripts', 'share'):
            shutil.copytree(ROOT / directory, source / directory, ignore=share_ignore)
        shutil.copytree(ROOT / 'tests', source / 'tests', ignore=ignore)
        for file in ('README.md', 'pyproject.toml', 'DESIGN.md', 'PRODUCT.md', '.gitignore'):
            shutil.copy2(ROOT / file, source / file)
        env = {k: v for k, v in os.environ.items() if k not in ('PYTHONPATH', 'PYTHONHOME')}
        env['PYTHONDONTWRITEBYTECODE'] = '1'
        subprocess.run([sys.executable, '-m', 'reward_shaper.cli', 'demo', '--output',
                        str(bundle / 'recordings/spatial-demo'), '--episodes', '3', '--steps', '600'],
                       check=True, env=env)
        subprocess.run([sys.executable, str(source / 'examples/state_only.py'), '--output',
                        str(bundle / 'recordings/state-only')], check=True, env=env)
        info = {'name': 'Reward-Shaper', 'version': VERSION, 'python': '>=3.11',
                'first_install_requires_internet': True, 'viewer_works_offline_after_install': True,
                'data': 'Synthetic spatial demo and state-only example; no private recordings',
                'source_included': True, 'training_projects_included': False,
                'wheel_sha256': hashlib.sha256(wheel.read_bytes()).hexdigest()}
        (bundle / 'PACKAGE-INFO.json').write_text(json.dumps(info, indent=2) + '\n', encoding='utf-8')
        sums = []
        for path in sorted(bundle.rglob('*')):
            if path.is_file():
                sums.append(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.relative_to(bundle).as_posix()}')
        (bundle / 'SHA256SUMS.txt').write_text('\n'.join(sums) + '\n', encoding='utf-8')
        with zipfile.ZipFile(target, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for path in sorted(bundle.rglob('*')):
                if path.is_file():
                    archive.write(path, path.relative_to(bundle.parent))
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_suffix('.zip.sha256').write_text(f'{digest}  {target.name}\n', encoding='utf-8')
    print(f'{target}\n{target.stat().st_size:,} bytes\nSHA256 {digest}')


if __name__ == '__main__':
    main()
