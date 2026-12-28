import { isNetworkFailure } from './offline';

const API = '/api';

// A 401 from these is the answer itself, not an expired session.
const NO_REFRESH_PATHS = new Set(['/auth/refresh', '/auth/login', '/auth/login/mfa', '/auth/logout']);

let refreshInFlight = null;
let logoutInFlight = false;

function refreshSession() {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        return await request('/auth/refresh', { method: 'POST' }, false);
      } finally {
        refreshInFlight = null;
      }
    })();
  }
  return refreshInFlight;
}

async function request(path, options = {}, allowRefresh = true) {
  const res = await fetch(`${API}${path}`, { credentials: 'include', ...options });
  let data;
  try { data = await res.json(); } catch { data = null; }

  if (res.status === 401 && allowRefresh && !logoutInFlight && !NO_REFRESH_PATHS.has(path)) {
    await refreshSession();
    if (!logoutInFlight) return request(path, options, false);
  }

  return { ok: res.ok, status: res.status, data };
}

async function rawRequest(path, options = {}, allowRefresh = true) {
  const res = await fetch(`${API}${path}`, { credentials: 'include', ...options });

  if (res.status === 401 && allowRefresh && !logoutInFlight && !NO_REFRESH_PATHS.has(path)) {
    await refreshSession();
    if (!logoutInFlight) return rawRequest(path, options, false);
  }

  return res;
}

