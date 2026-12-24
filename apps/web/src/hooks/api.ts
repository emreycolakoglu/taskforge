import {
  API_BASE,
  Board,
  Status,
  StatusType,
  Task,
  TaskLabel,
  Comment,
  Label,
  User,
  AuthStatus,
  OnboardRequest,
  AuthResponse,
  InviteTokenResponse,
  Invite,
  Settings,
  UpdateSettingsPayload,
  RelationType,
  RelationEntry,
  TaskRelations,
  Notification,
  PushSubscriptionInput,
  TaskSubscriptionState,
  Member,
  Document,
  View,
  ViewFilters,
  Project,
  ProjectDetail,
  ProjectListItem,
  ProjectStatus,
  Attachment,
  AttachmentSubjectType,
  AttachmentPolicy,
} from '../types';

const TOKEN_KEY = 'taskforge_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

let onUnauthorized: (() => void) | null = null;

export function setOnUnauthorized(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers: { ...headers, ...options?.headers },
  });

  if (res.status === 401) {
    clearToken();
    onUnauthorized?.();
    throw new Error('Unauthorized');
  }

  if (!res.ok) throw new Error(await res.text());

  // Some endpoints (e.g. detaching a label) return 204 / an empty 200 body.
  // res.json() throws "Unexpected end of JSON input" on an empty body, so treat
  // an unparseable/empty response as "no content" rather than an error.
  if (res.status === 204) return undefined as T;
  try {
    return await res.json();
  } catch {
    return undefined as T;
  }
}

