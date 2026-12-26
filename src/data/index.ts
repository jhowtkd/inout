// Data layer: the only place that talks to the database for clients, tasks and their catalogue.
// Every function validates its untrusted input and throws DataError (invalid_input | not_found | conflict).
export * from "./activity-types";
export * from "./adAccounts";
export * from "./agentAlerts";
export * from "./agentRunRequests";
export * from "./client-page";
export * from "./clients";
export * from "./clients-overview";
export * from "./collection";
export * from "./director";
export * from "./director-spend";
export * from "./errors";
export * from "./priorities";
export * from "./task-counts";
export * from "./task-events";
export * from "./task-group-list";
export * from "./tasks";
export * from "./today";
export * from "./today-agenda";
export * from "./transitions";
export * from "./types";
export * from "./users";
export * from "./workstreams";
export { slugify } from "./validation";
