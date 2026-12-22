"""Create a local viewer environment on first use, then serve bundled or user data."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import venv


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data', type=Path, help='Run directory or directory containing multiple runs')
    parser.add_argument('--port', type=int, default=18765)
    parser.add_argument('--install-only', action='store_true')
    parser.add_argument('--reinstall', action='store_true', help='Repair the bundled viewer environment')
    args = parser.parse_args()
    if sys.version_info < (3, 11):
        parser.error('Python 3.11 or newer is required.')
    if not 1 <= args.port <= 65535:
        parser.error('--port must be between 1 and 65535.')
    root = Path(__file__).resolve().parent
    data = args.data.resolve() if args.data else root / 'recordings'
    if not data.is_dir():
        parser.error(f'Data directory does not exist: {data}')
    wheels = list((root / 'wheel').glob('reward_shaper-*.whl'))
    if len(wheels) != 1:
        parser.error('Expected exactly one Reward-Shaper wheel in wheel/. Extract the complete ZIP.')
    env = root / '.viewer-venv'
    python = env / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    marker = env / '.reward-shaper-installed'
    child_env = {k: v for k, v in os.environ.items() if k not in ('PYTHONPATH', 'PYTHONHOME')}
    if not python.exists():
        print('Creating .viewer-venv ...', flush=True)
        venv.EnvBuilder(with_pip=True).create(env)
    if args.reinstall or not marker.exists():
        print('Installing viewer dependencies (first use requires Internet access) ...', flush=True)
        subprocess.run([str(python), '-m', 'pip', 'install', str(wheels[0]) + '[viewer]'],
                       env=child_env, check=True)
        marker.write_text(wheels[0].name + '\n', encoding='utf-8')
    if args.install_only:
        print('Installation complete. Run start.py again to open the viewer.')
        return
    print(f'Open http://127.0.0.1:{args.port} in your browser. Press Ctrl+C to stop.', flush=True)
    subprocess.run([str(python), '-m', 'reward_shaper.cli', 'serve', str(data), '--port', str(args.port)],
                   env=child_env, check=True)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (OSError, subprocess.CalledProcessError) as exc:
        print(f'Unable to start Reward-Shaper: {exc}', file=sys.stderr)
        sys.exit(1)
