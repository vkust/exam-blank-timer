/**
 * Клиент HTTP API сервера: глобальное состояние (расписание, пресеты,
 * скрытые бланки, загруженные файлы), вход в админ-панель и SSE-подписка.
 */

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function apiUrl(path) {
  return new URL(`api/${path}`, document.baseURI).toString();
}

async function parseResponse(response) {
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message = (data && typeof data.error === 'string' && data.error)
      || (response.status === 401 ? 'Требуется пароль администратора' : 'Ошибка сервера');
    throw new ApiError(message, response.status);
  }
  return data;
}

async function request(path, { method = 'GET', body, token, headers = {} } = {}) {
  const init = {
    method,
    cache: 'no-store',
    headers: { ...headers },
  };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) {
    if (body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
      init.body = body;
    } else {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  let response;
  try {
    response = await fetch(apiUrl(path), init);
  } catch {
    throw new ApiError('Нет связи с сервером. Проверьте подключение к сети.', 0);
  }
  return parseResponse(response);
}

export const api = {
  getState() {
    return request('state');
  },
  eventsUrl() {
    return apiUrl('events');
  },
  login(password) {
    return request('admin/login', { method: 'POST', body: { password } });
  },
  savePresets(presets, token) {
    return request('admin/presets', { method: 'PUT', body: { presets }, token });
  },
  saveHidden(hiddenBuiltins, token) {
    return request('admin/hidden', { method: 'PUT', body: { hiddenBuiltins }, token });
  },
  saveTimeBoard(timeBoard, token) {
    return request('admin/time-board', { method: 'PUT', body: { timeBoard }, token });
  },
  saveSampleEdit(id, edit, token) {
    return request(`admin/sample-edits/${encodeURIComponent(id)}`, {
      method: 'PUT', body: { edit }, token,
    });
  },
  renameBuiltin(id, label, token) {
    return request(`admin/builtin-samples/${encodeURIComponent(id)}`, {
      method: 'PATCH', body: { label }, token,
    });
  },
  async uploadSample({ blob, label, width, height }, token) {
    return request('admin/samples', {
      method: 'POST',
      body: blob,
      token,
      headers: {
        'Content-Type': blob.type || 'application/octet-stream',
        'X-File-Label': encodeURIComponent(label || 'Без названия'),
        'X-Image-Width': String(width || ''),
        'X-Image-Height': String(height || ''),
      },
    });
  },
  renameSample(id, label, token) {
    return request(`admin/samples/${encodeURIComponent(id)}`, {
      method: 'PATCH', body: { label }, token,
    });
  },
  deleteSample(id, token) {
    return request(`admin/samples/${encodeURIComponent(id)}`, { method: 'DELETE', token });
  },
  updateCheck(token) {
    return request('admin/update/check', { token });
  },
  updateApply(token) {
    return request('admin/update/apply', { method: 'POST', body: {}, token });
  },
  updateStatus(token) {
    return request('admin/update/status', { token });
  },
  heartbeat(payload) {
    return request('client/heartbeat', { method: 'POST', body: payload });
  },
  getMonitorClients(token) {
    return request('admin/clients', { token });
  },
  saveMonitorNote(clientId, note, token) {
    return request(`admin/clients/${encodeURIComponent(clientId)}/note`, {
      method: 'PUT', body: { note }, token,
    });
  },
};