// `options` go to fetch, e.g. keepalive for a request that outlives the page.
function post(path, body, options) {
  return request(path, {
    ...options,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// Form submissions can be retried by the user. Queued actions need the rejection.
export function formFailure(error) {
  if (!isNetworkFailure(error)) throw error;
  return { ok: false, status: 0, data: { detail: { code: 'NO_CONNECTION' } } };
}

function patch(path, body, options) {
  return request(path, {
    ...options,
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function del(path, body, options) {
  const opts = { ...options, method: 'DELETE' };
  if (body) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  return request(path, opts);
}

// Health
export function apiGetHealth() {
  return request('/health');
}

// Auth
export function apiLogin(email, password) {
  return post('/auth/login', { email, password });
}

export function apiLoginMfa(mfa_token, code) {
  return post('/auth/login/mfa', { mfa_token, code });
}

export function apiRegister(email, password, display_name, family_name) {
  return post('/auth/register', { email, password, display_name, family_name });
}

export async function apiLogout() {
  logoutInFlight = true;
  try {
    if (refreshInFlight) await refreshInFlight.catch(() => null);
    return await post('/auth/logout');
  } finally {
    logoutInFlight = false;
  }
}

export function apiGetMe() {
  return request('/auth/me');
}

export function apiUpdateProfileImage(profile_image) {
  return patch('/auth/me/profile-image', { profile_image });
}

export function apiChangePassword(old_password, new_password) {
  return patch('/auth/me/password', { old_password, new_password });
}

export function apiGetMfaStatus() {
  return request('/auth/me/mfa');
}

export function apiStartMfaSetup(password) {
  return post('/auth/me/mfa/setup', { password });
}

export function apiConfirmMfa(setup_token, code) {
  return post('/auth/me/mfa/confirm', { setup_token, code });
}

export function apiDisableMfa(password, code) {
  return post('/auth/me/mfa/disable', { password, code });
}

export function apiGetMfaPolicy() {
  return request('/admin/settings/two-step');
}

export function apiSetMfaPolicy(required) {
  return request('/admin/settings/two-step', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ required }) });
}

export function apiCompleteOnboarding() {
  return post('/auth/me/complete-onboarding');
}

export function apiLeaveFamily(family_id) {
  return post('/auth/me/leave-family', { family_id });
}

export function apiDeleteAccount(confirmation) {
  return del('/auth/me', { confirmation });
}

// Families
export function apiGetMyFamilies() {
  return request('/families/me');
}

export function apiGetMembers(familyId) {
  return request(`/families/${familyId}/members`);
}

export function apiSetAdult(familyId, userId, is_adult) {
  return patch(`/families/${familyId}/members/${userId}/adult`, { is_adult });
}

export function apiSetRole(familyId, userId, role) {
  return patch(`/families/${familyId}/members/${userId}/role`, { role });
}

export function apiCreateMember(familyId, payload) {
  return post(`/families/${familyId}/members`, payload).catch(formFailure);
}

export function apiResetMemberPassword(familyId, userId) {
  return post(`/families/${familyId}/members/${userId}/reset-password`);
}

export function apiResetMemberMfa(familyId, userId) {
  return post(`/families/${familyId}/members/${userId}/reset-mfa`);
}

export function apiRemoveMember(familyId, userId) {
  return del(`/families/${familyId}/members/${userId}`);
}

export function apiSetMemberColor(familyId, color) {
  return patch(`/families/${familyId}/members/me/color`, { color });
}

// Audit Log
export function apiGetAuditLog(familyId, limit = 50, offset = 0) {
  return request(`/families/${familyId}/audit-log?limit=${limit}&offset=${offset}`);
}

// Dashboard
export function apiGetDashboard(familyId) {
  return request(`/dashboard/summary?family_id=${familyId}`);
}

export function apiGetActivity(familyId, limit = 10, offset = 0) {
  return request(`/activity?family_id=${familyId}&limit=${limit}&offset=${offset}`);
}

export function apiCreateQuickCapture(payload) {
  return post('/quick-capture', payload).catch(formFailure);
}

export function apiGetQuickCaptureInbox(familyId, limit = 10, offset = 0) {
  return request(`/quick-capture/inbox?family_id=${familyId}&limit=${limit}&offset=${offset}`);
}

export function apiConvertQuickCapture(itemId, payload) {
  return post(`/quick-capture/inbox/${itemId}/convert`, payload);
}

export function apiDismissQuickCapture(itemId, options) {
  return post(`/quick-capture/inbox/${itemId}/dismiss`, {}, options);
}

export function apiGetSetupChecklist(familyId) {
  return request(`/setup-checklist?family_id=${familyId}`);
}

export function apiDismissSetupChecklist(familyId) {
  return post('/setup-checklist/dismiss', { family_id: familyId });
}

export function apiResetSetupChecklist(familyId) {
  return post('/setup-checklist/reset', { family_id: familyId });
}

export function apiCompleteSetupChecklistStep(familyId, stepKey) {
  return post(`/setup-checklist/steps/${stepKey}/complete`, { family_id: familyId });
}

// Calendar
export async function apiGetEvents(familyId, rangeStart, rangeEnd) {
  let url = `/calendar/events?family_id=${familyId}`;
  if (rangeStart) url += `&range_start=${encodeURIComponent(rangeStart)}`;
  if (rangeEnd) url += `&range_end=${encodeURIComponent(rangeEnd)}`;
  const res = await request(url);
  if (!res.ok || !Array.isArray(res.data?.items)) return res;
  const items = [...res.data.items];
  // Range views (including an extended agenda) must not stop at the API's
  // default 50-item page. Do not report a partial range as successfully loaded.
  if (rangeStart && rangeEnd) {
    let total = res.data.total;
    while (items.length < total) {
      const next = await request(`${url}&offset=${items.length}&limit=200`);
      if (!next.ok) return next;
      if (!Array.isArray(next.data?.items) || !next.data.items.length) return {ok:false,status:409,data:{detail:'Calendar changed while loading; try again.'}};
      items.push(...next.data.items);
      total = next.data.total;
    }
  }
  return { ...res, data: items };
}

export function apiCreateEvent(payload) {
  return post('/calendar/events', payload);
}

export function apiUpdateEvent(eventId, payload) {
  return patch(`/calendar/events/${eventId}`, payload);
}

export function apiDeleteEvent(eventId, occurrenceDate) {
  let url = `/calendar/events/${eventId}`;
  if (occurrenceDate) url += `?occurrence_date=${encodeURIComponent(occurrenceDate)}`;
  return request(url, { method: 'DELETE' });
}

// Taking oneself off an event's reminder: scope 'series' or 'occurrence'
// (with occurrenceStart, the occurrence's starts_at as the calendar lists it).
export function apiMuteEventReminder(eventId, scope, occurrenceStart = null) {
  return request(`/calendar/events/${eventId}/reminder-mute`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope, occurrence_start: occurrenceStart || null }),
  });
}

export function apiUnmuteEventReminder(eventId, occurrenceStart = null) {
  let url = `/calendar/events/${eventId}/reminder-mute`;
  if (occurrenceStart) url += `?occurrence_start=${encodeURIComponent(occurrenceStart)}`;
  return request(url, { method: 'DELETE' });
}

export function apiGetBirthdays(familyId) {
  return request(`/birthdays?family_id=${familyId}`);
}

export function apiAddBirthday(payload) {
  return post('/birthdays', payload);
}

export function apiUpdateBirthday(birthdayId, payload) {
  return patch(`/birthdays/${birthdayId}`, payload);
}

