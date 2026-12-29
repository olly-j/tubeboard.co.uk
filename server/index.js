import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TimetableEditionObservation, handleEditionObservation } from './timetable-edition-observation.js';
import { TimetableSourceArchiveTransfer, handleTimetableSourceArchiveTransfer } from './timetable-source-archive-transfer.js';
import { SerialWorker } from './worker-lifecycle.js';
import { WIDGET_PUSH_PATH, WidgetPushStore, WidgetPushAdmission, loadWidgetPushConfig,
  handleWidgetPushRegistration, runWidgetPushWorkerCycle } from './widget-push.js';
import { PrimaryArrivalsSource, loadPrimaryArrivalsConfig, handlePrimaryArrivalsSource } from './primary-arrivals-source.js';
import { startOperatorObservation, selectedPresence } from './operator-observation.js';
import { handlePublicationResource, PUBLICATION_ASSET_DIRECTORY } from './timetable-publication-resource.js';
import { handleWindowResource, loadBundledWindows, WINDOW_DIRECTORY, WINDOW_PREFIX } from './timetable-window-resource.js';
import { handleSourceBodyResource, loadSourceBodyArchiveIndex, SOURCE_ARCHIVE_DIRECTORY } from './timetable-source-body-resource.js';
import { TimetablePublicationAdmissionStore } from './timetable-publication-admission-store.js';
import {
  LiveActivityStore,
  TokenRateLimiter,
  getRolloverDelayMs,
  getLiveSourceRefreshDelayMs,
  loadConfig,
  runLiveActivityWorkerCycle,
  registerLiveActivityToken,
  validateEndPayload,
  validateTokenPayload
} from './live-activity.js';
import {
  LIVE_ACTIVITY_CONTRACT_VERSION,
  WIDGET_PUSH_CONTRACT_VERSION,
  SERVICE_VERSION,
  SOURCE_REVISION
} from './version.js';
import {
  TubeBoardStatusMonitor,
  loadStatusConfig,
  renderStatusPage,
  statusSnapshotForVersion
} from './status-monitor.js';
import {
  DISRUPTION_ALERT_CONTRACT_VERSION,
  DisruptionAlertStore,
  loadDisruptionAlertConfig,
  runDisruptionAlertWorkerCycle,
  validateDeletePayload,
  validateRegistrationPayload,
  verifyPremiumTransaction
} from './disruption-alerts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const config = loadConfig();
const publicationAssetDirectory = path.resolve(projectRoot,
  process.env.TUBEBOARD_TIMETABLE_PUBLICATION_ASSET_DIRECTORY || PUBLICATION_ASSET_DIRECTORY);
const sourceArchiveDirectory = path.resolve(projectRoot,
  process.env.TUBEBOARD_TIMETABLE_SOURCE_ARCHIVE_DIRECTORY || SOURCE_ARCHIVE_DIRECTORY);
