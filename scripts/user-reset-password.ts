/**
 * Sets a temporary password for a user from the server console: the way back
 * in when no administrator can sign in.
 *
 *   npm run user:reset-password -- <username> [--generate] [--activate]
 *
 * The new password is taken from, in this order:
 *   1. the QC_NEW_PASSWORD environment variable;
 *   2. --generate (or no terminal attached): a random one, printed once;
 *   3. a prompt, typed twice without echo.
 * It must meet the password rules in Settings. The user has to change it at
 * the next sign-in, the account is unlocked and all of its sessions end.
 * --activate also reactivates a deactivated account.
 *
 * Connection: DATABASE_URL (the application role), else DATABASE_MIGRATE_URL.
 */
import { passwordProblems } from '@/core/auth';
import { withDefaults } from '@/core/defaults';
import type { Settings, UserRecord } from '@/domain/types';
import { consoleAudit, runCli, withPool } from '@/server/pg/cli';
import { createPgRepo } from '@/server/pg/repo';
import { serverPlatform } from '@/server/platform';

const log = (message: string) => console.log(`[user:reset-password] ${message}`);

/** Input received after the end of a line (pasted or typed ahead); it belongs to the next prompt. */
let typedAhead = '';

/** Reads a line from the terminal without showing it. */
function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    let value = '';
    let listening = false;
    const finish = (rest: string) => {
      typedAhead = rest;
      if (listening) {
        input.setRawMode(false);
        input.pause();
        input.off('data', take);
      }
      process.stdout.write('\n');
    };
    /** Takes typed characters; true once the line is complete. */
    const take = (chunk: string): boolean => {
      const chars = [...chunk];
      for (let i = 0; i < chars.length; i += 1) {
        const char = chars[i];
        if (char === '\r' || char === '\n' || char === '\u0004') {
          const rest = chars.slice(i + 1).join('');
          finish(char === '\r' && rest.startsWith('\n') ? rest.slice(1) : rest);
          resolve(value);
          return true;
        }
        if (char === '\u0003') {
          finish('');
          reject(new Error('cancelled.'));
          return true;
        }
        if (char === '\u007f' || char === '\b') value = [...value].slice(0, -1).join('');
        else value += char;
      }
      return false;
    };
    process.stdout.write(prompt);
    const waiting = typedAhead;
    typedAhead = '';
    if (waiting && take(waiting)) return;
    listening = true;
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.resume();
    input.on('data', take);
  });
}

/** A random password that meets the rules whatever they are set to. */
function generatePassword(settings: Settings, username: string): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const random = serverPlatform.randomToken().slice(0, Math.max(16, settings.passwordMinLength));
    const candidate = `${random}-Aa7`;
    if (!passwordProblems(candidate, settings, username).length) return candidate;
  }
  throw new Error('could not generate a password that meets the password rules.');
}

runCli('user:reset-password', async () => {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((arg) => arg.startsWith('--')));
  const names = args.filter((arg) => !arg.startsWith('--'));
  const unknown = [...flags].filter((flag) => flag !== '--generate' && flag !== '--activate');
  if (names.length !== 1 || unknown.length) {
    throw new Error('usage: npm run user:reset-password -- <username> [--generate] [--activate]');
  }
  const username = names[0].trim();

  await withPool('app', 'reset-password', async (pool) => {
    const repo = createPgRepo(pool);
    const found = await repo.getByKey('user', username);
    if (!found) throw new Error(`no user named "${username}".`);
    const settings = withDefaults(await repo.loadSettings());

    let password = process.env.QC_NEW_PASSWORD ?? '';
    let generated = false;
    if (!password) {
      if (flags.has('--generate') || !process.stdin.isTTY) {
        password = generatePassword(settings, found.username);
        generated = true;
      } else {
        password = await readHidden(`New temporary password for ${found.username}: `);
        if ((await readHidden('Repeat it: ')) !== password) throw new Error('the two entries differ; nothing was changed.');
      }
    }
    const problems = passwordProblems(password, settings, found.username);
    if (problems.length) throw new Error(`password not accepted. ${problems.join(' ')}`);
    const passwordHash = await serverPlatform.hashPassword(password);

    const updated = await repo.transaction(async (tx) => {
      const record = await tx.get('user', found.id);
      if (!record) throw new Error(`user "${found.username}" no longer exists.`);
      const at = serverPlatform.now().toISOString();
      const next: UserRecord = {
        ...record,
        passwordHash,
        mustChangePassword: true,
        failedAttempts: 0,
        lockedUntil: null,
        active: flags.has('--activate') ? true : record.active,
        passwordChangedAt: at,
        updatedAt: at,
        version: record.version + 1,
      };
      if (!(await tx.update('user', next, record.version))) {
        throw new Error('the user record was changed by someone else just now; nothing was changed. Run the command again.');
      }
      await tx.revokeSessions({ userId: record.id }, at);
      await tx.insertAudit(
        consoleAudit(serverPlatform, {
          action: 'password_reset',
          entityType: 'user',
          entityId: record.id,
          entityLabel: record.username,
          summary:
            'Password reset from the server console; change required at next sign-in' +
            (next.active && !record.active ? '; account reactivated' : ''),
        }),
      );
      return next;
    });

    log(`password of "${updated.username}" reset; it must be changed at the next sign-in`);
    if (generated) log(`temporary password: ${password}`);
    if (!updated.active) log('note: this account is deactivated and cannot sign in. Add --activate to reactivate it.');
  });
});
