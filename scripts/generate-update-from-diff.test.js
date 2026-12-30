const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('a generated commit and a fresh PR merge do not duplicate a CSV update', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'job-feed-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const read = file => fs.readFileSync(path.join(cwd, file), 'utf8');
  const script = 'scripts/generate-update-from-diff.js';
  const generate = () => execFileSync(process.execPath, [script], {
    cwd, env: { ...process.env, GITHUB_BASE_REF: 'main' }
  });

  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.org');
  fs.mkdirSync(path.join(cwd, 'scripts'));
  fs.mkdirSync(path.join(cwd, 'public'));
  fs.copyFileSync(path.join(__dirname, 'generate-update-from-diff.js'), path.join(cwd, script));
  fs.writeFileSync(path.join(cwd, 'repos.csv'), 'Repository,Company Name\n');
  git('add', '.');
  git('commit', '-qm', 'Base');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('switch', '-qc', 'listing');
  fs.appendFileSync(path.join(cwd, 'repos.csv'), 'org/project,Example\n');
  git('commit', '-qam', 'Add project');
  const source = git('rev-parse', 'HEAD');

  for (let run = 1; run <= 2; run++) {
    git('switch', '-q', '--detach', 'origin/main');
    git('merge', '--no-ff', 'listing', '-m', 'Test merge ' + run);
    generate();
    if (run === 1) {
      git('switch', '-q', 'listing');
      git('add', 'data', 'public');
      git('commit', '-qm', 'Update feed');
    }
  }

  assert.equal(git('status', '--porcelain'), '');
  const updates = JSON.parse(read('data/updates.json'));
  assert.equal(updates.length, 1);
  assert.equal(updates[0].id, source);
  assert.equal(updates[0].title, 'Add project');
  assert.equal(read('public/rss.xml').split('<item>').length - 1, 1);

  // A later, independent CSV edit should still publish a new entry.
  git('switch', '-qc', 'another-listing');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  fs.appendFileSync(path.join(cwd, 'repos.csv'), 'org/another,Another\n');
  git('commit', '-qam', 'Add another project');
  generate();
  assert.deepEqual(JSON.parse(read('data/updates.json')).map(entry => entry.id),
    [git('rev-parse', 'HEAD'), source]);
});
