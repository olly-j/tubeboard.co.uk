import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const www = 'www.tubeboard.co.uk';
const bare = 'tubeboard.co.uk';
const aasa = '/.well-known/apple-app-site-association';

test('each train-link host serves its own association without redirecting or widening access',
  { timeout: 15000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'tb-train-association-'));
    const child = spawn(process.execPath, ['server/index.js'], {
      cwd: new URL('..', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, PORT: '0',
        LIVE_ACTIVITY_WORKER_ENABLED: 'false', DISRUPTION_ALERT_WORKER_ENABLED: 'false',
        WIDGET_PUSH_WORKER_ENABLED: 'false', TUBEBOARD_STATUS_MONITOR_ENABLED: 'false',
        LIVE_ACTIVITY_DATA_FILE: join(dir, 'live.json'), WIDGET_PUSH_DATA_FILE: join(dir, 'widgets.json'),
        DISRUPTION_ALERT_DATA_FILE: join(dir, 'alerts.json') }
    });
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill('SIGTERM');
        await exited;
      }
      await rm(dir, { recursive: true, force: true });
    });
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Service startup timed out')), 7000);
      child.once('exit', () => { clearTimeout(timer); reject(Error('Service exited')); });
      child.once('error', reject);
      let output = '';
      child.stdout.on('data', chunk => {
        output += chunk;
        const match = output.match(/listening on http:\/\/localhost:(\d+)/);
        if (match) { clearTimeout(timer); resolve(Number(match[1])); }
      });
    });
    function hit(host, path, method = 'GET') {
      return new Promise((resolve, reject) => {
        const req = request({ hostname: '127.0.0.1', port, path, method, headers: { Host: host } }, res => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', data => { body += data; });
          res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, body }));
          res.on('error', reject);
        });
        req.on('error', reject);
        req.setTimeout(3000, () => req.destroy(Error('HTTP timeout')));
        req.end();
      });
    }
    for (const [host, path] of [[www, '/train/share'], [bare, '/train/v1']]) {
      const get = await hit(host, aasa);
      assert.equal(get.code, 200, host);
      assert.match(get.headers['content-type'], /^application\/json/);
      assert.equal(get.headers.location, undefined);
      const details = JSON.parse(get.body).applinks.details;
      assert.equal(details.length, 1);
      assert.deepEqual(details[0].appIDs, ['5B8YD7QXWZ.OllyJ.My-Train-Times']);
      assert.deepEqual(details[0].components.map(rule => rule['/']), [path]);
      const head = await hit(host, aasa, 'HEAD');
      assert.equal(head.code, 200);
      assert.equal(head.body, '');
      assert.equal(head.headers['content-type'], get.headers['content-type']);
      const page = await hit(host, path);
      assert.equal(page.code, 200);
      assert.match(page.headers['content-type'], /^text\/html/);
    }
    for (const [host, path, method, code] of [
      [www, aasa + '?test=1', 'GET', 308], [www, aasa, 'POST', 308], [www, aasa + '/', 'GET', 308],
      [www, '/train/share?test=1', 'GET', 400], [www, '/api/status/v1', 'GET', 308],
      [bare, '/healthz', 'GET', 200], ['unexpected.test', aasa, 'GET', 400]
    ]) {
      assert.equal((await hit(host, path, method)).code, code, path);
    }
  });
