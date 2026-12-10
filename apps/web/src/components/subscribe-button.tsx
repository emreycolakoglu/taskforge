import { Bell, BellOff, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface SubscribeButtonProps {
  subscribed: boolean;
  onToggle: () => void;
  /** Subscription state is still loading. */
  loading?: boolean;
  /** A subscribe/unsubscribe request is in flight. */
  pending?: boolean;
}

/**
 * SubscribeButton — the visible subscription control in the task detail
 * sidebar (TFG-36). State and the mutation live one level up in
 * TaskDetailView so the `S` shortcut and this button share a single toggle
 * rather than two hook instances racing each other.
 */
export function SubscribeButton({
  subscribed,
  onToggle,
  loading = false,
  pending = false,
}: SubscribeButtonProps) {
  return (
    <Button
      variant={subscribed ? 'outline' : 'ghost'}
      size="sm"
      className="h-7 w-full justify-start text-xs"
      onClick={onToggle}
      disabled={loading || pending}
      aria-pressed={subscribed}
    >
      {pending ? (
        <Loader2 className="size-3.5 mr-2 animate-spin" />
      ) : subscribed ? (
        <Bell className="size-3.5 mr-2" />
      ) : (
        <BellOff className="size-3.5 mr-2" />
      )}
      {subscribed ? 'Subscribed' : 'Subscribe'}
    </Button>
  );
}
