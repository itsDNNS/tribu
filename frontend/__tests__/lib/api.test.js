import {
  apiLogin, apiRegister, apiLogout, apiGetMe, apiUpdateProfileImage,
  apiGetMyFamilies, apiGetMembers, apiSetAdult, apiSetRole,
  apiGetDashboard, apiGetEvents, apiCreateEvent, apiAddBirthday,
  apiGetContacts, apiImportContactsCsv,
  apiExportCalendarIcs, apiImportCalendarIcs, apiExportContactsCsv, apiDownloadBackup,
  apiGetActivity,
  apiCreateQuickCapture, apiGetQuickCaptureInbox, apiConvertQuickCapture, apiDismissQuickCapture,
  apiGetSetupChecklist, apiDismissSetupChecklist, apiResetSetupChecklist, apiCompleteSetupChecklistStep,
  apiGetHouseholdTemplates, apiCreateHouseholdTemplate, apiUpdateHouseholdTemplate, apiDeleteHouseholdTemplate, apiApplyHouseholdTemplate,
  apiGetTasks, apiCreateTask, apiUpdateTask, apiDeleteTask,
  apiGetShoppingStoreLinks, apiCreateShoppingStoreLink, apiUpdateShoppingStoreLink, apiDeleteShoppingStoreLink,
  apiListRecipes, apiCreateRecipe, apiUpdateRecipe, apiDeleteRecipe, apiAddRecipeIngredientsToShopping,
  apiDisplayDashboard, apiDeleteShoppingItem,
} from '../../lib/api';

beforeEach(() => {
  global.fetch = jest.fn(() =>
    Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 1 }) }),
  );
});

afterEach(() => jest.restoreAllMocks());

function lastCall() {
  return global.fetch.mock.calls[global.fetch.mock.calls.length - 1];
}

describe('Display API', () => {
  it('gives up on a hanging request so the wall keeps its last data', async () => {
    global.fetch = jest.fn((_url, { signal }) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
    }));
    jest.useFakeTimers();
    try {
      const pending = apiDisplayDashboard('tribu_display_x');
      jest.advanceTimersByTime(15 * 1000);
      await expect(pending).resolves.toEqual({ ok: false, status: 0, data: null });
    } finally {
      jest.useRealTimers();
    }
  });

  it('treats a cut-off answer as offline but keeps error statuses', async () => {
    global.fetch = jest.fn(() => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new Error('aborted')) }));
    await expect(apiDisplayDashboard('tribu_display_x')).resolves.toEqual({ ok: false, status: 0, data: null });
    global.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 401, json: () => Promise.reject(new SyntaxError('not json')) }));
    await expect(apiDisplayDashboard('tribu_display_x')).resolves.toEqual({ ok: false, status: 401, data: null });
  });
});

describe('Shopping store links API', () => {
  it('lists store links for a family', async () => {
    await apiGetShoppingStoreLinks(7);
    const [url, opts] = lastCall();
    expect(url).toBe('/api/shopping/store-links?family_id=7');
    expect(opts?.method).toBeUndefined();
  });

  it('creates a store link', async () => {
    await apiCreateShoppingStoreLink({ family_id: 7, name: 'Store', url_template: 'https://example.com/?q={query}' });
    const [url, opts] = lastCall();
    expect(url).toBe('/api/shopping/store-links');
    expect(opts.method).toBe('POST');
  });

  it('updates a store link', async () => {
    await apiUpdateShoppingStoreLink(4, { name: 'Store' });
    const [url, opts] = lastCall();
    expect(url).toBe('/api/shopping/store-links/4');
    expect(opts.method).toBe('PATCH');
  });

  it('deletes a store link', async () => {
    await apiDeleteShoppingStoreLink(4);
    const [url, opts] = lastCall();
    expect(url).toBe('/api/shopping/store-links/4');
    expect(opts.method).toBe('DELETE');
  });
});

it('a shopping item is deleted with its expected state in the body, also while the page unloads', async () => {
  const body = { expected_state: { list_id: 10, notes: 'Oat' } };
  await apiDeleteShoppingItem(5, body, { keepalive: true });
  const [url, opts] = lastCall();
  expect(url).toBe('/api/shopping/items/5');
  expect(opts).toMatchObject({ method: 'DELETE', keepalive: true, headers: { 'Content-Type': 'application/json' } });
  expect(JSON.parse(opts.body)).toEqual(body);
});