export function apiDeleteBirthday(birthdayId) {
  return del(`/birthdays/${birthdayId}`);
}

// Contacts
export function apiGetContacts(familyId) {
  return request(`/contacts?family_id=${familyId}`);
}

export function apiCreateContact(payload) {
  return post('/contacts', payload).catch(formFailure);
}

export function apiUpdateContact(contactId, payload) {
  return patch(`/contacts/${contactId}`, payload).catch(formFailure);
}

export function apiDeleteContact(contactId) {
  return del(`/contacts/${contactId}`);
}

export function apiGetContactDuplicates(familyId) {
  return request(`/contacts/duplicates?family_id=${familyId}`);
}

export function apiMergeContacts(family_id, keep_id, merge_ids) {
  return post('/contacts/merge', { family_id, keep_id, merge_ids });
}

export function apiDismissContactDuplicates(family_id, contact_ids, member_user_id = null) {
  return post('/contacts/duplicates/dismiss', { family_id, contact_ids, member_user_id });
}

export function apiLinkContactMember(contactId, family_id, member_user_id) {
  return post(`/contacts/${contactId}/member`, { family_id, member_user_id });
}

export function apiImportContactsCsv(family_id, csv_text) {
  return post('/contacts/import-csv', { family_id, csv_text });
}

export async function apiExportContactsCsv(familyId) {
  return rawRequest(`/contacts/export.csv?family_id=${familyId}`);
}

export async function apiExportCalendarIcs(familyId) {
  return rawRequest(`/calendar/events/export.ics?family_id=${familyId}`);
}

export function apiImportCalendarIcs(family_id, ics_text, options) {
  return post('/calendar/events/import-ics', { family_id, ics_text, ...options });
}

export function apiPreviewImportCalendarIcs(family_id, ics_text, options) {
  return post('/calendar/events/import-ics/preview', { family_id, ics_text, ...options });
}

export function apiSubscribeCalendarIcs(family_id, source_url, source_name = '') {
  return post('/calendar/events/subscribe-ics', { family_id, source_url, source_name });
}

export function apiPreviewSubscribeCalendarIcs(family_id, source_url, source_name = '') {
  return post('/calendar/events/subscribe-ics/preview', { family_id, source_url, source_name });
}

export function apiGetCalendarSubscriptions(family_id) {
  return request(`/calendar/subscriptions?family_id=${family_id}`);
}

export function apiCreateCalendarSubscription(family_id, source_url, source_name = '', color) {
  return post('/calendar/subscriptions', { family_id, source_url, source_name, color });
}

export function apiUpdateCalendarSubscription(subscriptionId, payload) {
  return patch(`/calendar/subscriptions/${subscriptionId}`, payload);
}

export function apiRefreshCalendarSubscription(subscriptionId) {
  return post(`/calendar/subscriptions/${subscriptionId}/refresh`, {});
}

export function apiDeleteCalendarSubscription(subscriptionId) {
  return del(`/calendar/subscriptions/${subscriptionId}`);
}

// Tasks
export async function apiGetTasks(familyId) {
  const res = await request(`/tasks?family_id=${familyId}`);
  if (res.ok && res.data?.items) {
    return { ok: true, data: res.data.items };
  }
  return res;
}

export function apiCreateTask(payload) {
  return post('/tasks', payload).catch(formFailure);
}

export function apiUpdateTask(taskId, payload, options) {
  return patch(`/tasks/${taskId}`, payload, options);
}

export function apiDeleteTask(taskId, options) {
  return del(`/tasks/${taskId}`, null, options);
}

// Shopping
export function apiGetShoppingCategories(familyId) {
  return request(`/shopping/categories?family_id=${familyId}`);
}

export function apiGetShoppingCategoryUsage(familyId) {
  return request(`/shopping/categories/usage?family_id=${familyId}`);
}

export function apiRenameShoppingCategory(familyId, name, newName) {
  return request('/shopping/categories/rename', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ family_id: familyId, name, new_name: newName }),
  });
}

export function apiDeleteShoppingCategory(familyId, name) {
  return request(`/shopping/categories?family_id=${familyId}&name=${encodeURIComponent(name)}`, { method: 'DELETE' });
}

export function apiGetShoppingLists(familyId) {
  return request(`/shopping/lists?family_id=${familyId}`);
}

export function apiCreateShoppingList(payload) {
  return post('/shopping/lists', payload);
}

export function apiUpdateShoppingList(listId, payload) {
  return patch(`/shopping/lists/${listId}`, payload);
}

