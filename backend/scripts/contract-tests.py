"""Start the real Express app with a test-only engine and test both OpenAPI files."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.error
import urllib.request

import schemathesis

BACKEND = Path(__file__).resolve().parents[1]
ARTIFACTS = BACKEND.parent / 'artifacts' / 'contracts'
BASE = 'http://127.0.0.1:4000/api/v1'
HEADERS = {'Authorization': 'Bearer contract-test-token'}


def scenarios():
    schema = schemathesis.openapi.from_path(BACKEND / 'contracts/seance-05.openapi.yaml')

    def call(path, method='GET', *, status=200, **kwargs):
        case = schema[path][method].Case(**kwargs)
        response = case.call(base_url=BASE, headers=HEADERS, timeout=5)
        assert response.status_code == status, (path, response.status_code, response.text)
        case.validate_response(response)
        return response.json()

    call('/challenges/today')
    game = call('/games', 'POST', status=201, media_type='application/json',
                body={'kind': 'free', 'mode': 'normal', 'levelId': 'fixture-level'})
    params = {'gameId': game['id']}
    call('/games/{gameId}', path_parameters=params)
    call('/games/{gameId}/pause', 'POST', path_parameters=params,
         media_type='application/json', body={'state': {'completed': False}})
    paused = call('/games', query={'status': 'paused', 'page': 1, 'pageSize': 50})
    assert paused['items'][0]['id'] == game['id']
    call('/games/{gameId}/resume', 'POST', path_parameters=params)
    finished = call('/games/{gameId}/finish', 'POST', path_parameters=params,
                    media_type='application/json', body={'state': {'completed': True}})
    assert finished['score'] == 100 and finished['status'] == 'finished'
    ranking = call('/games/leaderboard', query={'scope': 'general'})
    assert ranking['items'][0]['gameId'] == game['id']
    print('All 8 new operations exercised with successful schema-validated responses.', flush=True)
    session_schema = schemathesis.openapi.from_path(BACKEND / 'contracts/session.openapi.yaml')
    session_case = session_schema['/session']['POST'].Case(media_type='application/json', body={'fsqToken': 'contract-test-token'})
    response = session_case.call(base_url='http://127.0.0.1:4000/api', timeout=5)
    assert response.status_code == 200
    session_case.validate_response(response)
    logout = session_schema['/session']['DELETE'].Case()
    response = logout.call(base_url='http://127.0.0.1:4000/api', timeout=5)
    assert response.status_code == 204
    logout.validate_response(response)


def main():
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    with (ARTIFACTS / 'backend.log').open('w', encoding='utf-8') as log:
        env = {**os.environ, 'PORT': '4000'}
        # No shell: works on Windows and Linux; no orphan npm wrapper process.
        server = subprocess.Popen(['node', 'node_modules/tsx/dist/cli.mjs', 'test-support/contract-server.ts'],
                                  cwd=BACKEND, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + 30
            while True:
                if server.poll() is not None:
                    raise RuntimeError('Contract server exited; see artifacts/contracts/backend.log')
                try:
                    with urllib.request.urlopen(urllib.request.Request(BASE + '/leaderboard', headers=HEADERS), timeout=1) as response:
                        if response.status == 200:
                            break
                except (OSError, urllib.error.URLError):
                    if time.monotonic() > deadline:
                        raise RuntimeError('Contract server readiness timed out')
                    time.sleep(0.2)
            scenarios()
            for name in ['classement-v1', 'seance-05.openapi', 'session.openapi']:
                url = 'http://127.0.0.1:4000/api' if name == 'session.openapi' else BASE
                subprocess.run([sys.executable, '-c', 'from schemathesis.cli import schemathesis; schemathesis()', 'run',
                                str(BACKEND / f'contracts/{name}.yaml'), '--url', url,
                                '--header', 'Authorization: Bearer contract-test-token',
                                '--checks', 'all', '--max-examples', '20', '--seed', '20261208',
                                '--phases', 'examples,coverage,fuzzing', '--max-failures', '5',
                                '--report', 'junit', '--report-junit-path', str(ARTIFACTS / f'{name}.xml')],
                               cwd=BACKEND, check=True)
            (ARTIFACTS / 'hub-status.json').write_text(json.dumps({
                'status': 'blocked', 'reason': 'Official hub OpenAPI and integration credentials not supplied',
                'owner': 'Mouedrhiri', 'review_date': '2026-12-08',
                'note': 'The Node tests cover retry against an HTTP stub; this is not official hub contract validation.'
            }, indent=2) + '\n', encoding='utf-8')
        finally:
            server.terminate()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait(timeout=5)


if __name__ == '__main__':
    main()