const windowPackages = loadBundledWindows(WINDOW_DIRECTORY, publicationAssetDirectory).catch(() => {
  console.warn(JSON.stringify({ event: 'timetable-window-package-invalid' }));
  return null;
});
const timetableEdition = new TimetableEditionObservation();
const timetableSourceArchiveTransfer = new TimetableSourceArchiveTransfer({ observation: timetableEdition });
const primaryArrivalsSource = new PrimaryArrivalsSource(loadPrimaryArrivalsConfig());
const siteDir = path.resolve(projectRoot, process.env.SITE_DIR || '.');
const dataFile = path.resolve(projectRoot, config.dataFile);
const store = new LiveActivityStore(dataFile);
const rateLimiter = new TokenRateLimiter({
  limit: config.tokenRateLimit,
  windowMs: config.tokenRateWindowMs
});
const statusMonitor = new TubeBoardStatusMonitor({
  config: loadStatusConfig({ ...process.env, TFL_APP_KEY: config.tflAppKey })
});
const disruptionAlertConfig = loadDisruptionAlertConfig({
  ...process.env,
  TFL_APP_KEY: config.tflAppKey,
  APNS_TEAM_ID: config.apns.teamId,
  APNS_KEY_ID: config.apns.keyId,
  APNS_AUTH_KEY_PATH: config.apns.authKeyPath,
  APNS_AUTH_KEY: config.apns.authKey,
  APNS_BUNDLE_ID: config.apns.bundleId
});
const disruptionAlertStore = new DisruptionAlertStore(
  path.resolve(projectRoot, disruptionAlertConfig.dataFile),
  disruptionAlertConfig.encryptionKey
);
const widgetPushConfig = loadWidgetPushConfig(process.env, disruptionAlertConfig);
const widgetPushWorkerEnabled = widgetPushConfig.enabled && widgetPushConfig.encryptionKey?.length === 32;
const widgetPushStore = new WidgetPushStore(path.resolve(projectRoot, widgetPushConfig.dataFile), widgetPushConfig.encryptionKey);
const widgetPushAdmission = new WidgetPushAdmission();
const disruptionAlertRateLimiter = new TokenRateLimiter({
  limit: 6,
  windowMs: 60_000
});
const sourceBodyArchiveIndex = loadSourceBodyArchiveIndex({
  publicationDirectory: publicationAssetDirectory,
  archiveDirectory: sourceArchiveDirectory
}).catch(() => null);
const publicationAdmissionConfigured = Boolean(process.env.TUBEBOARD_TIMETABLE_PUBLICATION_ADMISSION_DIRECTORY);
// The persistent writer is deliberately opt-in. Fly's normal configuration
// does not set this path; enabling candidate writes is a separate reviewed
// operational change. Public readback only sees packages after admission.
const timetablePublicationAdmissionStore = process.env.TUBEBOARD_TIMETABLE_PUBLICATION_ADMISSION_DIRECTORY
  ? Promise.all([sourceBodyArchiveIndex]).then(async ([baseSourceIndex]) => {
    if (!baseSourceIndex) throw new Error('Base timetable source index unavailable');
    const store = new TimetablePublicationAdmissionStore({
      directory: process.env.TUBEBOARD_TIMETABLE_PUBLICATION_ADMISSION_DIRECTORY,
      baselineSHA256: process.env.TUBEBOARD_TIMETABLE_PUBLICATION_ADMISSION_BASELINE_SHA256,
      observation: timetableEdition,
      baseSourceIndex,
      publicationDirectory: publicationAssetDirectory,
      archiveDirectory: sourceArchiveDirectory
    });
    return store.initialize();
  }).catch(() => {
    console.warn(JSON.stringify({ event: 'timetable-publication-admission-init-failed' }));
    return null;
  })
  : Promise.resolve(null);
const port = Number.parseInt(process.env.PORT || '4173', 10);
let operatorObservation = null;
function observeStoreCompletion(work, kind) {
  const observation = operatorObservation;
  if (observation) void work.then(() => { try { observation.loaded(kind); } catch {} }, () => {}).catch(() => {});
  return work;
}
if (process.env.TUBEBOARD_OPERATOR_OBSERVATION_CONFIG) {
  void startOperatorObservation({ configPath: process.env.TUBEBOARD_OPERATOR_OBSERVATION_CONFIG,
    servedRoots: [projectRoot, siteDir], selection: (ownedInstallID, known) => selectedPresence({
      activities: store, alerts: disruptionAlertStore, ownedInstallID, known })
  }).then((observation) => { operatorObservation = observation; if (shuttingDown) observation?.close(); }).catch(() => {});
}