export function apiDeleteShoppingList(listId) {
  return del(`/shopping/lists/${listId}`);
}

// Lists show small tiles, so items come with the photo thumbnail only.
export function apiGetShoppingItems(listId, includeArchived = false) {
  return request(`/shopping/lists/${listId}/items?photos=thumbnail${includeArchived ? "&include_archived=true" : ""}`);
}

export function apiAddShoppingItem(listId, payload) {
  return post(`/shopping/lists/${listId}/items`, payload);
}

export function apiUpdateShoppingItem(itemId, payload) {
  return patch(`/shopping/items/${itemId}?photos=thumbnail`, payload);
}

export function apiDeleteShoppingItem(itemId, payload, options) {
  return del(`/shopping/items/${itemId}`, payload, options);
}

export function apiClearCheckedItems(listId) {
  return del(`/shopping/lists/${listId}/checked`);
}

export function apiGetShoppingTemplates(familyId) {
  return request(`/shopping/templates?family_id=${familyId}`);
}

export function apiCreateShoppingTemplate(payload) {
  return post('/shopping/templates', payload);
}

export function apiUpdateShoppingTemplate(templateId, payload) {
  return patch(`/shopping/templates/${templateId}`, payload);
}

export function apiDeleteShoppingTemplate(templateId) {
  return del(`/shopping/templates/${templateId}`);
}

export function apiApplyShoppingTemplate(templateId, payload) {
  return post(`/shopping/templates/${templateId}/apply`, payload);
}

export function apiGetShoppingStoreLinks(familyId) {
  return request(`/shopping/store-links?family_id=${familyId}`);
}

export function apiCreateShoppingStoreLink(payload) {
  return post('/shopping/store-links', payload);
}

export function apiUpdateShoppingStoreLink(storeLinkId, payload) {
  return patch(`/shopping/store-links/${storeLinkId}`, payload);
}

export function apiDeleteShoppingStoreLink(storeLinkId) {
  return del(`/shopping/store-links/${storeLinkId}`);
}

// Household templates
export function apiGetHouseholdTemplates(familyId, lang) {
  return request(`/household-templates?family_id=${familyId}${lang ? `&lang=${encodeURIComponent(lang)}` : ''}`);
}

export function apiCreateHouseholdTemplate(payload) {
  return post('/household-templates', payload).catch(formFailure);
}

export function apiUpdateHouseholdTemplate(templateId, payload) {
  return patch(`/household-templates/${templateId}`, payload).catch(formFailure);
}

export function apiDeleteHouseholdTemplate(templateId) {
  return del(`/household-templates/${templateId}`);
}

export function apiApplyHouseholdTemplate(template, payload, lang) {
  const isObject = template && typeof template === 'object';
  const templateId = isObject ? template.id : template;
  const builtin = isObject ? Boolean(template.is_builtin) : false;
  const path = builtin
    ? `/household-templates/builtin/${encodeURIComponent(templateId)}/apply${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`
    : `/household-templates/${templateId}/apply`;
  return post(path, payload).catch(formFailure);
}

// Tokens
export function apiGetTokens() {
  return request('/tokens');
}

export function apiCreateToken(payload) {
  return post('/tokens', payload);
}

export function apiRevokeToken(tokenId) {
  return del(`/tokens/${tokenId}`);
}

export function apiGetBackupStatus() {
  return request('/admin/backup/status');
}

export function apiGetSystemStatus() {
  return request('/admin/system/status');
}

export function apiGetBackupConfig() {
  return request('/admin/backup/config');
}

export function apiUpdateBackupConfig(config) {
  return request('/admin/backup/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
}

export function apiTriggerBackup() {
  return post('/admin/backup/trigger');
}

export function apiGetBackups() {
  return request('/admin/backup/list');
}

export async function apiDownloadBackup(filename) {
  return rawRequest(`/admin/backup/${encodeURIComponent(filename)}/download`);
}

export function apiDeleteBackup(filename) {
  return del(`/admin/backup/${encodeURIComponent(filename)}`);
}

// Notifications
export function apiGetNotifications(limit = 50, offset = 0) {
  return request(`/notifications?limit=${limit}&offset=${offset}`);
}

export function apiGetUnreadCount() {
  return request('/notifications/unread-count');
}

export function apiMarkNotificationRead(id) {
  return patch(`/notifications/${id}/read`, {});
}

export function apiMarkAllNotificationsRead() {
  return post('/notifications/read-all', {});
}

export function apiDeleteNotification(id, options) {
  return del(`/notifications/${id}`, null, options);
}

// Up to and including upToId, so one that arrived meanwhile stays; with
// userId nothing happens unless that account is still the signed-in one.
// keepalive lets the request finish while the page unloads.
export function apiDeleteAllNotifications(upToId, { keepalive = false, userId } = {}) {
  const params = new URLSearchParams();
  if (upToId) params.set('up_to_id', String(upToId));
  if (userId) params.set('user_id', String(userId));
  const query = params.toString();
  return request(`/notifications${query ? `?${query}` : ''}`, keepalive ? { method: 'DELETE', keepalive: true } : { method: 'DELETE' });
}

export function apiGetNotificationPreferences() {
  return request('/notifications/preferences');
}

export function apiUpdateNotificationPreferences(prefs) {
  return request('/notifications/preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(prefs),
  });
}