describe('Auth API', () => {
  it('apiLogin sends POST to /api/auth/login', async () => {
    const result = await apiLogin('a@b.c', 'pw');
    expect(result.ok).toBe(true);
    const [url, opts] = lastCall();
    expect(url).toBe('/api/auth/login');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ email: 'a@b.c', password: 'pw' });
  });

  it('apiRegister sends POST to /api/auth/register', async () => {
    await apiRegister('a@b.c', 'pw', 'Dennis', 'TestFam');
    const [url, opts] = lastCall();
    expect(url).toBe('/api/auth/register');
    expect(JSON.parse(opts.body)).toMatchObject({ email: 'a@b.c', display_name: 'Dennis' });
  });

  it('apiLogout sends POST', async () => {
    await apiLogout();
    expect(lastCall()[0]).toBe('/api/auth/logout');
  });

  it('apiLogout waits for an in-flight refresh before clearing the session', async () => {
    const pendingRefresh = {};
    pendingRefresh.promise = new Promise((resolve) => { pendingRefresh.resolve = resolve; });
    global.fetch = jest.fn((url) => {
      if (url === '/api/auth/refresh') return pendingRefresh.promise;
      if (url === '/api/auth/me') return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'expired' }) });
      if (url === '/api/auth/logout') return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ id: 1 }) });
    });

    const me = apiGetMe();
    await Promise.resolve();
    await Promise.resolve();
    const logout = apiLogout();
    await Promise.resolve();

    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['/api/auth/me', '/api/auth/refresh']);

    pendingRefresh.resolve({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'invalid' }) });
    await Promise.all([me, logout]);

    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['/api/auth/me', '/api/auth/refresh', '/api/auth/logout']);
  });

  it('apiLogout prevents retries after a successful in-flight refresh', async () => {
    const pendingRefresh = {};
    pendingRefresh.promise = new Promise((resolve) => { pendingRefresh.resolve = resolve; });
    global.fetch = jest.fn((url) => {
      if (url === '/api/auth/refresh') return pendingRefresh.promise;
      if (url === '/api/auth/me') return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'expired' }) });
      if (url === '/api/auth/logout') return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ id: 1 }) });
    });

    const me = apiGetMe();
    await Promise.resolve();
    await Promise.resolve();
    const logout = apiLogout();
    await Promise.resolve();

    pendingRefresh.resolve({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) });
    const [meResult] = await Promise.all([me, logout]);

    expect(meResult.status).toBe(401);
    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['/api/auth/me', '/api/auth/refresh', '/api/auth/logout']);
  });

  it('apiLogout blocks new refresh attempts while logout is in flight', async () => {
    const pendingLogout = {};
    pendingLogout.promise = new Promise((resolve) => { pendingLogout.resolve = resolve; });
    global.fetch = jest.fn((url) => {
      if (url === '/api/auth/logout') return pendingLogout.promise;
      if (url === '/api/auth/me') return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'expired' }) });
      if (url === '/api/auth/refresh') return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) });
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ id: 1 }) });
    });

    const logout = apiLogout();
    await Promise.resolve();
    const me = await apiGetMe();

    expect(me.status).toBe(401);
    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual(['/api/auth/logout', '/api/auth/me']);

    pendingLogout.resolve({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) });
    await logout;
  });

  it('shares one refresh request across concurrent expired access cookie responses', async () => {
    const pendingRefresh = {};
    pendingRefresh.promise = new Promise((resolve) => { pendingRefresh.resolve = resolve; });
    const attempts = new Map();
    global.fetch = jest.fn((url) => {
      if (url === '/api/auth/refresh') return pendingRefresh.promise;
      const count = attempts.get(url) || 0;
      attempts.set(url, count + 1);
      if (url === '/api/auth/me') {
        if (count === 0) return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'expired' }) });
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ email: 'session@example.com' }) });
      }
      if (url === '/api/dashboard/summary?family_id=7') {
        if (count === 0) return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'expired' }) });
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ today: [] }) });
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ id: 1 }) });
    });

    const me = apiGetMe();
    const dashboard = apiGetDashboard('7');
    await Promise.resolve();
    await Promise.resolve();

    expect(global.fetch.mock.calls.filter(([url]) => url === '/api/auth/refresh')).toHaveLength(1);

    pendingRefresh.resolve({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) });
    const results = await Promise.all([me, dashboard]);

    expect(results.map((result) => result.status)).toEqual([200, 200]);
    expect(results[0].data).toEqual({ email: 'session@example.com' });
    expect(results[1].data).toEqual({ today: [] });
    expect(global.fetch.mock.calls.filter(([url]) => url === '/api/auth/refresh')).toHaveLength(1);
  });

  it('apiGetMe refreshes once and retries after an expired access cookie', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'expired' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ email: 'session@example.com' }) });

    const result = await apiGetMe();

    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ email: 'session@example.com' });
    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/auth/me',
      '/api/auth/refresh',
      '/api/auth/me',
    ]);
    expect(global.fetch.mock.calls[1][1].method).toBe('POST');
    expect(global.fetch.mock.calls[1][1].credentials).toBe('include');
  });

  it('retries once after a stale refresh failure in case another context refreshed cookies', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'expired' }) })
      .mockResolvedValueOnce({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'invalid' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ email: 'session@example.com' }) });

    const result = await apiGetMe();

    expect(result.ok).toBe(true);
    expect(result.data).toEqual({ email: 'session@example.com' });
    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/auth/me',
      '/api/auth/refresh',
      '/api/auth/me',
    ]);
  });

  it('does not start another refresh when the single retry remains unauthorized', async () => {
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'expired' }) })
      .mockResolvedValueOnce({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'invalid' }) })
      .mockResolvedValueOnce({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'still expired' }) });

    const result = await apiGetMe();

    expect(result.ok).toBe(false);
    expect(result.status).toBe(401);
    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/auth/me',
      '/api/auth/refresh',
      '/api/auth/me',
    ]);
  });


  it('download helpers refresh once before retrying raw responses', async () => {
    const finalResponse = { ok: true, status: 200, blob: () => Promise.resolve(new Blob(['ok'])) };
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) })
      .mockResolvedValueOnce(finalResponse);

    const result = await apiExportCalendarIcs('9');

    expect(result).toBe(finalResponse);
    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/calendar/events/export.ics?family_id=9',
      '/api/auth/refresh',
      '/api/calendar/events/export.ics?family_id=9',
    ]);
  });

  it('backup downloads use the shared raw session retry path', async () => {
    const finalResponse = { ok: true, status: 200, blob: () => Promise.resolve(new Blob(['backup'])) };
    global.fetch = jest.fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ status: 'ok' }) })
      .mockResolvedValueOnce(finalResponse);

    const result = await apiDownloadBackup('latest.dump');

    expect(result).toBe(finalResponse);
    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
      '/api/admin/backup/latest.dump/download',
      '/api/auth/refresh',
      '/api/admin/backup/latest.dump/download',
    ]);
  });

  it('apiUpdateProfileImage sends PATCH', async () => {
    await apiUpdateProfileImage('data:image/png;base64,...');
    const [url, opts] = lastCall();
    expect(url).toBe('/api/auth/me/profile-image');
    expect(opts.method).toBe('PATCH');
  });
});

