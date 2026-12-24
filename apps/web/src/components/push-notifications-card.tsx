import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { disablePush, enablePush, getPushState, type PushState } from '@/lib/push';

const STATE_COPY: Record<Exclude<PushState, 'unsubscribed' | 'subscribed'>, string> = {
  'needs-install':
    'On iPhone and iPad, add TaskForge to your Home Screen first, then open it from there and enable notifications.',
  unsupported: 'This browser does not support push notifications.',
  unavailable: 'Push notifications are available in the installed app or a production build.',
  denied:
    'Notifications are blocked for this site. Allow them in your browser settings, then reload.',
};

/**
 * Per-device Web Push opt-in on the Account page. The state is derived from the
 * browser itself (PushManager + stored subscription), not from the server, so it
 * reflects exactly what this device will receive.
 */
export function PushNotificationsCard() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getPushState()
      .then(setState)
      .catch(() => setState('unsupported'));
  }, []);

  const refreshState = async () => {
    try {
      setState(await getPushState());
    } catch {
      setState('unsupported');
    }
  };

  const handleToggle = async (checked: boolean) => {
    setBusy(true);
    try {
      await (checked ? enablePush() : disablePush());
      toast.success(
        checked
          ? 'Push notifications enabled on this device'
          : 'Push notifications disabled on this device',
      );
    } catch (err) {
      toast.error('Could not update push notifications', {
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      await refreshState();
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-3">
      <CardHeader>
        <CardTitle className="text-base">Push Notifications</CardTitle>
        <CardDescription>
          Get a notification when something lands in your inbox, even when TaskForge isn&apos;t
          open.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {state === null ? (
          <p className="text-sm text-muted-foreground">Checking…</p>
        ) : state === 'unsubscribed' || state === 'subscribed' ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-3">
              <Label htmlFor="push-notifications-toggle">Notifications on this device</Label>
              <Switch
                id="push-notifications-toggle"
                checked={state === 'subscribed'}
                disabled={busy}
                onCheckedChange={handleToggle}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Applies to this device only. Enable it on each device you use.
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{STATE_COPY[state]}</p>
        )}
      </CardContent>
    </Card>
  );
}