// Push Notifications
export function apiGetVapidKey() {
  return request('/notifications/push/vapid-key');
}

export function apiGetPushStatus() {
  return request('/notifications/push/status');
}

export function apiSendTestPush() {
  return post('/notifications/push/test', {});
}

export function apiPushSubscribe(subscription) {
  const key = subscription.getKey('p256dh');
  const auth = subscription.getKey('auth');
  return post('/notifications/push/subscribe', {
    endpoint: subscription.endpoint,
    p256dh: btoa(String.fromCharCode(...new Uint8Array(key))),
    auth: btoa(String.fromCharCode(...new Uint8Array(auth))),
  });
}

export function apiPushUnsubscribe(endpoint) {
  return post('/notifications/push/unsubscribe', { endpoint });
}

// Family areas (Tribu 2.0, R4)
export function apiSetShoppingCategories(familyId, enabled) {
  return request(`/families/${familyId}/shopping-categories`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
}

export function apiSetFamilyAreas(familyId, hidden_areas) {
  return request(`/families/${familyId}/areas`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hidden_areas }),
  });
}

// UI preferences shared with the app (theme and language)
export function apiUpdateUiPreferences(preferences) {
  return request('/nav/ui-preferences', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(preferences),
  });
}

// Nav Order
export function apiGetNavOrder() {
  return request('/nav/order');
}

export function apiUpdateNavOrder(nav_order) {
  return request('/nav/order', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nav_order }),
  });
}

// Invitations
export function apiGetInvitations(familyId) {
  return request(`/families/${familyId}/invitations`);
}

export function apiCreateInvitation(familyId, payload) {
  return post(`/families/${familyId}/invitations`, payload).catch(formFailure);
}

export function apiRevokeInvitation(familyId, inviteId) {
  return del(`/families/${familyId}/invitations/${inviteId}`);
}

export function apiGetInviteInfo(token) {
  return request(`/invitations/${token}`);
}

export function apiRegisterWithInvite(payload) {
  return post('/auth/register-with-invite', payload);
}

// Setup
export function apiGetSetupStatus() {
  return request('/setup/status');
}

export async function apiRestoreBackup(file, restoreToken) {
  const form = new FormData();
  form.append('file', file);
  const headers = restoreToken ? { 'X-Setup-Restore-Token': restoreToken } : {};
  const res = await fetch(`${API}/setup/restore`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: form,
  });
  let data;
  try { data = await res.json(); } catch { data = null; }
  return { ok: res.ok, data };
}

// Base URL settings
export function apiGetBaseUrl() {
  return request('/admin/settings/base-url');
}

export function apiSetBaseUrl(base_url) {
  return request('/admin/settings/base-url', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base_url }),
  });
}

// Automation webhooks
export function apiListWebhooks(familyId) {
  return request(`/webhooks?family_id=${familyId}`);
}

export function apiCreateWebhook(payload) {
  return post('/webhooks', payload);
}

export function apiUpdateWebhook(endpointId, payload) {
  return patch(`/webhooks/${endpointId}`, payload);
}

export function apiDeleteWebhook(endpointId) {
  return del(`/webhooks/${endpointId}`);
}

export function apiTestWebhook(endpointId) {
  return post(`/webhooks/${endpointId}/test`, {});
}

export function apiListWebhookDeliveries(endpointId, limit = 20) {
  return request(`/webhooks/${endpointId}/deliveries?limit=${limit}`);
}

// Household notification destinations
export function apiListNotificationDestinations(familyId) {
  return request(`/notification-destinations?family_id=${familyId}`);
}

export function apiGetNotificationDestinationProviderStatus() {
  return request('/notification-destinations/provider/status');
}

export function apiCreateNotificationDestination(payload) {
  return post('/notification-destinations', payload);
}

