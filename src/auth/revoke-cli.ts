// Thin shell over revokeSessions(): reads one argument, prints the account identification and the
// counts, and exits non-zero when nothing matched. Never prints tokens or session hashes.

import { closeSharedDb, getDb } from "@/db/client";
import { isEmailIdentifier, revokeSessions } from "./revoke";

const identifier = process.argv[2];

if (!identifier) {
  console.error("usage: pnpm auth:revoke <google_sub|email>");
  process.exit(2);
}

let exitCode = 0;
try {
  const { usersFound, sessionsDeleted } = await revokeSessions(identifier, getDb().db);
  if (usersFound === 0) {
    console.error(
      isEmailIdentifier(identifier)
        ? `no account found with e-mail ${identifier}`
        : `no account found with google_sub ${identifier}`,
    );
    exitCode = 1;
  } else {
    const kind = isEmailIdentifier(identifier) ? "e-mail" : "google_sub";
    console.log(`revoked ${sessionsDeleted} session(s) for ${usersFound} account(s) with ${kind} ${identifier}`);
  }
} catch {
  console.error("auth:revoke failed: could not revoke sessions; check the database connection and write permission");
  exitCode = 1;
} finally {
  await closeSharedDb();
}
process.exit(exitCode);