const server = http.createServer(async (request, response) => {
  // close() handles sockets idle at shutdown start. An accepted response can
  // finish later and become idle; retire it without cutting off active bodies.
  response.once('finish', () => { if (shuttingDown) server.closeIdleConnections(); });
  const observation = operatorObservation;
  if (observation) {
    observation.http('accepted');
    let observedFinished = false;
    const observeFinished = () => {
      if (observedFinished) return; observedFinished = true;
      observation.http(response.writableFinished ? 'finished' : 'aborted');
    };
    response.once('finish', observeFinished); response.once('close', observeFinished);
  }
  setSecurityHeaders(response);

  try {
    const requestHost = (request.headers.host || '').toLowerCase();
    const requestTarget = request.url || '/';

    // Fly's internal health checker does not use a public website hostname.
    // Keep this deliberately narrow so the probe can verify the process
    // without weakening host validation for pages or API routes.
    if ((request.method === 'GET' || request.method === 'HEAD') && requestTarget === '/healthz') {
      const admissionStore = publicationAdmissionConfigured ? await timetablePublicationAdmissionStore : null;
      sendJson(response, 200, {
        ok: true,
        serviceVersion: SERVICE_VERSION,
        contractVersion: LIVE_ACTIVITY_CONTRACT_VERSION,
        contentStateContracts: ['station-board-v2'],
        plannedPresentationVersion: 2,
        timetablePublicationAuthorityVersion: 1,
        disruptionAlertContractVersion: DISRUPTION_ALERT_CONTRACT_VERSION,
        disruptionAlertWorkerEnabled: disruptionAlertConfig.workerEnabled,
        widgetPushContractVersion: WIDGET_PUSH_CONTRACT_VERSION,
        widgetPushWorkerEnabled,
        widgetPushTimedHintsEnabled: widgetPushWorkerEnabled && widgetPushConfig.timedHintsEnabled,
        widgetPushTimedHintIntervalMs: widgetPushWorkerEnabled ? widgetPushConfig.timedHintIntervalMs : null,
        timetablePublicationAdmissionConfigured: publicationAdmissionConfigured,
        timetablePublicationAdmissionReady: Boolean(admissionStore),
        timetableWindowResourcesReady: Boolean(await windowPackages) && (admissionStore?.windowResourcesReady ?? !publicationAdmissionConfigured),
        sourceRevision: SOURCE_REVISION
      });
      return;
    }

    const url = new URL(requestTarget, `http://${requestHost || 'localhost'}`);

    if (requestHost === 'www.tubeboard.co.uk') {
      // Keep the recipient on a different origin until they tap the app link.
      // Do not expose API endpoints or accept a journey in the query string.
      if (request.method === 'GET' || request.method === 'HEAD') {
        // Only the grouped, fragment-only Messages route belongs to the www host.
        if (requestTarget === '/.well-known/apple-app-site-association') {
          sendJson(response, 200, {
            applinks: {
              details: [{
                appIDs: ['5B8YD7QXWZ.OllyJ.My-Train-Times'],
                components: [{ '/': '/train/share' }]
              }]
            }
          }, 'public, max-age=300', request.method === 'HEAD');
          return;
        }
        if (requestTarget === '/train/share') {
          await serveStaticFile('/train/v1', request, response);
          return;
        }
        if (trainShareAssets.has(requestTarget)) {
          await serveStaticFile(requestTarget, request, response);
          return;
        }
      }
      if (url.pathname === '/train/share') {
        sendText(response, 400, 'Invalid shared train request');
        return;
      }
      sendRedirect(response, `https://tubeboard.co.uk${url.pathname}${url.search}`, 308);
      return;
    }

    if (!isAllowedHost(requestHost)) {
      sendJson(response, 400, { ok: false, error: 'Unexpected Host header' });
      return;
    }

    if (handleEditionObservation(request, response, url, timetableEdition, sendJson)) return;

    if (await handleTimetableSourceArchiveTransfer(request, response, url, timetableSourceArchiveTransfer)) return;

    const admissionReadPath = url.pathname.startsWith('/api/timetable-publication-candidates/v1/')
      || url.pathname.startsWith('/api/timetable-publications/v1/')
      || url.pathname.startsWith('/api/timetable-source-bodies/v1/') || url.pathname.startsWith(WINDOW_PREFIX);
    const publicationAdmissionStore = admissionReadPath ? await timetablePublicationAdmissionStore : null;
    if (publicationAdmissionStore && await publicationAdmissionStore.handle(request, response, url)) return;

    if (url.pathname === WIDGET_PUSH_PATH) {
      await handleWidgetPushRegistration(request, response, { config: widgetPushConfig,
        store: widgetPushStore, admission: widgetPushAdmission, ip: getClientIp(request) });
      return;
    }

    // Fixed public provider source only; no token/store/APNs or client URL input.
    if (await handlePrimaryArrivalsSource(request, response, url, primaryArrivalsSource)) return;

    // Public reviewed metadata only. Host/security validation above remains
    // identical; no token, JWS, install ID, location or TfL query is involved.
    if (await handlePublicationResource(request, response, url, {
      directory: publicationAssetDirectory,
      ...(publicationAdmissionStore ? { readBytes: sha => publicationAdmissionStore.readPublicPublicationBytes(sha) } : {})
    })) return;

    if (await handleWindowResource(request, response, url, windowPackages, key => publicationAdmissionStore?.windowPackage(key))) return;

    // Exact archived Unified JSON bodies are available only when their scope
    // is bound by the installed proof and its matching local manifest.
    if (await handleSourceBodyResource(request, response, url, {
      index: publicationAdmissionStore ? publicationAdmissionStore.sourceBodyIndex : await sourceBodyArchiveIndex
    })) return;

    if (request.method === 'POST' && url.pathname === '/api/live-activities/tokens') {
      await handleTokenRegistration(request, response);
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/live-activities/end') {
      await handleActivityEnd(request, response);
      return;
    }

    if (request.method === 'POST' && url.pathname === '/api/disruption-alerts/registrations') {
      await handleDisruptionAlertRegistration(request, response);
      return;
    }

    if (request.method === 'DELETE' && url.pathname === '/api/disruption-alerts/registrations') {
      await handleDisruptionAlertDeletion(request, response);
      return;
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/api/status/v1') {
      sendJson(
        response,
        200,
        statusSnapshotForVersion(statusMonitor.getSnapshot(), 1),
        'public, max-age=60, stale-while-revalidate=120',
        request.method === 'HEAD'
      );
      return;
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/api/status/v2') {
      sendJson(
        response,
        200,
        statusSnapshotForVersion(statusMonitor.getSnapshot(), 2),
        'public, max-age=60, stale-while-revalidate=120',
        request.method === 'HEAD'
      );
      return;
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/status') {
      const html = renderStatusPage(statusMonitor.getSnapshot(), url.searchParams.get('line'));
      sendHtml(response, 200, html, request.method === 'HEAD');
      return;
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/privacy.html') {
      sendRedirect(response, '/privacy', 308);
      return;
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/privacy/') {
      sendRedirect(response, '/privacy', 308);
      return;
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/support.html') {
      sendRedirect(response, '/support', 308);
      return;
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/support/') {
      sendRedirect(response, '/support', 308);
      return;
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/status/') {
      sendRedirect(response, `/status${url.search}`, 308);
      return;
    }

    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/train/v1/') {
      sendRedirect(response, '/train/v1', 308);
      return;
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('allow', 'GET, HEAD');
      sendJson(response, 405, { ok: false, error: 'Method not allowed' });
      return;
    }

    await serveStaticFile(url.pathname, request, response);
  } catch (error) {
    const status = error instanceof URIError
      ? 400
      : Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) {
      console.error(`Request failed: ${error.message}`);
    }
    sendJson(response, status, {
      ok: false,
      error: status >= 500 ? 'Internal service error' : error.message
    });
  }
});

