/**
 * Loaded on demand by `analytics.ts`. The slim build has no session replay or
 * click tracking to turn on, and never loads more code from PostHog.
 */
import "posthog-js/dist/exception-autocapture"

export { ErrorTrackingExtensions } from "posthog-js/dist/extension-bundles"
export { posthog } from "posthog-js/dist/module.slim.no-external"
