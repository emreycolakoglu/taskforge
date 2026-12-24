export interface Board {
  id: string;
  name: string;
  slug: string;
  identifier: string;
  description?: string;
  icon?: string | null;
  createdAt: string;
  statuses?: Status[];
  labels?: Label[];
  members?: Member[];
  _count?: { statuses: number; tasks: number; members?: number };
  nextTaskNum?: number;
}

export type StatusType =
  'triage' | 'backlog' | 'todo' | 'in_progress' | 'done' | 'cancelled' | 'duplicate';

export interface Status {
  id: string;
  boardId: string;
  name: string;
  type: StatusType;
  position: number;
  color?: string;
  progress?: number | null;
  tasks?: Task[];
  _count?: { tasks: number };
}

export interface Task {
  id: string;
  statusId: string;
  boardId: string;
  number: number;
  taskNumber: string;
  title: string;
  description?: string;
  position: number;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  doneAt?: string | null;
  assigneeId?: string | null;
  assignee?: User | null;
  metadata?: string;
  dueDate?: string;
  estimate?: number | null;
  parentId?: string | null;
  parent?: {
    id: string;
    number: number;
    taskNumber?: string;
    title: string;
    board?: { identifier: string };
  } | null;
  subTasks?: Task[];
  isPublic?: boolean;
  projectId?: string | null;
  /** Hydrated on task payloads for the project chip/badge (null when none). */
  project?: { id: string; name: string; icon?: string | null } | null;
  createdAt: string;
  updatedAt: string;
  status?: Status;
  labels?: TaskLabel[];
  taskLabels?: TaskLabel[];
  comments?: Comment[];
  activity?: Activity[];
  attachments?: Attachment[];
  _count?: { comments: number };
  blockedByCount?: number;
  blockingCount?: number;
  /** Frontend-only flag for optimistic rendering. Never set by the API. */
  isOptimistic?: boolean;
}

export type RelationType = 'blocks' | 'related_to' | 'duplicate_of';

export interface RelationEntry {
  relationId: string;
  type: RelationType;
  task: { id: string; taskNumber: string; title: string };
}

export interface TaskRelations {
  taskId: string;
  blocking: RelationEntry[];
  blockedBy: RelationEntry[];
  relatedTo: RelationEntry[];
  duplicateOf: RelationEntry[];
  duplicates: RelationEntry[];
}

export interface TaskLabel {
  taskId: string;
  labelId: string;
  assignedAt: string;
  label: Label;
}

export interface Label {
  id: string;
  boardId: string;
  name: string;
  color: string;
  createdAt: string;
  updatedAt: string;
}

export interface CommentReaction {
  emoji: string;
  userIds: string[];
}

export interface Comment {
  id: string;
  taskId: string;
  parentId?: string | null;
  author: string;
  authorId?: string | null;
  body: string;
  editedAt?: string | null;
  deletedAt?: string | null;
  reactions?: CommentReaction[];
  attachments?: Attachment[];
  replies: Comment[];
  createdAt: string;
}

export interface Activity {
  id: string;
  taskId: string;
  actor: string;
  action: string;
  detail?: string;
  createdAt: string;
}

export interface Member {
  id: string;
  boardId: string;
  userId: string;
  role: 'admin' | 'member' | 'viewer';
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: 'admin' | 'member';
  createdAt: string;
  updatedAt: string;
}

export type AttachmentSubjectType = 'task' | 'comment' | 'document';

export interface Attachment {
  id: string;
  subjectType: AttachmentSubjectType;
  subjectId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  uploaderId: string | null;
  uploader: Pick<User, 'id' | 'displayName'> | null;
  createdAt: string;
}

export interface AuthStatus {
  onboarded: boolean;
  title: string | null;
}

export interface OnboardRequest {
  email: string;
  password: string;
  displayName: string;
  title: string;
}

export interface AuthResponse {
  user: User;
  session: {
    token: string;
    expiresAt: string;
  };
}

export interface InviteTokenResponse {
  id: string;
  token: string;
  expiresAt: string;
  recipientEmail: string | null;
}

export interface Invite {
  id: string;
  token: string;
  createdBy: string;
  creatorName: string;
  usedBy: string | null;
  usedAt: string | null;
  recipientEmail: string | null;
  expiresAt: string;
  createdAt: string;
  isExpired: boolean;
  isUsed: boolean;
}

