/**
 * TaskDetailView — reusable task detail body (everything below the breadcrumb bar).
 *
 * Extracted from TaskDetailPage so the inbox right column (Task 10) can reuse the
 * same two-column layout (ScrollArea main + DetailPropertiesSidebar) without the
 * breadcrumb bar and prev/next navigation, which stay page-level concerns.
 *
 * Owns all data hooks + handlers it needs; callers only provide ids and an
 * optional onNavigateTask for parent/sub-task links.
 */

import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { useTask, useUpdateTask, useTasksByBoard, useCreateTask } from '@/hooks/use-tasks';
import { useTaskRelations, useCreateRelation, useRemoveRelation } from '@/hooks/use-relations';
import { useSubscription, useSubscribe, useUnsubscribe } from '@/hooks/use-subscriptions';
import { useBoardFull } from '@/hooks/use-boards';
import {
  useComments,
  useCreateComment,
  useDeleteComment,
  useUpdateComment,
  useReactToComment,
} from '@/hooks/use-comments';
import { useUserDirectory } from '@/hooks/use-users';
import { useLabels } from '@/hooks/use-labels';
import { useProjects } from '@/hooks/use-projects';
import { useIsMobile } from '@/hooks/use-mobile';
import { useSocket } from '@/hooks/use-socket';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { DetailTitleBlock } from '@/components/detail-title-block';
import { DetailDescriptionEditor } from '@/components/detail-description-editor';
import { DetailSubIssues } from '@/components/detail-sub-issues';
import { DetailDocuments } from '@/components/detail-documents';
import { DetailActivity } from '@/components/detail-activity';
import { DetailComments } from '@/components/detail-comments';
import { DetailPropertiesSidebar } from '@/components/detail-properties-sidebar';
import { AttachmentSection } from '@/components/attachment-section';
import { useUploadAttachment } from '@/hooks/use-attachments';
import { useTaskCommand, type RelationPickerTarget } from '@/lib/task-commands';
import type { RelationType, Task } from '@/types';

interface TaskDetailViewProps {
  taskId: string;
  boardId: string;
  onNavigateTask?: (id: string) => void;
  /** Controlled Sheet state for the mobile properties sidebar. */
  propertiesSheetOpen?: boolean;
  onPropertiesSheetOpenChange?: (open: boolean) => void;
  /**
   * TFG-59: full-width layout (no max-w cap); fixed/centered when false.
   * Optional so the inbox pane (no width toggle) gets the centered default.
   */
  wide?: boolean;
}

