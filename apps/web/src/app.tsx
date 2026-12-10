import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from '@/components/ui/sonner';
import { AuthProvider } from '@/contexts/auth-context';
import { SidebarLayout } from '@/components/sidebar-layout';
import { AppCommandDeck } from '@/components/app-command-deck';
import { HomePage } from '@/pages/home-page';
import { TasksPage } from '@/pages/tasks-page';
import { SettingsPage } from '@/pages/settings-page';
import { AccountPage } from '@/pages/account-page';
import { NotFoundPage } from '@/pages/not-found-page';
import { OnboardingPage } from '@/pages/onboarding-page';
import { LoginPage } from '@/pages/login-page';
import { ForgotPasswordPage } from '@/pages/forgot-password-page';
import { ResetPasswordPage } from '@/pages/reset-password-page';
import { SignupPage } from '@/pages/signup-page';

import { KanbanBoard } from '@/components/kanban-board';
import {
  BoardSettingsPage,
  GeneralSettingsRoute,
  StatusesSettingsRoute,
  LabelsSettingsRoute,
  MembersSettingsRoute,
  DangerSettingsRoute,
} from '@/pages/board-settings-page';
import { BoardDocumentsPage } from '@/pages/board-documents-page';
import { DocumentEditorPage } from '@/pages/document-editor-page';
import { ProjectsPage } from '@/pages/projects-page';
import { ProjectDetailPage } from '@/pages/project-detail-page';
import { BoardsPage } from '@/pages/boards-page';
import { TaskDetailPage } from '@/pages/task-detail-page';
import { InboxPage } from '@/pages/inbox-page';
import { PublicTaskPage } from '@/pages/public-task-page';
import { PublicDocumentPage } from '@/pages/public-document-page';

/**
 * The authenticated app. Everything here sits under AuthProvider, whose init
 * effect hits /auth/status on every route and redirects to /login when there is
 * no stored session.
 */
function AuthedRoutes() {
  return (
    <AuthProvider>
      <AppCommandDeck />
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
        <Route path="/signup/:token" element={<SignupPage />} />
        <Route
          path="/"
          element={
            <SidebarLayout>
              <HomePage />
            </SidebarLayout>
          }
        />
        <Route
          path="/boards"
          element={
            <SidebarLayout>
              <BoardsPage />
            </SidebarLayout>
          }
        />
        <Route
          path="/board/:id"
          element={
            <SidebarLayout>
              <KanbanBoard />
            </SidebarLayout>
          }
        />
        <Route
          path="/board/:id/settings"
          element={
            <SidebarLayout>
              <BoardSettingsPage />
            </SidebarLayout>
          }
        >
          <Route index element={<Navigate to="general" replace />} />
          <Route path="general" element={<GeneralSettingsRoute />} />
          <Route path="statuses" element={<StatusesSettingsRoute />} />
          <Route path="labels" element={<LabelsSettingsRoute />} />
          <Route path="members" element={<MembersSettingsRoute />} />
          <Route path="danger" element={<DangerSettingsRoute />} />
        </Route>
        <Route
          path="/board/:boardId/docs"
          element={
            <SidebarLayout>
              <BoardDocumentsPage />
            </SidebarLayout>
          }
        />
        <Route
          path="/board/:boardId/doc/:docId"
          element={
            <SidebarLayout>
              <DocumentEditorPage />
            </SidebarLayout>
          }
        />
        {/* Any doc by id — the only route for project docs, which have no board. */}
        <Route
          path="/doc/:docId"
          element={
            <SidebarLayout>
              <DocumentEditorPage />
            </SidebarLayout>
          }
        />
        <Route
          path="/board/:boardId/task/:taskId"
          element={
            <SidebarLayout>
              <TaskDetailPage />
            </SidebarLayout>
          }
        />
        <Route
          path="/projects"
          element={
            <SidebarLayout>
              <ProjectsPage />
            </SidebarLayout>
          }
        />
        <Route
          path="/projects/:projectId"
          element={
            <SidebarLayout>
              <ProjectDetailPage />
            </SidebarLayout>
          }
        />
        <Route
          path="/tasks"
          element={
            <SidebarLayout>
              <TasksPage />
            </SidebarLayout>
          }
        />
        <Route
          path="/settings"
          element={
            <SidebarLayout>
              <SettingsPage />
            </SidebarLayout>
          }
        />
        <Route
          path="/account"
          element={
            <SidebarLayout>
              <AccountPage />
            </SidebarLayout>
          }
        />

        <Route
          path="/inbox"
          element={
            <SidebarLayout>
              <InboxPage />
            </SidebarLayout>
          }
        />
        <Route
          path="/inbox/:notificationId"
          element={
            <SidebarLayout>
              <InboxPage />
            </SidebarLayout>
          }
        />

        <Route
          path="*"
          element={
            <SidebarLayout>
              <NotFoundPage />
            </SidebarLayout>
          }
        />
      </Routes>
    </AuthProvider>
  );
}

/**
 * The public task route is mounted ABOVE AuthProvider, not exempted from inside
 * it.
 *
 * AuthProvider redirects anonymous visitors to /login and carries a single
 * hardcoded escape hatch (`pathname.startsWith('/signup/')`). Adding a second
 * string check would leave the public page's correctness resting on a
 * `startsWith` that any refactor could quietly break — and it would still mount
 * inside the provider, so the /auth/status roundtrip and redirect flash would
 * happen anyway. Rendering it as a sibling makes it structural: a provider that
 * isn't above the page cannot redirect it.
 *
 * It also stays outside SidebarLayout, which calls useAuth/useBoards/useSocket
 * unconditionally and cannot render without a user.
 */
export function App() {
  return (
    <>
      <Toaster richColors />
      <BrowserRouter>
        <Routes>
          <Route path="/public/:identifier/:number" element={<PublicTaskPage />} />
          <Route path="/public/docs/:identifier/:number" element={<PublicDocumentPage />} />
          <Route path="*" element={<AuthedRoutes />} />
        </Routes>
      </BrowserRouter>
    </>
  );
}