export interface Settings {
  id: string;
  title: string;
  onboarded: boolean;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUsername: string | null;
  smtpPasswordSet: boolean;
  smtpFromEmail: string | null;
  smtpFromName: string;
  smtpSecure: boolean;
  maxFileSizeMb: number;
  allowedMimeTypes: string[];
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AttachmentPolicy {
  maxFileSizeMb: number;
  allowedMimeTypes: string[];
}

export interface UpdateSettingsPayload {
  title?: string;
  smtpHost?: string | null;
  smtpPort?: number | null;
  smtpUsername?: string | null;
  smtpPassword?: string;
  smtpFromEmail?: string | null;
  smtpFromName?: string | null;
  smtpSecure?: boolean;
  maxFileSizeMb?: number;
  allowedMimeTypes?: string[];
}

export interface Notification {
  id: string;
  userId: string;
  taskId: string;
  activityId: string;
  action: string;
  summary: string;
  readAt: string | null;
  createdAt: string;
  task?: { id: string; title: string; number: number; board: { identifier: string } };
}

/** Sent to POST /api/push/subscribe: the browser's push subscription to register. */
export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface TaskSubscriptionState {
  subscribed: boolean;
}

/**
 * A document hangs off exactly one subject: a task (boardId + taskId set,
 * board-numbered) or a project (Projects v2: projectId set, boardId/taskId
 * null, project-numbered, never publishable).
 */
export interface Document {
  id: string;
  boardId: string | null;
  taskId: string | null;
  projectId?: string | null;
  project?: { id: string; name: string; icon?: string | null } | null;
  number: number;
  docNumber: string;
  boardIdentifier?: string | null;
  taskNumber?: string | null;
  taskTitle?: string | null;
  title: string;
  body: string;
  isPublic: boolean;
  attachments?: Attachment[];
  createdAt: string;
  updatedAt: string;
}

/**
 * The curated task shape served to unauthenticated visitors by
 * GET /api/public/tasks/:identifier/:number.
 *
 * Intentionally NOT `Partial<Task>` — it is a different, narrower thing. No ids,
 * no board, no activity, no sub-tasks, no parent, and the assignee is a bare
 * display name rather than a User. Comments are threaded (`PublicComment`
 * trees with `replies`); keep the payload that way; see PublicService.
 */
/** Read-only threaded comment on the public task page. No ids leak beyond the comment id. */
export interface PublicComment {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  replies: PublicComment[];
}

export interface PublicTask {
  taskNumber: string;
  title: string;
  description: string | null;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: { name: string; color: string };
  assignee: string | null;
  labels: { name: string; color: string }[];
  comments: PublicComment[];
  createdAt: string;
  updatedAt: string;
}

/** The curated doc payload served to unauthenticated visitors. No ids, no board. */
export interface PublicDocument {
  docNumber: string;
  taskNumber: string;
  taskTitle: string;
  title: string;
  body: string;
  updatedAt: string;
}

/**
 * A board project (TFG-34) — a named roadmap container grouping tasks.
 * Status is a lifecycle word, not a board column: planned | started |
 * completed | paused | canceled. Dates travel as ISO strings and are
 * null when unset (the create form omits them).
 */
export type ProjectStatus = 'planned' | 'started' | 'completed' | 'paused' | 'canceled';

/** Lifecycle chip label — capitalized status word, muted styling. Shared by the projects list + detail pages. */
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planned: 'Planned',
  started: 'Started',
  completed: 'Completed',
  paused: 'Paused',
  canceled: 'Canceled',
};

/**
 * Minimal project reference for pickers and card badges: the workspace project
 * list hydrates these (id/name/icon), pickers pass them down as props.
 */
export interface ProjectMeta {
  id: string;
  name: string;
  icon?: string | null;
}

/** Workspace-level project row (Projects v2 — no boardId; tasks span boards). */
export interface Project {
  id: string;
  name: string;
  description?: string | null;
  icon?: string | null;
  leadId?: string | null;
  status: ProjectStatus;
  completedAt?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * GET /api/projects list row: the project plus a { total, completed } rollup
 * (completed = tasks whose status.type === 'done'), computed server-side
 * because the list page has no board to fetch tasks from.
 */
export interface ProjectListItem extends Project {
  progress: { total: number; completed: number };
}

/**
 * GET /api/projects/:id rollup: the project row plus its tasks and the
 * completed/total count derived from task status.type === 'done'.
 */
export interface ProjectDetail extends Project {
  tasks?: Task[];
  progress?: { total: number; completed: number; byStatus: Record<string, number> };
}

export type ViewGroupBy = 'status' | 'assignee' | 'priority' | 'label' | 'none';
export type ViewSortBy = 'position' | 'priority' | 'dueDate' | 'title';

export interface ViewFilters {
  labelIds?: string[];
  assigneeIds?: string[];
  priorities?: ('low' | 'medium' | 'high' | 'urgent')[];
  dueDateRange?: { from?: string | null; to?: string | null };
  searchQuery?: string;
}

/**
 * A saved board view. `userId` is the CREATOR for both personal and shared
 * views (never null); shared-ness is carried by `isShared`. The API stores
 * `filters` as a JSON string column — `api.views` parses it into a
 * `ViewFilters` object before anything downstream sees the row.
 */
export interface View {
  id: string;
  boardId: string;
  userId: string;
  isShared: boolean;
  name: string;
  filters: ViewFilters;
  groupBy: ViewGroupBy;
  sortBy: ViewSortBy;
  layout: 'board' | 'list';
  position: number;
  createdAt: string;
  updatedAt: string;
}

export const API_BASE = '/api';

export const PREDEFINED_COLORS = [
  '#EF4444', // red
  '#F97316', // orange
  '#F59E0B', // amber
  '#22C55E', // green
  '#14B8A6', // teal
  '#06B6D4', // cyan
  '#3B82F6', // blue
  '#6366F1', // indigo
  '#A855F7', // purple
  '#EC4899', // pink
  '#78716C', // stone
  '#64748B', // slate
];