server.listen(port, () => {
  console.log(`TubeBoard service listening on http://localhost:${server.address().port}`);
  console.log(`Serving static site from ${siteDir}`);
  statusMonitor.start();
});

const notificationWorkers = [];
let liveActivityWorker = null;
if (process.env.TUBEBOARD_TIMETABLE_EDITION_MONITOR_ENABLED === 'true') {
  const worker = new SerialWorker({ initialDelayMs: 0, intervalMs: 300_000,
    run: signal => timetableEdition.refresh(signal),
    onError: () => console.error('Timetable edition observation unavailable') });
  notificationWorkers.push(worker);
  worker.start();
}
if (config.workerEnabled) {
  const worker = new SerialWorker({
    initialDelayMs: 2_000,
    intervalMs: config.workerIntervalMs,
    onError: (error) => console.error(`Live Activity worker cycle failed: ${error.message}`),
    onObserve: process.env.TUBEBOARD_OPERATOR_OBSERVATION_CONFIG ? (event, state) => operatorObservation?.worker('activities', event, state) : null,
    run: (signal, { cacheOnly, sourceOnly }) => observeStoreCompletion(runLiveActivityWorkerCycle({
      store,
      config,
      signal,
      cacheOnly,
      sourceOnly,
      nextFullRefreshAt: worker.nextIntervalAt,
      scheduleSourceRefresh: (record, cache, now, workerIntervalMs) => {
        worker.scheduleRerun(`${record.environment}:${record.activityID}:live-sources`, getLiveSourceRefreshDelayMs(cache, now, workerIntervalMs), { sourceOnly: true });
      },
      scheduleRolloverPush: (record, contentState, now, workerIntervalMs) => {
        const delayMs = getRolloverDelayMs(contentState, now, workerIntervalMs);
        worker.scheduleRerun(`${record.environment}:${record.activityID}`, delayMs, { cacheOnly: record.contentStateContract === 'station-board-v2' });
        if (delayMs !== null) {
          console.log(`Live Activity rollover refresh scheduled in ${Math.round(delayMs / 1000)}s`);
        }
      }
    }), 'activities')
  });
  liveActivityWorker = worker;
  notificationWorkers.push(worker);
  worker.start();
}

