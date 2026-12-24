import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PushNotificationsCard } from './push-notifications-card';

const pushMock = vi.hoisted(() => ({
  getPushState: vi.fn(),
  enablePush: vi.fn().mockResolvedValue(undefined),
  disablePush: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/push', () => pushMock);

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: toastMock }));

import { getPushState } from '@/lib/push';

describe('PushNotificationsCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pushMock.enablePush.mockResolvedValue(undefined);
    pushMock.disablePush.mockResolvedValue(undefined);
  });

  it('shows checking text initially', () => {
    pushMock.getPushState.mockReturnValue(new Promise(() => {}));
    render(<PushNotificationsCard />);
    expect(screen.getByText('Checking…')).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('asks for the Home Screen install on iOS browser tabs', async () => {
    pushMock.getPushState.mockResolvedValue('needs-install');
    render(<PushNotificationsCard />);
    expect(await screen.findByText(/add TaskForge to your Home Screen first/i)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('explains unsupported browsers', async () => {
    pushMock.getPushState.mockResolvedValue('unsupported');
    render(<PushNotificationsCard />);
    expect(
      await screen.findByText('This browser does not support push notifications.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('explains the missing production service worker', async () => {
    pushMock.getPushState.mockResolvedValue('unavailable');
    render(<PushNotificationsCard />);
    expect(
      await screen.findByText(
        'Push notifications are available in the installed app or a production build.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('explains denied permission and offers no toggle', async () => {
    pushMock.getPushState.mockResolvedValue('denied');
    render(<PushNotificationsCard />);
    expect(
      await screen.findByText(
        'Notifications are blocked for this site. Allow them in your browser settings, then reload.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('enables push from an unchecked switch', async () => {
    pushMock.getPushState.mockResolvedValueOnce('unsubscribed').mockResolvedValueOnce('subscribed');
    render(<PushNotificationsCard />);
    const toggle = await screen.findByRole('switch');
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await waitFor(() => expect(pushMock.enablePush).toHaveBeenCalled());
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith('Push notifications enabled on this device'),
    );
    await waitFor(() => expect(screen.getByRole('switch')).toBeChecked());
  });

  it('disables push from a checked switch', async () => {
    pushMock.getPushState.mockResolvedValue('subscribed');
    render(<PushNotificationsCard />);
    const toggle = await screen.findByRole('switch');
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    await waitFor(() => expect(pushMock.disablePush).toHaveBeenCalled());
    await waitFor(() =>
      expect(toastMock.success).toHaveBeenCalledWith('Push notifications disabled on this device'),
    );
  });

  it('shows an error toast when enabling fails and refreshes state', async () => {
    pushMock.getPushState.mockResolvedValueOnce('unsubscribed').mockResolvedValueOnce('denied');
    pushMock.enablePush.mockRejectedValueOnce(new Error('denied by browser'));
    render(<PushNotificationsCard />);
    const toggle = await screen.findByRole('switch');
    await userEvent.click(toggle);
    await waitFor(() =>
      expect(toastMock.error).toHaveBeenCalledWith('Could not update push notifications', {
        description: 'denied by browser',
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByText(
          'Notifications are blocked for this site. Allow them in your browser settings, then reload.',
        ),
      ).toBeInTheDocument(),
    );
  });
});
