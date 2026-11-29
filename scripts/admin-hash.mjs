// Creates ADMIN_PASSWORD_HASH and a random ADMIN_SESSION_SECRET for .env.local / Vercel.
// Usage: npm run admin:hash            (prompts for the password, input hidden)
//        npm run admin:hash -- --stdin (reads the password from stdin, for scripts)
import { randomBytes, scrypt } from "node:crypto";
import { createInterface } from "node:readline";

function hash(password) {
  const salt = randomBytes(16);
  const N = 16384, r = 8, p = 1;
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? reject(err) : resolve(["scrypt", N, r, p, salt.toString("base64"), key.toString("base64")].join(":")),
    ),
  );
}

async function readPassword() {
  if (process.argv.includes("--stdin")) {
    let data = "";
    for await (const chunk of process.stdin) data += chunk;
    return data.replace(/\r?\n$/, "");
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.includes("Password")) process.stdout.write(s); };
  const answer = await new Promise((resolve) => rl.question("Password (min. 8 characters): ", resolve));
  rl.close();
  process.stdout.write("\n");
  return answer;
}

const password = await readPassword();
if (password.length < 8) {
  console.error("Use at least 8 characters.");
  process.exit(1);
}
console.log(`ADMIN_PASSWORD_HASH=${await hash(password)}`);
console.log(`ADMIN_SESSION_SECRET=${randomBytes(32).toString("base64url")}`);
console.log("\nPaste both lines into .env.local, and the values into Vercel → Settings → Environment Variables.");