if (disruptionAlertConfig.workerEnabled) {
  const worker = new SerialWorker({
    initialDelayMs: 4_000,
    intervalMs: disruptionAlertConfig.workerIntervalMs,
    onError: (error) => console.error(`Disruption alert worker cycle failed: ${error.message}`),
    onObserve: process.env.TUBEBOARD_OPERATOR_OBSERVATION_CONFIG ? (event, state) => operatorObservation?.worker('alerts', event, state) : null,
    run: (signal) => observeStoreCompletion(runDisruptionAlertWorkerCycle({
      store: disruptionAlertStore,
      config: disruptionAlertConfig,
      signal
    }), 'alerts')
  });
  notificationWorkers.push(worker);
  worker.start();
}

if (widgetPushWorkerEnabled) {
  const worker = new SerialWorker({ initialDelayMs: 6000, intervalMs: widgetPushConfig.intervalMs,
    run: signal => runWidgetPushWorkerCycle({ store: widgetPushStore, config: widgetPushConfig, signal }),
    onError: () => console.error('Widget worker cycle unavailable') });
  notificationWorkers.push(worker); worker.start();
}

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  operatorObservation?.http('shutdown');
  // Give in-progress persistence and HTTP handlers five seconds to settle.
  // Notification network work is aborted immediately by each owner's stop().
  const deadline = setTimeout(() => {
    operatorObservation?.http('deadline');
    server.closeAllConnections();
    process.exit(1);
  }, 5_000);
  deadline.unref();
  statusMonitor.stop();
  await Promise.all([
    new Promise((resolve) => server.close(() => { operatorObservation?.http('drained'); resolve(); })),
    ...notificationWorkers.map((worker) => worker.stop())
  ]);
  clearTimeout(deadline);
  operatorObservation?.close(); // Never join observation cleanup into business drain.
  process.exit(0);
}
process.once('SIGTERM', () => { void shutdown(); });
process.once('SIGINT', () => { void shutdown(); });

async function handleTokenRegistration(request, response) {
  const ipAddress = getClientIp(request);
  const body = await readJsonBody(request);
  const validation = validateTokenPayload(body);

  if (!validation.ok) {
    sendJson(response, 400, { ok: false, errors: validation.errors });
    return;
  }

  const rateKey = `${validation.value.installID}:${ipAddress}`;
  if (!rateLimiter.check(rateKey)) {
    sendJson(response, 429, { ok: false, error: 'Too many token updates' });
    return;
  }

  const accepted = await registerLiveActivityToken(store, validation.value, {
    wakeWorker: () => { void liveActivityWorker?.trigger(); },
    nextRegularAt: () => liveActivityWorker?.nextIntervalAt
  });
  operatorObservation?.loaded('activities');
  sendJson(response, 200, { ok: accepted.registrationAccepted !== false, ...(accepted.contentStateContract === 'station-board-v2' ? { contentStateContract: 'station-board-v2', ...(accepted.plannedPresentationVersion === 2 ? { plannedPresentationVersion: 2 } : {}), ...(accepted.timetablePublicationAuthorityVersion === 1 ? { timetablePublicationAuthorityVersion: 1 } : {}) } : {}) });
}

async function handleActivityEnd(request, response) {
  const body = await readJsonBody(request);
  const validation = validateEndPayload(body);

  if (!validation.ok) {
    sendJson(response, 400, { ok: false, errors: validation.errors });
    return;
  }

  await store.endActivity(validation.value);
  operatorObservation?.loaded('activities');
  sendJson(response, 200, { ok: true });
}

