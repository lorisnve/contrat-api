"""Fail on game-key patterns in the built frontend, tracked files or reachable history.

Only file names and commit IDs are printed, never matched secret values.
"""
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
PATTERN = r'fsq_[A-Za-z0-9_-]{30,}'
KEY = re.compile(PATTERN.encode())


def run_git(*args):
    return subprocess.run(['git', *args], cwd=ROOT, capture_output=True, check=False)


def main():
    failed = False
    bundle = ROOT / 'frontend' / 'dist'
    if not bundle.is_dir():
        print('ERROR: frontend/dist absent; build the frontend before scanning.')
        return 1
    for path in bundle.rglob('*'):
        if path.is_file() and KEY.search(path.read_bytes()):
            print('Potential game key in bundle file:', path.relative_to(ROOT))
            failed = True
    tracked = run_git('grep', '-I', '-l', '-E', '-e', PATTERN, '--', '.')
    if tracked.returncode not in (0, 1):
        print('ERROR: tracked-file scan failed.')
        return 1
    if tracked.returncode == 0:
        print('Potential game key in tracked files; filenames only:')
        print(tracked.stdout.decode('utf-8', errors='replace'))
        failed = True
    shallow = run_git('rev-parse', '--is-shallow-repository')
    if shallow.returncode or shallow.stdout.strip() != b'false':
        print('ERROR: complete reachable history is required; use checkout fetch-depth: 0.')
        return 1
    history = run_git('rev-list', '--all')
    if history.returncode:
        print('ERROR: history could not be enumerated.')
        return 1
    commits = history.stdout.decode().splitlines()
    for commit in commits:
        result = run_git('grep', '-I', '-l', '-E', '-e', PATTERN, commit, '--', '.')
        if result.returncode not in (0, 1):
            print('ERROR: history scan failed at', commit)
            return 1
        if result.returncode == 0:
            print('Potential game key in history; commit and filenames only:')
            print(result.stdout.decode('utf-8', errors='replace'))
            failed = True
    print('Game-key scan:', 'FAILED' if failed else 'PASS', '| reachable commits:', len(commits))
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())
