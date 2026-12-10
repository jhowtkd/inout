// Thin shell over setUserRole(): reads an e-mail and a role, prints how many accounts changed, and
// exits non-zero when nothing matched. Never prints anything but the counts and the role.
import { closeSharedDb, getDb } from "@/db/client";
import { isDataError } from "@/data/errors";
import { parseUserRole, setUserRole } from "./role";

const email = process.argv[2];
const roleArg = process.argv[3];

if (!email || !roleArg) {
  console.error("usage: pnpm user:role <email> <admin|manager|member>");
  process.exit(2);
}

let exitCode = 0;
try {
  const role = parseUserRole(roleArg);
  const { usersFound } = await setUserRole(email, role, getDb().db);
  if (usersFound === 0) {
    console.error(`no account found with e-mail ${email}`);
    exitCode = 1;
  } else {
    console.log(`set role ${role} for ${usersFound} account(s) with e-mail ${email}`);
  }
} catch (error) {
  if (isDataError(error)) console.error(`user:role failed: ${error.message}`);
  else console.error("user:role failed: could not set the role; check the database connection and write permission");
  exitCode = 1;
} finally {
  await closeSharedDb();
}
process.exit(exitCode);
