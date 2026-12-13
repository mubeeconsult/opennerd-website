'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

test('backup copies the enquiries file, verifies it and keeps only the newest N', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-'));
  try {
    const run = () => spawnSync(process.execPath, [path.join(__dirname, 'backup.js'), path.join(dir, 'out'), '2'], { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
    assert.equal(run().status, 0);                                                    // no file yet: not an error
    fs.writeFileSync(path.join(dir, 'enquiries.jsonl'), '{"a":1}\n{"a":2}\n');
    for (let i = 0; i < 3; i++) { const r = run(); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Backed up 2 enquiries/); }
    const files = fs.readdirSync(path.join(dir, 'out')); assert.equal(files.length, 2);
    assert.equal(fs.readFileSync(path.join(dir, 'out', files[0]), 'utf8'), '{"a":1}\n{"a":2}\n');
    fs.appendFileSync(path.join(dir, 'enquiries.jsonl'), '{broken\n'); assert.equal(run().status, 2);   // damage is reported
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