async function formRequest<T>(url: string, body: FormData): Promise<T> {
  const token = getToken();
  const res = await fetch(`${API_BASE}${url}`, {
    method: 'POST',
    body,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (res.status === 401) {
    clearToken();
    onUnauthorized?.();
    throw new Error('Unauthorized');
  }

  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

async function downloadAttachment(attachment: Attachment): Promise<void> {
  const token = getToken();
  const res = await fetch(`${API_BASE}/attachments/${attachment.id}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (res.status === 401) {
    clearToken();
    onUnauthorized?.();
    throw new Error('Unauthorized');
  }

  if (!res.ok) throw new Error(await res.text());

  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = attachment.filename;
  link.click();
  URL.revokeObjectURL(url);
}

// The API stores view filters as a JSON string column; parse it defensively so
// the rest of the app always sees a ViewFilters object.
type RawViewRow = Omit<View, 'filters'> & { filters: string };

function parseFilters(raw: string | ViewFilters | null | undefined): ViewFilters {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function parseViewRow(v: RawViewRow): View {
  return { ...v, filters: parseFilters(v.filters) };
}

export const api = {
  // Auth
  auth: {
    status: () => request<AuthStatus>('/auth/status'),
    onboard: (data: OnboardRequest) =>
      request<AuthResponse>('/auth/onboard', { method: 'POST', body: JSON.stringify(data) }),
    login: (email: string, password: string) =>
      request<AuthResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }),
    forgotPassword: (email: string) =>
      request<{ success: boolean }>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
    resetPassword: (token: string, password: string) =>
      request<{ success: boolean }>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      }),
    logout: () => request<{ success: boolean }>('/auth/logout', { method: 'POST' }),
    signup: (token: string, data: { email: string; password: string; displayName: string }) =>
      request<AuthResponse>(`/auth/signup/${token}`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    me: () => request<User>('/auth/me'),
    updateUser: (data: { displayName?: string; currentPassword?: string; newPassword?: string }) =>
      request<User>('/auth/me', { method: 'PATCH', body: JSON.stringify(data) }),
    createInvite: (recipientEmail?: string) =>
      request<InviteTokenResponse>('/auth/invite', {
        method: 'POST',
        body: JSON.stringify(recipientEmail ? { recipientEmail } : {}),
      }),
    createBotToken: () => request<InviteTokenResponse>('/auth/bot-token', { method: 'POST' }),
    users: () => request<User[]>('/auth/users'),
    directory: () => request<{ id: string; displayName: string }[]>('/auth/users/directory'),
    deleteUser: (id: string) =>
      request<{ success: boolean }>(`/auth/users/${id}`, { method: 'DELETE' }),
    invites: () => request<Invite[]>('/auth/invites'),
    revokeInvite: (id: string) =>
      request<{ success: boolean }>(`/auth/invites/${id}`, { method: 'DELETE' }),
  },

  // Settings
  settings: {
    get: () => request<Settings>('/settings'),
    getInitialized: () => request<{ initialized: boolean }>('/settings/initialized'),
    getTitle: () => request<{ title: string }>('/settings/title'),
    update: (data: UpdateSettingsPayload) =>
      request<Settings>('/settings', { method: 'PUT', body: JSON.stringify(data) }),
    sendTestEmail: (to: string) =>
      request<{ success: boolean }>('/settings/test-email', {
        method: 'POST',
        body: JSON.stringify({ to }),
      }),
  },

  // Boards
  boards: {
    list: () => request<Board[]>('/boards'),
    get: (id: string) => request<Board>(`/boards/${id}`),
    getFull: (id: string) => request<Board>(`/boards/${id}/full`),
    create: (data: { name: string; slug: string; identifier: string; description?: string }) =>
      request<Board>('/boards', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<Board>) =>
      request<Board>(`/boards/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) => request<void>(`/boards/${id}`, { method: 'DELETE' }),
  },

  // Statuses
  statuses: {
    list: (boardId: string) => request<Status[]>(`/statuses/board/${boardId}`),
    create: (data: {
      boardId: string;
      name: string;
      type: StatusType;
      position?: number;
      color?: string;
    }) => request<Status>('/statuses', { method: 'POST', body: JSON.stringify(data) }),
    update: (
      id: string,
      data: Partial<Pick<Status, 'name' | 'type' | 'color' | 'position' | 'progress'>>,
    ) => request<Status>(`/statuses/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    reorder: (items: { id: string; position: number }[]) =>
      request<Status[]>('/statuses/reorder', { method: 'PUT', body: JSON.stringify({ items }) }),
    delete: (id: string) => request<void>(`/statuses/${id}`, { method: 'DELETE' }),
  },

  // Tasks
  tasks: {
    list: (boardId: string, opts?: { include?: 'all' | 'top' | 'sub'; parentId?: string }) => {
      const params = new URLSearchParams();
      if (opts?.include) params.set('include', opts.include);
      if (opts?.parentId !== undefined) params.set('parentId', opts.parentId);
      const qs = params.toString();
      return request<Task[]>(`/tasks/board/${boardId}${qs ? `?${qs}` : ''}`);
    },
    listByStatus: (
      statusId: string,
      opts?: { include?: 'all' | 'top' | 'sub'; parentId?: string },
    ) => {
      const params = new URLSearchParams();
      if (opts?.include) params.set('include', opts.include);
      if (opts?.parentId !== undefined) params.set('parentId', opts.parentId);
      const qs = params.toString();
      return request<Task[]>(`/tasks/status/${statusId}${qs ? `?${qs}` : ''}`);
    },
    get: (id: string) => request<Task>(`/tasks/${id}`),
    search: (q: string, assigneeId?: string) => {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (assigneeId) params.set('assigneeId', assigneeId);
      return request<Task[]>(`/tasks/search?${params.toString()}`);
    },
    create: (data: {
      statusId: string;
      title: string;
      description?: string;
      priority?: string;
      assigneeId?: string | null;
      labelIds?: string[];
      parentId?: string | null;
      projectId?: string | null;
    }) => request<Task>('/tasks', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: Partial<Task>) =>
      // Partial<Task> carries projectId: JSON.stringify keeps explicit nulls
      // (un-assign) and drops undefined keys (untouched) — exactly the API's
      // update-diff contract.
      request<Task>(`/tasks/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    move: (id: string, data: { statusId: string; position?: number }) =>
      request<Task>(`/tasks/${id}/move`, { method: 'PUT', body: JSON.stringify(data) }),
    reorder: (items: { id: string; position: number }[]) =>
      request<Task[]>('/tasks/reorder', { method: 'PUT', body: JSON.stringify({ items }) }),
    delete: (id: string) => request<void>(`/tasks/${id}`, { method: 'DELETE' }),
    // Visibility is its own endpoint rather than a field on update() — see
    // TasksService.setPublic for why.
    publish: (id: string) => request<Task>(`/tasks/${id}/publish`, { method: 'PUT' }),
    unpublish: (id: string) => request<Task>(`/tasks/${id}/publish`, { method: 'DELETE' }),
  },

  // Comments
  comments: {
    list: (taskId: string) => request<Comment[]>(`/comments/task/${taskId}`),
    create: (data: { taskId: string; author: string; body: string; parentId?: string }) =>
      request<Comment>('/comments', { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, body: string) =>
      request<Comment>(`/comments/${id}`, { method: 'PATCH', body: JSON.stringify({ body }) }),
    react: (id: string, emoji: string) =>
      request<{ emoji: string; userIds: string[] }>(`/comments/${id}/reactions`, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      }),
    delete: (id: string) => request<void>(`/comments/${id}`, { method: 'DELETE' }),
  },

  // Documents
  documents: {
    listByBoard: (boardId: string) => request<Document[]>(`/boards/${boardId}/documents`),
    listByTask: (taskId: string) => request<Document[]>(`/tasks/${taskId}/documents`),
    listByProject: (projectId: string) => request<Document[]>(`/projects/${projectId}/documents`),
    get: (id: string) => request<Document>(`/documents/${id}`),
    create: (taskId: string, data: { title: string; body?: string }) =>
      request<Document>(`/tasks/${taskId}/documents`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    createForProject: (projectId: string, data: { title: string; body?: string }) =>
      request<Document>(`/projects/${projectId}/documents`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (id: string, data: { title?: string; body?: string }) =>
      request<Document>(`/documents/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) => request<void>(`/documents/${id}`, { method: 'DELETE' }),
    publish: (id: string) => request<Document>(`/documents/${id}/publish`, { method: 'PUT' }),
    unpublish: (id: string) => request<Document>(`/documents/${id}/publish`, { method: 'DELETE' }),
  },

  // Attachments
  attachments: {
    policy: () => request<AttachmentPolicy>('/attachments/policy'),
    list: (subjectType: AttachmentSubjectType, subjectId: string) =>
      request<Attachment[]>(`/${subjectType}/${subjectId}/attachments`),
    upload: (subjectType: AttachmentSubjectType, subjectId: string, file: File) => {
      const body = new FormData();
      body.append('file', file);
      return formRequest<Attachment>(`/${subjectType}/${subjectId}/attachments`, body);
    },
    download: downloadAttachment,
    delete: (id: string) => request<void>(`/attachments/${id}`, { method: 'DELETE' }),
  },

  // Labels
  labels: {
    list: (boardId: string) => request<Label[]>(`/boards/${boardId}/labels`),
    create: (boardId: string, data: { name: string; color: string }) =>
      request<Label>(`/boards/${boardId}/labels`, { method: 'POST', body: JSON.stringify(data) }),
    update: (id: string, data: { name?: string; color?: string }) =>
      request<Label>(`/labels/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),
    delete: (id: string) => request<void>(`/labels/${id}`, { method: 'DELETE' }),
    attach: (taskId: string, labelId: string) =>
      request<TaskLabel>(`/tasks/${taskId}/labels/${labelId}`, { method: 'POST' }),
    detach: (taskId: string, labelId: string) =>
      request<void>(`/tasks/${taskId}/labels/${labelId}`, { method: 'DELETE' }),
  },

  // Relations
  relations: {
    list: (taskId: string) => request<TaskRelations>(`/tasks/${taskId}/relations`),
    create: (
      taskId: string,
      data: { otherTaskId: string; type: RelationType; direction?: 'source' | 'target' },
    ) =>
      request<RelationEntry>(`/tasks/${taskId}/relations`, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    delete: (taskId: string, relationId: string) =>
      request<{ deleted: boolean }>(`/tasks/${taskId}/relations/${relationId}`, {
        method: 'DELETE',
      }),
  },

  // Subscriptions
  subscriptions: {
    get: (taskId: string) => request<TaskSubscriptionState>(`/tasks/${taskId}/subscription`),
    create: (taskId: string) =>
      request<TaskSubscriptionState>(`/tasks/${taskId}/subscription`, { method: 'POST' }),
    delete: (taskId: string) =>
      request<TaskSubscriptionState>(`/tasks/${taskId}/subscription`, { method: 'DELETE' }),
  },

  // Notifications
  notifications: {
    list: (filter?: 'unread' | 'all') =>
      request<Notification[]>(`/notifications${filter ? `?filter=${filter}` : ''}`),
    unreadCount: () => request<{ count: number }>('/notifications/unread-count'),
    markRead: (id: string) =>
      request<{ read: boolean }>(`/notifications/${id}/read`, { method: 'POST' }),
    markAllRead: () => request<{ updated: number }>('/notifications/read-all', { method: 'POST' }),
  },

  // Push subscriptions (Web Push)
  push: {
    vapidKey: () => request<{ publicKey: string }>('/push/vapid-key'),
    subscribe: (data: PushSubscriptionInput) =>
      request<{ subscribed: boolean }>('/push/subscribe', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    unsubscribe: (endpoint: string) =>
      request<{ subscribed: boolean }>('/push/subscribe', {
        method: 'DELETE',
        body: JSON.stringify({ endpoint }),
      }),
  },

  // Members
  members: {
    list: (boardId: string) => request<Member[]>(`/boards/${boardId}/members`),
    add: (boardId: string, data: { userId: string; role?: string }) =>
      request<Member>(`/boards/${boardId}/members`, { method: 'POST', body: JSON.stringify(data) }),
    remove: (boardId: string, userId: string) =>
      request<void>(`/boards/${boardId}/members/${userId}`, { method: 'DELETE' }),
    join: (boardId: string) => request<Member>(`/boards/${boardId}/join`, { method: 'POST' }),
    leave: (boardId: string) => request<void>(`/boards/${boardId}/leave`, { method: 'POST' }),
  },

  // Views
  views: {
    list: (boardId: string) =>
      request<RawViewRow[]>(`/boards/${boardId}/views`).then((rows) => rows.map(parseViewRow)),
    get: (id: string) => request<RawViewRow>(`/views/${id}`).then(parseViewRow),
    create: (data: {
      boardId: string;
      name: string;
      filters: ViewFilters;
      groupBy?: string;
      sortBy?: string;
      layout?: string;
      shared: boolean;
      position?: number;
    }) =>
      request<RawViewRow>('/views', { method: 'POST', body: JSON.stringify(data) }).then(
        parseViewRow,
      ),
    update: (
      id: string,
      data: Partial<Pick<View, 'name' | 'groupBy' | 'sortBy' | 'layout' | 'position'>> & {
        filters?: ViewFilters;
      },
    ) =>
      request<RawViewRow>(`/views/${id}`, { method: 'PATCH', body: JSON.stringify(data) }).then(
        parseViewRow,
      ),
    delete: (id: string) => request<void>(`/views/${id}`, { method: 'DELETE' }),
  },

  // Projects (workspace-level since v2). The list endpoint returns rows with a
  // { total, completed } progress rollup; the detail endpoint embeds tasks
  // (across boards) + the full rollup.
  projects: {
    list: () => request<ProjectListItem[]>('/projects'),
    get: (id: string) => request<ProjectDetail>(`/projects/${id}`),
    create: (data: {
      name: string;
      description?: string;
      icon?: string;
      leadId?: string;
      status?: ProjectStatus;
      startDate?: string;
      targetDate?: string;
    }) =>
      request<Project>('/projects', {
        method: 'POST',
        body: JSON.stringify(data),
      }),
    update: (
      id: string,
      // null clears description/leadId/startDate/targetDate; an omitted key
      // leaves the field untouched.
      data: Partial<{
        name: string;
        description: string | null;
        icon: string;
        leadId: string | null;
        status: ProjectStatus;
        startDate: string | null;
        targetDate: string | null;
      }>,
    ) => request<Project>(`/projects/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
    delete: (id: string) => request<void>(`/projects/${id}`, { method: 'DELETE' }),
  },

  // MCP
  mcp: (body: unknown) => request<unknown>('/mcp', { method: 'POST', body: JSON.stringify(body) }),
};