export function apiUpdateNotificationDestination(destinationId, payload) {
  return patch(`/notification-destinations/${destinationId}`, payload);
}

export function apiDeleteNotificationDestination(destinationId) {
  return del(`/notification-destinations/${destinationId}`);
}

export function apiTestNotificationDestination(destinationId) {
  return post(`/notification-destinations/${destinationId}/test`, {});
}

// OIDC / SSO — public
export function apiGetOidcPublicConfig() {
  return request('/auth/oidc/public-config');
}

// OIDC / SSO — admin
export function apiGetOidcPresets() {
  return request('/admin/oidc/presets');
}

export function apiGetOidcConfig() {
  return request('/admin/oidc');
}

export function apiUpdateOidcConfig(payload) {
  return request('/admin/oidc', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function apiTestOidcDiscovery(issuer) {
  return post('/admin/oidc/test', { issuer });
}

export function apiGetTimeFormat() { return request('/admin/settings/time-format'); }
export function apiSetTimeFormat(time_format) {
  return request('/admin/settings/time-format', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ time_format }) });
}

export function connectNotificationStream(onMessage, { lastEventId = 0 } = {}) {
  const url = lastEventId
    ? `${API}/notifications/stream?lastEventId=${lastEventId}`
    : `${API}/notifications/stream`;
  const es = new EventSource(url, { withCredentials: true });
  es.addEventListener('notification_new', (event) => {
    try {
      const data = JSON.parse(event.data);
      onMessage(data);
    } catch {}
  });
  return es;
}

export function apiSearch(familyId, query) {
  return request(`/search?family_id=${familyId}&q=${encodeURIComponent(query)}`);
}

// Rewards
export function apiSetMemberAvatar(familyId, userId, profileImage) {
  return patch(`/families/${familyId}/members/${userId}/avatar`, { profile_image: profileImage });
}

export function apiSetMemberBirthdate(familyId, userId, dateOfBirth) {
  return patch(`/families/${familyId}/members/${userId}/birthdate`, { date_of_birth: dateOfBirth });
}

export function apiGetRewardCurrency(familyId) { return request(`/rewards/currency?family_id=${familyId}`); }
export function apiGetEarningRules(familyId) { return request(`/rewards/rules?family_id=${familyId}`); }
export function apiCreateEarningRule(payload) { return post('/rewards/rules', payload).catch(formFailure); }
export function apiDeleteEarningRule(id, options) { return del(`/rewards/rules/${id}`, null, options); }
export function apiGetRewardCatalog(familyId) { return request(`/rewards/catalog?family_id=${familyId}`); }
export function apiCreateReward(payload) { return post('/rewards/catalog', payload).catch(formFailure); }
export function apiDeleteReward(id) { return del(`/rewards/catalog/${id}`).catch(formFailure); }
export function apiGetRewardTransactions(familyId, userId, limit = 50, offset = 0) {
  let url = `/rewards/transactions?family_id=${familyId}&limit=${limit}&offset=${offset}`;
  if (userId) url += `&user_id=${userId}`;
  return request(url);
}
export function apiEarnTokens(payload) { return post('/rewards/transactions/earn', payload); }
export function apiRedeemReward(payload) { return post('/rewards/transactions/redeem', payload); }
export function apiConfirmTransaction(id) { return patch(`/rewards/transactions/${id}/confirm`, {}); }
export function apiRejectTransaction(id, options) { return patch(`/rewards/transactions/${id}/reject`, {}, options); }
export function apiGetRewardBalances(familyId) { return request(`/rewards/balances?family_id=${familyId}`); }
export function apiUpdateRewardCurrency(id, payload) { return patch(`/rewards/currency/${id}`, payload).catch(formFailure); }
export function apiUpdateReward(id, payload) { return patch(`/rewards/catalog/${id}`, payload).catch(formFailure); }
export function apiSetRewardGoal(familyId, rewardId) {
  return request('/rewards/goal', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ family_id: familyId, reward_id: rewardId }),
  });
}
export function apiGiveToFamilyGoal(rewardId, familyId, amount) { return post(`/rewards/goals/${rewardId}/give`, { family_id: familyId, amount }).catch(formFailure); }
export function apiAchieveFamilyGoal(rewardId, familyId) { return post(`/rewards/goals/${rewardId}/achieve?family_id=${familyId}`, {}); }
export function apiFulfillTransaction(id) { return patch(`/rewards/transactions/${id}/fulfill`, {}); }
export function apiGetPraise(familyId, limit = 30) { return request(`/rewards/praise?family_id=${familyId}&limit=${limit}`); }
export function apiCreatePraise(payload) { return post('/rewards/praise', payload).catch(formFailure); }
export function apiDeletePraise(id, options) { return del(`/rewards/praise/${id}`, null, options); }