export function TaskDetailView({
  taskId,
  boardId,
  onNavigateTask,
  propertiesSheetOpen,
  onPropertiesSheetOpenChange,
  wide = false,
}: TaskDetailViewProps) {
  const navigateToTask = onNavigateTask ?? ((id: string) => {});

  const { data: task } = useTask(taskId);
  const { data: board } = useBoardFull(boardId);
  const { data: comments = [] } = useComments(taskId);
  const { data: users = [] } = useUserDirectory();
  const { data: _labels = [] } = useLabels(boardId);
  const { data: projects = [] } = useProjects();
  const { data: boardTasks = [] } = useTasksByBoard(boardId);
  useSocket(boardId);

  const updateTask = useUpdateTask();
  const createComment = useCreateComment();
  const deleteComment = useDeleteComment();
  const updateComment = useUpdateComment();
  const reactToComment = useReactToComment();
  const uploadAttachment = useUploadAttachment();
  const createTask = useCreateTask();
  const { data: relations } = useTaskRelations(taskId);
  const createRelation = useCreateRelation();
  const removeRelation = useRemoveRelation();

  // TFG-36 — subscription lives here so the sidebar button and the `S`
  // shortcut share one mutation; the relation picker opens on command.
  const { data: subscription, isLoading: subscriptionLoading } = useSubscription(taskId);
  const subscribe = useSubscribe();
  const unsubscribe = useUnsubscribe();
  const [relationPicker, setRelationPicker] = useState<RelationPickerTarget | null>(null);

  const uploadFiles = useCallback(
    async (commentId: string, files: File[], taskId: string) => {
      const results = await Promise.allSettled(
        files.map((file) =>
          uploadAttachment.mutateAsync({
            subjectType: 'comment',
            subjectId: commentId,
            boardId,
            taskId,
            file,
          }),
        ),
      );
      const failedFiles = files.filter((_, index) => results[index].status === 'rejected');
      const failed = results.find((result) => result.status === 'rejected');
      if (failed?.status === 'rejected') {
        toast.error('Failed to upload attachment', {
          description: failed.reason instanceof Error ? failed.reason.message : 'Please try again.',
        });
      }
      return { commentId, failedFiles };
    },
    [uploadAttachment],
  );

  // ── Handlers ───────────────────────────────────────────────────────────────

  const handleUpdate = useCallback(
    (data: Partial<Task>) => {
      if (!task || !boardId) return;
      updateTask.mutate({ id: task.id, boardId, data });
    },
    [task, boardId, updateTask],
  );

  const handleAddComment = useCallback(
    async (body: string, parentId?: string, files: File[] = [], commentId?: string) => {
      if (!task) return;
      const uploadedCommentId =
        commentId ??
        (
          await createComment.mutateAsync({
            taskId: task.id,
            author: 'user',
            body,
            parentId,
          })
        ).id;
      return uploadFiles(uploadedCommentId, files, task.id);
    },
    [task, createComment, uploadFiles],
  );

  const handleDeleteComment = useCallback(
    (commentId: string) => {
      if (!task) return;
      deleteComment.mutate({ id: commentId, taskId: task.id });
    },
    [task, deleteComment],
  );

  const handleEditComment = useCallback(
    async (commentId: string, body: string, files: File[] = [], skipUpdate = false) => {
      if (!task) return;
      if (!skipUpdate) await updateComment.mutateAsync({ id: commentId, body, taskId: task.id });
      return uploadFiles(commentId, files, task.id);
    },
    [task, updateComment, uploadFiles],
  );

  const handleReactToComment = useCallback(
    (commentId: string, emoji: string) => {
      if (!task) return;
      reactToComment.mutate({ id: commentId, emoji, taskId: task.id });
    },
    [task, reactToComment],
  );

  const handleCreateSubTask = useCallback(
    (title: string) => {
      if (!task || !boardId) return;
      createTask.mutate({
        statusId: task.statusId,
        title,
        boardId,
        parentId: task.id,
      });
    },
    [task, boardId, createTask],
  );

  const handleAddRelation = useCallback(
    (otherTaskId: string, type: RelationType, direction?: 'source' | 'target') => {
      if (!task || !boardId) return;
      createRelation.mutate({
        taskId: task.id,
        boardId,
        otherTaskId,
        type,
        direction,
      });
    },
    [task, boardId, createRelation],
  );

  const handleRemoveRelation = useCallback(
    (relationId: string) => {
      if (!task || !boardId) return;
      removeRelation.mutate({ taskId: task.id, boardId, relationId });
    },
    [task, boardId, removeRelation],
  );

  const subscribed = subscription?.subscribed ?? false;
  const subscriptionPending = subscribe.isPending || unsubscribe.isPending;

  const toggleSubscription = useCallback(() => {
    if (subscriptionLoading) return;
    if (subscribed) unsubscribe.mutate(taskId);
    else subscribe.mutate(taskId);
  }, [subscriptionLoading, subscribed, subscribe, unsubscribe, taskId]);

  useTaskCommand((command) => {
    if (command.type === 'toggle-subscribe') {
      toggleSubscription();
      return;
    }
    // On a phone/tablet with a hardware keyboard the sidebar lives in a Sheet;
    // open it so the pre-set picker is actually visible.
    onPropertiesSheetOpenChange?.(true);
    setRelationPicker(command.target);
  });

  const handleScrollTo = useCallback((anchor: string) => {
    document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  // TFG-57: hooks must run before any early return — calling useIsMobile only
  // after `if (!task) return null` crashes on cold navigation when the query
  // resolves mid-mount ("Rendered more hooks than during the previous render").
  const isMobile = useIsMobile();

  if (!task) return null;

  const formatTimestamp = (ts: string) => {
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  // ── Render ──────────────────────────────────────────────────────────────────

  const sidebar = (
    <DetailPropertiesSidebar
      task={task}
      board={board}
      users={users}
      boardTasks={boardTasks}
      relations={relations}
      projects={projects}
      onUpdate={handleUpdate}
      onAddRelation={handleAddRelation}
      onRemoveRelation={handleRemoveRelation}
      onNavigate={navigateToTask}
      onScrollTo={handleScrollTo}
      formatTimestamp={formatTimestamp}
      subscription={{
        subscribed,
        loading: subscriptionLoading,
        pending: subscriptionPending,
      }}
      onToggleSubscription={toggleSubscription}
      relationPickerRequest={relationPicker}
      onRelationPickerChange={setRelationPicker}
    />
  );

  return (
    <div className="flex flex-1 min-h-0">
      {/* Main content column */}
      <ScrollArea className="flex-1">
        {/* TFG-57: collapse the 32px gutters on phones.
            TFG-59: fixed mode centers the column; wide mode drops the cap. */}
        <div
          className={
            wide
              ? 'px-4 sm:px-8 py-6 space-y-8 bg-background'
              : 'px-4 sm:px-8 py-6 space-y-8 bg-background max-w-3xl mx-auto'
          }
        >
          <DetailTitleBlock
            task={task}
            onSaveTitle={(title) => handleUpdate({ title })}
            onNavigateParent={navigateToTask}
          />

          <DetailDescriptionEditor
            value={task.description ?? ''}
            onSave={(description) => handleUpdate({ description })}
          />

          <DetailSubIssues
            task={task}
            boardId={boardId}
            onNavigate={navigateToTask}
            onCreateSubTask={handleCreateSubTask}
            onAddRelation={(otherTaskId) => handleAddRelation(otherTaskId, 'related_to')}
          />

          <DetailDocuments taskId={task.id} boardId={boardId} />

          <AttachmentSection
            subjectType="task"
            subjectId={task.id}
            boardId={boardId}
            taskId={task.id}
          />

          <DetailActivity activity={task.activity ?? []} formatTimestamp={formatTimestamp} />

          <DetailComments
            comments={comments}
            onSubmit={handleAddComment}
            onDelete={handleDeleteComment}
            onEdit={handleEditComment}
            onReact={handleReactToComment}
            formatTimestamp={formatTimestamp}
            boardId={boardId}
            taskId={task.id}
          />
        </div>
      </ScrollArea>

      {/* Right sidebar — docked on desktop, Sheet on mobile */}
      {isMobile ? (
        <Sheet open={propertiesSheetOpen} onOpenChange={onPropertiesSheetOpenChange}>
          <SheetContent side="right" className="w-[300px] sm:max-w-[300px] p-0">
            {sidebar}
          </SheetContent>
        </Sheet>
      ) : (
        sidebar
      )}
    </div>
  );
}
