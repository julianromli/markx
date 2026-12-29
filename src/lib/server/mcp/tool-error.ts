/**
 * A failure the model should read and recover from. The message is sent to
 * the client as is, so it must never carry internals; every other error is
 * logged and replaced with a generic message.
 */
export class ToolError extends Error {}

export const STORAGE_FULL =
  "The storage of this markx account is full. Delete images or videos to make room, or add a link instead."
