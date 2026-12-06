import { randomBytes, scryptSync } from 'node:crypto';
import readline from 'node:readline';

function promptHidden(question) {
  return new Promise(resolve => {
    if (!process.stdin.isTTY) {
      let data = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', chunk => { data += chunk; });
      process.stdin.on('end', () => resolve(data.trim()));
      return;
    }

    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let pw = '';
    const onData = ch => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          resolve(pw);
          return;
        }
        if (c === '\u0003') {
          stdin.setRawMode(false);
          process.exit(1);
        }
        if (c === '\u007f' || c === '\b') {
          if (pw.length > 0) pw = pw.slice(0, -1);
        } else {
          pw += c;
        }
      }
    };
    stdin.on('data', onData);
  });
}

const password = await promptHidden('Enter administrator password (hidden input, min 12 chars recommended): ');
if (!password || password.length < 8) {
  console.error('Error: Password must be at least 8 characters.');
  process.exit(1);
}
const confirm = await promptHidden('Confirm administrator password (hidden input): ');
if (password !== confirm) {
  console.error('Error: Passwords do not match.');
  process.exit(1);
}

const salt = randomBytes(16).toString('hex');
const digest = scryptSync(password, salt, 64).toString('hex');
console.log('\nCopy this value into Render -> Environment -> ADMIN_PASSWORD_HASH (or .env):');
console.log(`scrypt$${salt}$${digest}`);
