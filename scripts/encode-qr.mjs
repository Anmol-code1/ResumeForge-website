import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const candidates = [
  resolve(__dirname, '../money/123.jpeg'),
  resolve(__dirname, '../../money/123.jpeg'),
  resolve(__dirname, '../../123.jpeg')
];
const found = candidates.find(p => existsSync(p));
if (!found) {
  console.error('Could not find 123.jpeg in money/ directory.');
  process.exit(1);
}
const b64 = readFileSync(found).toString('base64');
console.log(`PAYMENT_QR_BASE64=${b64}`);
