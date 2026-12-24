/**
 * The JSON body of every Web Push message TaskForge sends. The service worker
 * (apps/web/src/sw.js) reads these fields to render and route the notification.
 */
export interface PushPayload {
  title: string;
  body: string;
  /** App-relative URL the OS notification opens on click, e.g. /inbox/<id>. */
  url: string;
  /** Groups/replaces notifications with the same tag in the OS UI. */
  tag: string;
}
