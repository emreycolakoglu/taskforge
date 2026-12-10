/**
 * SubscribeButton — the visible subscription control mounted in the task
 * detail sidebar (TFG-36). State and the mutation live in TaskDetailView; this
 * component only reflects them.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SubscribeButton } from './subscribe-button';

describe('SubscribeButton', () => {
  it('shows Subscribe and reflects the pressed state when unsubscribed', () => {
    render(<SubscribeButton subscribed={false} onToggle={vi.fn()} />);

    const button = screen.getByRole('button', { name: 'Subscribe' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows Subscribed when subscribed and toggles on click', () => {
    const onToggle = vi.fn();
    render(<SubscribeButton subscribed onToggle={onToggle} />);

    const button = screen.getByRole('button', { name: 'Subscribed' });
    expect(button).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('disables the control while loading or pending', () => {
    const { rerender } = render(<SubscribeButton subscribed={false} onToggle={vi.fn()} loading />);
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeDisabled();

    rerender(<SubscribeButton subscribed={false} onToggle={vi.fn()} pending />);
    expect(screen.getByRole('button')).toBeDisabled();
  });
});
