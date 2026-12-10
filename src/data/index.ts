// Data layer: the only place that talks to the database for clients, tasks and subtasks.
// Every function validates its untrusted input and throws DataError (invalid_input | not_found | conflict).
export * from "./adAccounts";
export * from "./agentAlerts";
export * from "./clients";
export * from "./errors";
export * from "./subtasks";
export * from "./tasks";
export * from "./taskStatus";
export * from "./types";
export { slugify } from "./validation";
