// Thin shell over setUserRole(): reads an e-mail and a role, prints how many accounts changed, and
// exits non-zero when nothing matched. A recycled e-mail matching several accounts changes none of
// them: the error lists the accounts and the operator retries with --sub to pick one. Never prints
// anything but the counts, the role and (for an ambiguous e-mail) the account list.
import { closeSharedDb } from "@/db/client";
import { isDataError } from "@/data/errors";
import { parseUserRole, setUserRole } from "./role";

const USAGE = "usage: pnpm user:role <email> <admin|manager|member> [--sub <google_sub>]";

const email = process.argv[2];
const roleArg = process.argv[3];
const rest = process.argv.slice(4);

let sub: string | undefined;
let usageError = false;
if (rest.length === 0) {
  // Nothing more to parse.
} else if (rest.length === 2 && rest[0] === "--sub" && rest[1]) {
  sub = rest[1];
} else {
  usageError = true;
}

if (!email || !roleArg || usageError) {
  console.error(USAGE);
  process.exit(2);
}

let exitCode = 0;
try {
  const role = parseUserRole(roleArg);
  const { usersFound } = await setUserRole(email, role, sub === undefined ? {} : { sub });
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