describe('Families API', () => {
  it('apiGetMyFamilies', async () => {
    await apiGetMyFamilies();
    expect(lastCall()[0]).toBe('/api/families/me');
  });

  it('apiGetMembers', async () => {
    await apiGetMembers('5');
    expect(lastCall()[0]).toBe('/api/families/5/members');
  });

  it('apiSetAdult sends PATCH', async () => {
    await apiSetAdult('2', '3', true);
    const [url, opts] = lastCall();
    expect(url).toBe('/api/families/2/members/3/adult');
    expect(JSON.parse(opts.body)).toEqual({ is_adult: true });
  });

  it('apiSetRole sends PATCH', async () => {
    await apiSetRole('2', '3', 'admin');
    const [url, opts] = lastCall();
    expect(url).toBe('/api/families/2/members/3/role');
    expect(JSON.parse(opts.body)).toEqual({ role: 'admin' });
  });
});

describe('Dashboard API', () => {
  it('apiGetDashboard includes family_id', async () => {
    await apiGetDashboard('7');
    expect(lastCall()[0]).toBe('/api/dashboard/summary?family_id=7');
  });

  it('apiGetActivity includes family_id and pagination', async () => {
    await apiGetActivity('7', 5, 10);
    expect(lastCall()[0]).toBe('/api/activity?family_id=7&limit=5&offset=10');
  });

  it('quick capture API supports create, list, convert, and dismiss', async () => {
    await apiCreateQuickCapture({ family_id: 7, text: 'Buy milk' });
    expect(lastCall()[0]).toBe('/api/quick-capture');
    expect(lastCall()[1].method).toBe('POST');

    await apiGetQuickCaptureInbox('7', 6, 2);
    expect(lastCall()[0]).toBe('/api/quick-capture/inbox?family_id=7&limit=6&offset=2');

    await apiConvertQuickCapture(11, { target_type: 'task' });
    expect(lastCall()[0]).toBe('/api/quick-capture/inbox/11/convert');
    expect(lastCall()[1].method).toBe('POST');

    await apiDismissQuickCapture(11);
    expect(lastCall()[0]).toBe('/api/quick-capture/inbox/11/dismiss');
    expect(lastCall()[1].method).toBe('POST');
  });

  it('setup checklist API supports status, dismiss, reset, and manual completion', async () => {
    await apiGetSetupChecklist('7');
    expect(lastCall()[0]).toBe('/api/setup-checklist?family_id=7');

    await apiDismissSetupChecklist(7);
    expect(lastCall()[0]).toBe('/api/setup-checklist/dismiss');
    expect(lastCall()[1].method).toBe('POST');
    expect(JSON.parse(lastCall()[1].body)).toEqual({ family_id: 7 });

    await apiResetSetupChecklist(7);
    expect(lastCall()[0]).toBe('/api/setup-checklist/reset');
    expect(lastCall()[1].method).toBe('POST');

    await apiCompleteSetupChecklistStep(7, 'backup_guidance');
    expect(lastCall()[0]).toBe('/api/setup-checklist/steps/backup_guidance/complete');
    expect(lastCall()[1].method).toBe('POST');
    expect(JSON.parse(lastCall()[1].body)).toEqual({ family_id: 7 });
  });

  it('household templates API supports CRUD and built-in/custom apply', async () => {
    await apiGetHouseholdTemplates('7');
    expect(lastCall()[0]).toBe('/api/household-templates?family_id=7');

    await apiCreateHouseholdTemplate({ family_id: 7, name: 'Weekend reset' });
    expect(lastCall()[0]).toBe('/api/household-templates');
    expect(lastCall()[1].method).toBe('POST');

    await apiUpdateHouseholdTemplate(12, { name: 'Updated' });
    expect(lastCall()[0]).toBe('/api/household-templates/12');
    expect(lastCall()[1].method).toBe('PATCH');

    await apiDeleteHouseholdTemplate(12);
    expect(lastCall()[0]).toBe('/api/household-templates/12');
    expect(lastCall()[1].method).toBe('DELETE');

    await apiApplyHouseholdTemplate({ id: 'school-morning', is_builtin: true }, { family_id: 7, target_date: '2026-05-04' });
    expect(lastCall()[0]).toBe('/api/household-templates/builtin/school-morning/apply');
    expect(lastCall()[1].method).toBe('POST');

    await apiApplyHouseholdTemplate({ id: 'custom-template-id', is_builtin: false }, { target_date: '2026-05-04' });
    expect(lastCall()[0]).toBe('/api/household-templates/custom-template-id/apply');
    expect(lastCall()[1].method).toBe('POST');
  });
});

