import os
import re
import subprocess
from pathlib import Path

import yaml


ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = ROOT / '.github/workflows'


def read_e2e_workflow():
    return (WORKFLOWS / 'e2e.yml').read_text()


def named_step_block(workflow_text, step_name):
    match = re.search(
        rf'(?m)^      - name: {re.escape(step_name)}\n(?P<body>(?:        .*\n)*)',
        workflow_text,
    )
    assert match is not None, f'Missing workflow step: {step_name}'
    return match.group('body')


def test_e2e_workflow_declares_read_only_permissions():
    assert yaml.safe_load(read_e2e_workflow())['permissions'] == {'contents': 'read'}


def test_e2e_workflow_delegates_server_lifecycle_to_playwright():
    steps = yaml.safe_load(read_e2e_workflow())['jobs']['e2e']['steps']
    run_step = next(step for step in steps if step.get('name') == 'Run E2E tests')
    assert run_step['run'] == 'npx playwright test'
    expected_env = {
        'BASE_URL': 'http://localhost:3000',
        'E2E_WEB_SERVER_URL': 'http://localhost:3000',
        'E2E_BACKEND_HEALTH_URL': 'http://localhost:8000/health',
        'E2E_WEB_SERVER_COMMAND': 'docker compose -f ../docker/docker-compose.yml -f ../docker/docker-compose.dev.yml up --build',
    }
    assert expected_env.items() <= run_step['env'].items()
    assert not any(re.search(r'\bdocker compose\b.*\b(?:up|down)\b', step.get('run', ''), re.S) for step in steps)


def test_e2e_workflow_keeps_failure_artifacts():
    workflow_text = read_e2e_workflow()
    report_step = named_step_block(workflow_text, 'Upload test report')
    trace_step = named_step_block(workflow_text, 'Upload traces on failure')

    assert '        if: always()\n' in report_step
    assert '          path: frontend/playwright-report/\n' in report_step
    assert '        if: failure()\n' in trace_step
    assert '          path: frontend/test-results/\n' in trace_step


def test_local_runner_delegates_server_lifecycle_to_playwright(tmp_path):
    npx = tmp_path / 'npx'
    npx.write_text('#!/bin/sh\nprintf "%s\\n" "$E2E_WEB_SERVER_COMMAND" "$E2E_BACKEND_HEALTH_URL" "$E2E_WEB_SERVER_URL" "$@"\n')
    npx.chmod(0o700)
    result = subprocess.run(['bash', str(ROOT / 'scripts/e2e-local.sh'), '--project=Mobile Chrome'],
        env={'PATH': f'{tmp_path}:{os.defpath}', 'BACKEND_PORT': '8217', 'FRONTEND_PORT': '3217'}, check=True, capture_output=True, text=True)
    assert result.stdout.splitlines() == ['../scripts/e2e-local-services.sh', 'http://localhost:8217/health',
        'http://localhost:3217', 'playwright', 'test', '--project=Mobile Chrome']
    local_services = (ROOT / 'scripts/e2e-local-services.sh').read_text()
    assert 'wait_for_url "$BACKEND_URL/health" "backend"' in local_services
    assert 'npx next dev -p "$FRONTEND_PORT"' in local_services
