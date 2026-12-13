#!/usr/bin/env node
// Safe snapshot of the enquiries file, with pruning. No dependencies.
//   node backup.js                      -> copies DATA_DIR/enquiries.jsonl to DATA_DIR/backups/enquiries-<UTC timestamp>.jsonl (kept 30)
//   node backup.js /mnt/other-disk 90   -> writes there instead and keeps the newest 90
// Run it daily from cron / a scheduled job, then copy the backups folder OFF the server (object storage, another machine).
// A backup that lives only on the same disk does not protect you from losing that disk.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const src = path.join(dataDir, 'enquiries.jsonl');
const destDir = path.resolve(process.argv[2] || path.join(dataDir, 'backups'));
const keep = Math.max(1, Number(process.argv[3]) || 30);

if (!fs.existsSync(src)) { console.log('No enquiries file yet, nothing to back up.'); process.exit(0); }
fs.mkdirSync(destDir, { recursive: true, mode: 0o700 });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const out = path.join(destDir, `enquiries-${stamp}.jsonl`);
fs.copyFileSync(src, out, fs.constants.COPYFILE_EXCL); fs.chmodSync(out, 0o600);

// verify: same size, and every line is valid JSON (the file is append-only, so a torn last line is the only expected damage)
const a = fs.statSync(src).size, b = fs.statSync(out).size;
const lines = fs.readFileSync(out, 'utf8').split('\n').filter(Boolean); let bad = 0;
for (const l of lines) { try { JSON.parse(l); } catch { bad++; } }
console.log(`Backed up ${lines.length} enquiries to ${out}${a !== b ? ` (source grew while copying: ${a} -> ${b} bytes, fine for an append-only file)` : ''}${bad ? ` WARNING: ${bad} unreadable line(s)` : ''}`);

const old = fs.readdirSync(destDir).filter((f) => /^enquiries-.*\.jsonl$/.test(f)).sort().reverse().slice(keep);
for (const f of old) fs.unlinkSync(path.join(destDir, f));
if (old.length) console.log(`Removed ${old.length} older backup(s), keeping the newest ${keep}.`);
process.exit(bad ? 2 : 0);
