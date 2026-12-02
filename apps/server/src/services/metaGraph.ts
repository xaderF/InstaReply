/**
 * Meta Graph API version used for every call (sending, OAuth, profile lookup).
 * Meta retires each version about two years after release: v20.0 stopped working on
 * 2026-09-24. Check https://developers.facebook.com/docs/graph-api/changelog/versions
 * and bump this when the current version nears its end date.
 */
export const GRAPH_VERSION = "v26.0";

export const GRAPH_BASE_URL = `https://graph.facebook.com/${GRAPH_VERSION}`;

/** Upper bound for a single Meta HTTP call, so a hung request can't stall the queue. */
export const META_REQUEST_TIMEOUT_MS = 10_000;