describe('Calendar API', () => {
  it('apiGetEvents unwraps paginated response', async () => {
    const events = [{ id: 1, title: 'Test' }];
    global.fetch = jest.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ items: events, total: 1, offset: 0, limit: 50 }) }),
    );
    const result = await apiGetEvents('1');
    expect(lastCall()[0]).toBe('/api/calendar/events?family_id=1');
    expect(result.data).toEqual(events);
  });

  it('apiCreateEvent sends POST', async () => {
    await apiCreateEvent({ family_id: 1, title: 'Test' });
    const [url, opts] = lastCall();
    expect(url).toBe('/api/calendar/events');
    expect(opts.method).toBe('POST');
  });

  it('apiAddBirthday sends POST', async () => {
    await apiAddBirthday({ family_id: 1, person_name: 'Max', month: 3, day: 15 });
    expect(lastCall()[0]).toBe('/api/birthdays');
  });
});

describe('Contacts API', () => {
  it('apiGetContacts', async () => {
    await apiGetContacts('1');
    expect(lastCall()[0]).toBe('/api/contacts?family_id=1');
  });

  it('apiImportContactsCsv sends POST', async () => {
    await apiImportContactsCsv(1, 'Name,Email\nMax,max@test.de');
    const [, opts] = lastCall();
    expect(JSON.parse(opts.body)).toMatchObject({ family_id: 1 });
  });
});

describe('Calendar ICS Import/Export API', () => {
  it('apiExportCalendarIcs fetches GET with family_id', async () => {
    await apiExportCalendarIcs('3');
    const [url, opts] = lastCall();
    expect(url).toBe('/api/calendar/events/export.ics?family_id=3');
    expect(opts?.method).toBeUndefined(); // GET is default
  });

  it('apiImportCalendarIcs sends POST with ics_text', async () => {
    await apiImportCalendarIcs(1, 'BEGIN:VCALENDAR...');
    const [url, opts] = lastCall();
    expect(url).toBe('/api/calendar/events/import-ics');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ family_id: 1, ics_text: 'BEGIN:VCALENDAR...' });
  });
});