async function handleDisruptionAlertRegistration(request, response) {
  const body = await readJsonBody(request);
  const validation = validateRegistrationPayload(body);
  if (!validation.ok) {
    sendJson(response, 400, { ok: false, errors: validation.errors });
    return;
  }

  const rateKey = `${validation.value.installID}:${getClientIp(request)}`;
  if (!disruptionAlertRateLimiter.check(rateKey)) {
    sendJson(response, 429, { ok: false, error: 'Too many alert preference updates' });
    return;
  }

  if (!disruptionAlertConfig.encryptionKey) {
    sendJson(response, 503, { ok: false, error: 'Disruption alert registration is not configured' });
    return;
  }

  let entitlement;
  try {
    entitlement = await verifyPremiumTransaction(
      validation.value.transactionJWS,
      validation.value.storeEnvironment,
      disruptionAlertConfig
    );
  } catch {
    sendJson(response, 403, { ok: false, error: 'Premium access could not be verified' });
    return;
  }
  const result = await disruptionAlertStore.upsert(validation.value, entitlement);
  operatorObservation?.loaded('alerts');
  sendJson(response, 200, { ok: true, active: true, expiresAt: result.expiresAt });
}

async function handleDisruptionAlertDeletion(request, response) {
  const body = await readJsonBody(request);
  const validation = validateDeletePayload(body);
  if (!validation.ok) {
    sendJson(response, 400, { ok: false, errors: validation.errors });
    return;
  }

  const rateKey = `${validation.value.installID}:${getClientIp(request)}`;
  if (!disruptionAlertRateLimiter.check(rateKey)) {
    sendJson(response, 429, { ok: false, error: 'Too many alert preference updates' });
    return;
  }

  await disruptionAlertStore.deleteByInstallID(validation.value.installID);
  operatorObservation?.loaded('alerts');
  sendJson(response, 200, { ok: true, active: false });
}

async function readJsonBody(request) {
  const contentType = request.headers['content-type'] || '';
  if (!contentType.includes('application/json')) {
    const error = new Error('Content-Type must be application/json');
    error.status = 400;
    throw error;
  }

  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > 32 * 1024) {
      const error = new Error('Request body is too large');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    const error = new Error('Request body must be valid JSON');
    error.status = 400;
    throw error;
  }
}

const trainShareAssets = new Set([
  '/styles-20261228-v3.css',
  '/pages-20261228-v3.css',
  '/train-20261228-v4.js',
  '/qrcodegen-20261228.js',
  '/train-20261215-v3.js',
  '/train-20260830-v2.css',
  '/assets/fonts/london-underground-regular.ttf',
  '/assets/tubeboard-icon-v3-32.png',
  '/assets/tubeboard-icon-v3-180.png'
]);

async function serveStaticFile(urlPathname, request, response) {
  const cleanPath = decodeURIComponent(urlPathname.split('?')[0]);
  const relativePath = getStaticRelativePath(cleanPath);
  if (!relativePath) {
    await serveNotFound(request, response);
    return;
  }
  const filePath = path.resolve(siteDir, relativePath);
  const relativeToSite = path.relative(siteDir, filePath);

  if (relativeToSite.startsWith('..') || path.isAbsolute(relativeToSite)) {
    sendText(response, 403, 'Forbidden');
    return;
  }

  try {
    const stats = await fs.stat(filePath);
    const finalPath = stats.isDirectory() ? path.join(filePath, 'index.html') : filePath;
    const finalStats = await fs.stat(finalPath);
    const lastModified = finalStats.mtime.toUTCString();
    const etag = `W/"${finalStats.size}-${Math.trunc(finalStats.mtimeMs)}"`;
    const isNotModified = request.headers['if-none-match'] === etag
      || request.headers['if-modified-since'] === lastModified;

    if (isNotModified) {
      response.writeHead(304, {
        etag,
        'last-modified': lastModified,
        'cache-control': getCacheControl(finalPath)
      });
      response.end();
      return;
    }

    const file = request.method === 'HEAD' ? null : await fs.readFile(finalPath);
    response.writeHead(200, {
      'content-type': getContentType(finalPath),
      'content-length': finalStats.size,
      'cache-control': getCacheControl(finalPath),
      etag,
      'last-modified': lastModified
    });
    response.end(file);
  } catch {
    await serveNotFound(request, response);
  }
}

async function serveNotFound(request, response) {
  const notFoundPath = path.join(siteDir, '404.html');
  try {
    const file = request.method === 'HEAD' ? null : await fs.readFile(notFoundPath);
    const stats = await fs.stat(notFoundPath);
    response.writeHead(404, {
      'content-type': 'text/html; charset=utf-8',
      'content-length': stats.size,
      'cache-control': 'no-store'
    });
    response.end(file);
  } catch {
    sendText(response, 404, 'Not found');
  }
}