// Gifts
export function apiGetGifts(familyId, { status = null, forUserId = null, occasion = null, includeGifted = true, sort = null, limit = null } = {}) {
  const params = new URLSearchParams({ family_id: String(familyId), include_gifted: String(includeGifted) });
  if (status) params.set('status', status);
  if (forUserId) params.set('for_user_id', String(forUserId));
  if (occasion) params.set('occasion', occasion);
  if (sort) params.set('sort', sort);
  if (limit) params.set('limit', String(limit));
  return request(`/gifts?${params.toString()}`);
}

export function apiGetGiftOccasions(familyId, days = 120) {
  return request(`/gifts/occasions?family_id=${familyId}&days=${days}`);
}

export function apiClaimGift(giftId) {
  return post(`/gifts/${giftId}/claim`, {});
}

export function apiUnclaimGift(giftId) {
  return del(`/gifts/${giftId}/claim`);
}

export function apiSetGiftBudget(payload) {
  return request('/gifts/budgets', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(formFailure);
}

export function apiPreviewGiftLink(familyId, url) {
  return post('/gifts/preview', { family_id: familyId, url });
}

export function apiCreateGift(payload) {
  return post('/gifts', payload).catch(formFailure);
}

export function apiUpdateGift(giftId, payload) {
  return patch(`/gifts/${giftId}`, payload).catch(formFailure);
}

export function apiDeleteGift(giftId) {
  return del(`/gifts/${giftId}`).catch(formFailure);
}

// Meal Plans
export function apiListMealPlans(familyId, start, end) {
  const params = new URLSearchParams({ family_id: String(familyId), start, end });
  return request(`/meal-plans?${params.toString()}`);
}

export function apiListMealPlanIngredients(familyId) {
  const params = new URLSearchParams({ family_id: String(familyId) });
  return request(`/meal-plans/ingredients?${params.toString()}`);
}

export function apiCreateMealPlan(payload) {
  return post('/meal-plans', payload).catch(formFailure);
}

export function apiUpdateMealPlan(planId, payload) {
  return patch(`/meal-plans/${planId}`, payload).catch(formFailure);
}

export function apiDeleteMealPlan(planId) {
  return del(`/meal-plans/${planId}`);
}

export function apiAddMealIngredientsToShopping(planId, shoppingListId, ingredientNames = null) {
  const body = { shopping_list_id: shoppingListId };
  if (ingredientNames) body.ingredient_names = ingredientNames;
  return post(`/meal-plans/${planId}/add-to-shopping`, body);
}

export function apiAddWeekMealIngredientsToShopping(familyId, weekStart, shoppingListId, ingredientNames) {
  return post('/meal-plans/week/add-to-shopping', {
    family_id: Number(familyId),
    week_start: weekStart,
    shopping_list_id: shoppingListId,
    ingredient_names: ingredientNames,
  });
}


// Recipes
export function apiListRecipes(familyId) {
  const params = new URLSearchParams({ family_id: String(familyId) });
  return request(`/recipes?${params.toString()}`);
}

export function apiGetRecipe(recipeId) {
  return request(`/recipes/${recipeId}`);
}

export function apiCreateRecipe(payload) {
  return post('/recipes', payload).catch(formFailure);
}

// Reads a recipe page on the server into a draft; nothing is saved (#511).
export function apiImportRecipe(familyId, url) {
  return post('/recipes/import', { family_id: Number(familyId), url });
}

export function apiUpdateRecipe(recipeId, payload) {
  return patch(`/recipes/${recipeId}`, payload).catch(formFailure);
}

export function apiDeleteRecipe(recipeId) {
  return del(`/recipes/${recipeId}`);
}

export function apiAddRecipeIngredientsToShopping(recipeId, shoppingListId, ingredientNames = null, servings = null) {
  const body = { shopping_list_id: shoppingListId };
  if (ingredientNames) body.ingredient_names = ingredientNames;
  if (servings != null) body.servings = servings;
  return post(`/recipes/${recipeId}/add-to-shopping`, body);
}

// Weekly duties (discussion #586)
export function apiListDuties(familyId) {
  return request(`/duties?family_id=${Number(familyId)}`);
}

export function apiGetDutyWeek(familyId, startIso) {
  const params = new URLSearchParams({ family_id: String(familyId), start: startIso });
  return request(`/duties/week?${params.toString()}`);
}

export function apiCreateDuty(payload) {
  return post('/duties', payload).catch(formFailure);
}

export function apiUpdateDuty(dutyId, payload) {
  return patch(`/duties/${dutyId}`, payload).catch(formFailure);
}

export function apiDeleteDuty(dutyId) {
  return del(`/duties/${dutyId}`);
}

export function apiSetDutyDate(dutyId, dateIso, payload) {
  return request(`/duties/${dutyId}/exceptions/${dateIso}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function apiResetDutyDate(dutyId, dateIso) {
  return del(`/duties/${dutyId}/exceptions/${dateIso}`);
}

export function apiCreateDutyPause(dutyId, payload) {
  return post(`/duties/${dutyId}/pauses`, payload);
}

export function apiDeleteDutyPause(dutyId, pauseId) {
  return del(`/duties/${dutyId}/pauses/${pauseId}`);
}

// School timetables
export function apiListSchoolTimetables(familyId) {
  const params = new URLSearchParams({ family_id: String(familyId) });
  return request(`/school-timetables?${params.toString()}`);
}

export function apiCreateSchoolTimetable(payload) {
  return post('/school-timetables', payload).catch(formFailure);
}

export function apiUpdateSchoolTimetable(timetableId, payload) {
  return patch(`/school-timetables/${timetableId}`, payload).catch(formFailure);
}

export function apiDeleteSchoolTimetable(timetableId) {
  return del(`/school-timetables/${timetableId}`);
}

// ──────────────────────────────────────────────────────────────
// Display Devices (issue #172)
//
// Two surfaces:
//   - Admin CRUD authenticated by the normal user session cookie.
//   - Display runtime authenticated by a dedicated `tribu_display_`
//     bearer token. The display surface MUST NOT include cookies
//     (otherwise it would silently fall back to the admin's session
//     when a token is missing or revoked), so it goes through a
//     separate request helper that explicitly omits credentials.
// ──────────────────────────────────────────────────────────────

export function apiListDisplayDevices(familyId) {
  return request(`/families/${familyId}/display-devices`);
}

export function apiCreateDisplayDevice(familyId, payload) {
  const body = typeof payload === 'string' ? { name: payload } : payload;
  return post(`/families/${familyId}/display-devices`, body);
}

export function apiUpdateDisplayDevice(familyId, deviceId, payload) {
  return patch(`/families/${familyId}/display-devices/${deviceId}`, payload);
}

export function apiRevokeDisplayDevice(familyId, deviceId) {
  return del(`/families/${familyId}/display-devices/${deviceId}`);
}

// Family place for the display weather card (Open-Meteo). Unset = no weather.
export function apiGetWeatherLocation(familyId) {
  return request(`/families/${familyId}/weather-location`);
}

export function apiSetWeatherLocation(familyId, place) {
  return request(`/families/${familyId}/weather-location`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(place),
  });
}

export function apiClearWeatherLocation(familyId) {
  return del(`/families/${familyId}/weather-location`);
}

export function apiSearchWeatherLocation(familyId, query, lang) {
  const params = new URLSearchParams({ q: query, lang });
  return request(`/families/${familyId}/weather-location/search?${params.toString()}`);
}

// A hanging request must not hold the wall display until the next refresh.
const DISPLAY_REQUEST_TIMEOUT_MS = 15 * 1000;

async function displayRequest(path, token) {
  let res;
  let data = null;
  try {
    res = await fetch(`${API}${path}`, {
      credentials: 'omit',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      // Older wall tablets without AbortSignal.timeout still load, just without the limit.
      signal: AbortSignal.timeout?.(DISPLAY_REQUEST_TIMEOUT_MS),
    });
    data = await res.json();
  } catch {
    // Network failure, timeout or a cut-off answer: status 0 lets the wall display keep its last data.
    if (!res || res.ok) return { ok: false, status: 0, data: null };
  }
  return { ok: res.ok, status: res.status, data };
}

export function apiDisplayMe(token) {
  return displayRequest('/display/me', token);
}

export function apiDisplayDashboard(token) {
  return displayRequest('/display/dashboard', token);
}

export function apiCompleteShoppingTrip(listId) { return post(`/shopping/lists/${listId}/complete`, {}); }
// Tells the family who is out shopping with a list (Tribu 2.0, L4).
export function apiSetShoppingTrip(listId, active) { return post(`/shopping/lists/${listId}/trip`, { active }); }