describe('Contacts CSV Export API', () => {
  it('apiExportContactsCsv fetches GET with family_id', async () => {
    await apiExportContactsCsv('4');
    const [url, opts] = lastCall();
    expect(url).toBe('/api/contacts/export.csv?family_id=4');
    expect(opts?.method).toBeUndefined();
  });
});

describe('Tasks API', () => {
  it('apiGetTasks unwraps paginated response', async () => {
    const tasks = [{ id: 1, title: 'Do laundry' }];
    global.fetch = jest.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ items: tasks, total: 1, offset: 0, limit: 50 }) }),
    );
    const result = await apiGetTasks('2');
    expect(lastCall()[0]).toBe('/api/tasks?family_id=2');
    expect(result.data).toEqual(tasks);
  });

  it('apiCreateTask reports a lost connection and allows a retry', async () => {
    const task = { family_id: 1, title: 'Do laundry' };
    global.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await apiCreateTask(task)).toMatchObject({ ok: false, status: 0, data: { detail: { code: 'NO_CONNECTION' } } });
    expect((await apiCreateTask(task)).ok).toBe(true);
    const [url, opts] = lastCall();
    expect(url).toBe('/api/tasks');
    expect(opts.method).toBe('POST');
  });

  it('apiUpdateTask sends PATCH', async () => {
    await apiUpdateTask(5, { status: 'done' });
    const [url, opts] = lastCall();
    expect(url).toBe('/api/tasks/5');
    expect(opts.method).toBe('PATCH');
  });

  it('apiDeleteTask sends DELETE', async () => {
    await apiDeleteTask(5);
    const [url, opts] = lastCall();
    expect(url).toBe('/api/tasks/5');
    expect(opts.method).toBe('DELETE');
  });
});

describe('Recipes API', () => {
  it('apiListRecipes includes family_id', async () => {
    await apiListRecipes('7');
    expect(lastCall()[0]).toBe('/api/recipes?family_id=7');
  });

  it('apiCreateRecipe sends POST', async () => {
    await apiCreateRecipe({ family_id: 1, title: 'Pasta' });
    const [url, opts] = lastCall();
    expect(url).toBe('/api/recipes');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toMatchObject({ family_id: 1, title: 'Pasta' });
  });

  it('apiUpdateRecipe sends PATCH', async () => {
    await apiUpdateRecipe(5, { title: 'Soup' });
    const [url, opts] = lastCall();
    expect(url).toBe('/api/recipes/5');
    expect(opts.method).toBe('PATCH');
    expect(JSON.parse(opts.body)).toEqual({ title: 'Soup' });
  });

  it('apiDeleteRecipe sends DELETE', async () => {
    await apiDeleteRecipe(5);
    const [url, opts] = lastCall();
    expect(url).toBe('/api/recipes/5');
    expect(opts.method).toBe('DELETE');
  });

  it('apiAddRecipeIngredientsToShopping sends selected ingredient names and optional servings', async () => {
    await apiAddRecipeIngredientsToShopping(5, 9, ['Flour']);
    const [url, opts] = lastCall();
    expect(url).toBe('/api/recipes/5/add-to-shopping');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ shopping_list_id: 9, ingredient_names: ['Flour'] });

    await apiAddRecipeIngredientsToShopping(5, 9, ['Flour'], 6);
    expect(JSON.parse(lastCall()[1].body)).toEqual({ shopping_list_id: 9, ingredient_names: ['Flour'], servings: 6 });
  });
});

describe('calendar range pagination',()=>{
 it('loads subsequent pages for a range, keeping recurring occurrences',async()=>{
  const first=Array.from({length:50},(_,i)=>({id:1,starts_at:`occurrence-${i}`}));
  global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({items:first,total:52})}).mockResolvedValueOnce({ok:true,json:async()=>({items:[{id:1,starts_at:'occurrence-50'},{id:2}],total:52})});
  const result=await apiGetEvents(7,'2026-09-01','2026-11-01');expect(result.data).toHaveLength(52);expect(global.fetch.mock.calls[1][0]).toContain('&offset=50&limit=200');
 });
 it('reports a failed later page instead of silently truncating the agenda',async()=>{
  global.fetch.mockResolvedValueOnce({ok:true,json:async()=>({items:[{id:1}],total:2})}).mockResolvedValueOnce({ok:false,status:503,json:async()=>({detail:'retry'})});
  const result=await apiGetEvents(7,'2026-09-01','2026-11-01');expect(result.ok).toBe(false);
 });
});