function getStaticRelativePath(cleanPath) {
  if (cleanPath === '/') {
    return 'index.html';
  }

  if (cleanPath === '/privacy') {
    return 'privacy.html';
  }

  if (cleanPath === '/support') {
    return 'support.html';
  }

  if (cleanPath === '/train/v1') {
    return 'train-v1.html';
  }

  if (cleanPath === '/.well-known/apple-app-site-association') {
    return '.well-known/apple-app-site-association';
  }

  const publicFiles = new Set([
    '/index.html',
    '/404.html',
    '/robots.txt',
    '/sitemap.xml',
    '/styles-20260820.css',
    '/styles-20261228-v3.css',
    '/pages-20261228-v3.css',
    '/accordion-links-20261228.js',
    '/train-20261228-v4.js',
    '/qrcodegen-20261228.js',
    '/site-20260724.js',
    '/train-20260830-v2.css',
    '/train-20260830-v2.js',
    '/train-20261215-v3.js',
    '/contracts/live-activity-registration-v1.schema.json',
    '/contracts/live-activity-registration-v2.schema.json',
    '/contracts/disruption-alert-registration-v1.schema.json',
    '/contracts/disruption-alert-registration-v2.schema.json',
    '/contracts/widget-push-registration-v1.schema.json',
    '/contracts/tubeboard-status-v1.schema.json',
    '/contracts/tubeboard-status-v2.schema.json'
  ]);
  if (publicFiles.has(cleanPath)) {
    return cleanPath.slice(1);
  }

  if (/^\/assets\/[A-Za-z0-9._/-]+$/.test(cleanPath) && !cleanPath.includes('..')) {
    return cleanPath.slice(1);
  }

  return null;
}

function sendJson(response, statusCode, payload, cacheControl = 'no-store', isHead = false) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': cacheControl
  });
  response.end(isHead ? null : body);
}

function sendHtml(response, statusCode, html, isHead = false) {
  response.writeHead(statusCode, {
    'content-type': 'text/html; charset=utf-8',
    'content-length': Buffer.byteLength(html),
    'cache-control': 'public, max-age=60, stale-while-revalidate=120'
  });
  response.end(isHead ? null : html);
}

function sendText(response, statusCode, text) {
  response.writeHead(statusCode, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store'
  });
  response.end(text);
}

function sendRedirect(response, location, statusCode = 308) {
  response.writeHead(statusCode, {
    location,
    'cache-control': 'public, max-age=300'
  });
  response.end();
}

function setSecurityHeaders(response) {
  response.setHeader('content-security-policy', [
    "default-src 'self'",
    "base-uri 'self'",
    "connect-src 'self'",
    "font-src 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "img-src 'self' data:",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self'"
  ].join('; '));
  response.setHeader('cross-origin-opener-policy', 'same-origin');
  response.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  response.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
  response.setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('x-frame-options', 'DENY');
}

function isAllowedHost(host) {
  if (!host) {
    return false;
  }

  const hostname = host.replace(/:\d+$/, '');
  return hostname === 'tubeboard.co.uk'
    || hostname === 'localhost'
    || hostname === '127.0.0.1'
    || hostname === '::1'
    || hostname.endsWith('.fly.dev')
    || hostname.endsWith('.internal');
}

function getClientIp(request) {
  const forwardedFor = request.headers['x-forwarded-for'];
  if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
    return forwardedFor.split(',')[0].trim();
  }

  return request.socket.remoteAddress || 'unknown';
}

function getContentType(filePath) {
  if (path.basename(filePath) === 'apple-app-site-association') {
    return 'application/json; charset=utf-8';
  }

  const extension = path.extname(filePath).toLowerCase();
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.svg': 'image/svg+xml; charset=utf-8',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.ttf': 'font/ttf',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2'
  };

  return types[extension] || 'application/octet-stream';
}

function getCacheControl(filePath) {
  if (/\.html$/i.test(filePath)) {
    return 'public, max-age=0, must-revalidate';
  }

  if (/(robots\.txt|sitemap\.xml|apple-app-site-association)$/i.test(filePath)) {
    return 'public, max-age=300';
  }

  if (/(?:[-.]v?\d{3,}|[.-][a-f0-9]{8,})/i.test(path.basename(filePath))
      && /\.(css|js|png|jpg|jpeg|webp|avif|svg|ttf|woff2?)$/i.test(filePath)) {
    return 'public, max-age=31536000, immutable';
  }

  return 'public, max-age=3600, must-revalidate';
}
