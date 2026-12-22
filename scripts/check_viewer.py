"""Exercise the built viewer, including mutations, on disposable recordings."""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen

from reward_shaper.demo import generate_demo

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fixture', action='append', default=[], type=Path,
                        help='Optional run directory relative to recordings/ for compatibility tests')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='reward-shaper-web-') as work:
        directory = Path(work)
        library = directory / 'fixtures'
        demo = '00-' + directory.name
        generate_demo(library / demo)
        generate_demo(directory / 'short', episodes=2, steps=40)
        (directory / 'short/baseline').rename(library / 'z-delete-test')
        subprocess.run([sys.executable, str(ROOT / 'examples/state_only.py'),
                        '--output', str(library / 'state-only')], check=True)
        for fixture in args.fixture:
            if fixture.is_absolute() or '..' in fixture.parts or not fixture.parts:
                parser.error('Expected a relative fixture path')
            shutil.copytree(ROOT / 'recordings' / fixture, library / fixture,
                            ignore=shutil.ignore_patterns('.trash'))
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        url = f'http://127.0.0.1:{port}'
        server = subprocess.Popen([sys.executable, '-m', 'reward_shaper.cli', 'serve',
                                   str(library), '--port', str(port)], stdout=subprocess.DEVNULL)
        try:
            for _ in range(100):
                if server.poll() is not None:
                    raise RuntimeError('Viewer exited during startup')
                try:
                    with urlopen(url + '/api/catalog', timeout=1) as response:
                        if not any(run['id'] == demo + '/baseline' for run in json.load(response)['runs']):
                            raise RuntimeError('Viewer did not open the temporary data directory')
                        break
                except OSError:
                    time.sleep(.1)
            else:
                raise TimeoutError('Local viewer did not start')
            with urlopen(url, timeout=3):
                pass
            subprocess.run([shutil.which('npm') or 'npm', 'test'], cwd=ROOT / 'web', check=True,
                           env={**os.environ, 'REWARD_SHAPER_DELETION_TEST': '1',
                                'REWARD_SHAPER_PROFILE_TEST': '1', 'REWARD_SHAPER_URL': url})
        finally:
            server.terminate()
            server.wait(timeout=10)


if __name__ == '__main__':
    main()
