/** @jest-environment node */
const { request } = require('@playwright/test');

jest.mock('@playwright/test', () => ({ defineConfig: config => config, devices: {}, request: { newContext: jest.fn() } }));

const env = process.env;

afterEach(() => {
  process.env = env;
  jest.useRealTimers();
  request.newContext.mockReset();
});

it.each([false, true])('config owns a web server only when configured (%s)', enabled => {
  process.env = { ...env, BASE_URL: 'http://localhost:3217', E2E_WEB_SERVER_URL: 'http://localhost:3218', CI: '1' };
  delete process.env.E2E_WEB_SERVER_COMMAND;
  if (enabled) process.env.E2E_WEB_SERVER_COMMAND = 'local-test-server';
  jest.isolateModules(() => {
    const config = require('../playwright.config');
    expect(config.use.baseURL).toBe('http://localhost:3217');
    expect(config.webServer).toEqual(enabled ? expect.objectContaining({ command: 'local-test-server', url: 'http://localhost:3218', timeout: 300000, reuseExistingServer: false }) : undefined);
  });
});

it.each([false, true])('waits for health before setup, or stops on timeout (%s)', async healthy => {
  jest.useFakeTimers();
  process.env = { ...env, E2E_BACKEND_HEALTH_URL: 'http://localhost:8217/health', E2E_BACKEND_HEALTH_TIMEOUT_MS: healthy ? '2000' : '1000' };
  const get = jest.fn().mockResolvedValueOnce({ ok: () => false, status: () => 503 })
    .mockResolvedValueOnce({ ok: () => true })
    .mockResolvedValueOnce({ json: async () => ({ needs_setup: false }) });
  const dispose = jest.fn();
  request.newContext.mockResolvedValue({ get, dispose });
  const setup = require('../e2e/global-setup')({ projects: [{ use: { baseURL: 'http://localhost:3217' } }] });
  const result = healthy ? expect(setup).resolves.toBeUndefined() : expect(setup).rejects.toThrow('Timed out waiting for http://localhost:8217/health');
  await jest.advanceTimersByTimeAsync(0);
  expect(get.mock.calls.map(([url]) => url)).toEqual(['http://localhost:8217/health']);
  await jest.advanceTimersByTimeAsync(1000);
  await result;
  expect(get.mock.calls.map(([url]) => url)).toEqual(healthy ? ['http://localhost:8217/health', 'http://localhost:8217/health', '/api/setup/status'] : ['http://localhost:8217/health']);
  expect(dispose).toHaveBeenCalledTimes(healthy ? 3 : 1);
});
