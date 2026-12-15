const readableSchemaVersions = new Set([1, 2]);
const maximumFragmentLength = 2048;
const maximumDecodedBytes = 1024;
// Keep parity with the app's publicFollowTrainLineIDs. Local rail tracking
// does not imply that a public link can be verified by another installation.
const publicLines = new Set([
  'bakerloo', 'central', 'circle', 'district', 'hammersmith-city', 'jubilee',
  'metropolitan', 'northern', 'piccadilly', 'victoria', 'waterloo-city'
]);
const maximumClockSkewSeconds = 300;
const maximumLifetimeSeconds = 45 * 60;
const allowedPayloadKeys = new Set([
  'version',
  'lineID',
  'vehicleID',
  'sourceStationID',
  'sourcePredictionID',
  'expectedArrival',
  'destinationStationID',
  'direction',
  'journeyAnchorStationID',
  'issuedAtSeconds',
  'expiresAtSeconds'
]);
const lineNames = new Map([
  ['bakerloo', 'Bakerloo'],
  ['central', 'Central'],
  ['circle', 'Circle'],
  ['district', 'District'],
  ['elizabeth', 'Elizabeth'],
  ['hammersmith-city', 'Hammersmith & City'],
  ['jubilee', 'Jubilee'],
  ['liberty', 'Liberty'],
  ['lioness', 'Lioness'],
  ['metropolitan', 'Metropolitan'],
  ['mildmay', 'Mildmay'],
  ['northern', 'Northern'],
  ['piccadilly', 'Piccadilly'],
  ['suffragette', 'Suffragette'],
  ['victoria', 'Victoria'],
  ['waterloo-city', 'Waterloo & City'],
  ['weaver', 'Weaver'],
  ['windrush', 'Windrush']
]);

export function decodeTrainSelection(fragment, nowSeconds = Date.now() / 1000) {
  if (typeof fragment !== 'string'
      || fragment.length === 0
      || fragment.length > maximumFragmentLength) {
    return { state: 'invalid' };
  }
  // Match TubeBoard's Messages-safe grouping. Existing v1 and v2 links are ungrouped.
  const groups = fragment.split('.');
  const last = groups.at(-1);
  if (groups.length > 1 && (!last || last.length > 128
      || groups.slice(0, -1).some(group => group.length !== 128))) {
    return { state: 'invalid' };
  }
  fragment = groups.join('');
  if (!/^[A-Za-z0-9_-]+$/.test(fragment)) return { state: 'invalid' };

  let bytes;
  try {
    const padding = '='.repeat((4 - fragment.length % 4) % 4);
    const binary = atob(fragment.replaceAll('-', '+').replaceAll('_', '/') + padding);
    if (groups.length > 1 && btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') !== fragment) {
      return { state: 'invalid' };
    }
    if (binary.length > maximumDecodedBytes) return { state: 'invalid' };
    bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return { state: 'invalid' };
  }

  let selection;
  try {
    selection = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return { state: 'invalid' };
  }

  if (!isValidSelection(selection) || !publicLines.has(selection.lineID)
      || selection.issuedAtSeconds > nowSeconds + maximumClockSkewSeconds) {
    return { state: 'invalid' };
  }
  if (nowSeconds >= selection.expiresAtSeconds) {
    return { state: 'expired', expiresAtSeconds: selection.expiresAtSeconds };
  }

  return {
    state: 'valid',
    lineID: selection.lineID,
    lineName: lineNames.get(selection.lineID),
    expiresAtSeconds: selection.expiresAtSeconds
  };
}

function isValidSelection(selection) {
  if (!selection || typeof selection !== 'object' || Array.isArray(selection)) return false;
  if (!Object.keys(selection).every((key) => allowedPayloadKeys.has(key))) return false;
  if (!Number.isSafeInteger(selection.version)
      || !readableSchemaVersions.has(selection.version)
      || !lineNames.has(selection.lineID)) return false;
  if (!validIdentifier(selection.lineID, 64)
      || !validIdentifier(selection.vehicleID, 96)
      || !usableTrainIdentifier(selection.vehicleID)
      || !validIdentifier(selection.sourceStationID, 96)
      || !validIdentifier(selection.sourcePredictionID, 128)
      || !validTimestamp(selection.expectedArrival)) return false;
  if (selection.destinationStationID != null
      && !validIdentifier(selection.destinationStationID, 96)) return false;
  if (selection.direction != null && !validText(selection.direction, 32)) return false;
  const hasJourneyAnchor = Object.hasOwn(selection, 'journeyAnchorStationID');
  if (selection.version === 1 && hasJourneyAnchor) return false;
  if (selection.version === 2
      && (!hasJourneyAnchor || !validIdentifier(selection.journeyAnchorStationID, 96))) return false;
  if (!Number.isSafeInteger(selection.issuedAtSeconds)
      || !Number.isSafeInteger(selection.expiresAtSeconds)
      || selection.expiresAtSeconds <= selection.issuedAtSeconds
      || selection.expiresAtSeconds - selection.issuedAtSeconds > maximumLifetimeSeconds) return false;
  return true;
}

function usableTrainIdentifier(value) {
  const normalized = value.trim().toLowerCase();
  const placeholders = new Set([
    '-',
    '--',
    'changed',
    'n/a',
    'na',
    'not available',
    'null',
    'train changed',
    'unknown'
  ]);
  return !placeholders.has(normalized) && !/^0+$/.test(normalized);
}

function validIdentifier(value, maximumLength) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && /^[A-Za-z0-9._-]+$/.test(value);
}

function validText(value, maximumLength) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && !/[\r\n]/.test(value);
}

function validTimestamp(value) {
  return typeof value === 'string'
    && value.length <= 40
    && !Number.isNaN(Date.parse(value));
}

export function appStoreFallbackPresentation(navigatorLike = {}) {
  const userAgent = typeof navigatorLike.userAgent === 'string'
    ? navigatorLike.userAgent
    : '';
  const platform = typeof navigatorLike.platform === 'string'
    ? navigatorLike.platform
    : '';
  const maximumTouchPoints = Number.isFinite(navigatorLike.maxTouchPoints)
    ? navigatorLike.maxTouchPoints
    : 0;
  const isConventionalIOSDevice = /iPhone|iPad/i.test(userAgent);
  const isDesktopModeIPad = maximumTouchPoints > 1
    && (/Macintosh/i.test(userAgent) || /MacIntel/i.test(platform));
  const shouldShowAppStoreCTA = isConventionalIOSDevice || isDesktopModeIPad;

  return {
    shouldShowAppStoreCTA,
    deviceDetail: shouldShowAppStoreCTA
      ? 'Don\'t have TubeBoard yet? Download it on your iPhone or iPad, then open this shared link again.'
      : 'This shared live view currently opens in TubeBoard on iPhone or iPad. Browser tracking is not available yet.'
  };
}

export function renderTrainFallback(documentLike, locationLike, navigatorLike, nowSeconds) {
  const status = documentLike.getElementById('train-status');
  const detail = documentLike.getElementById('train-detail');
  const deviceDetail = documentLike.getElementById('train-device-detail');
  const appStoreLink = documentLike.getElementById('train-app-store-link');
  const fragment = locationLike.hash.slice(1);
  const matchesRoute = fragment.includes('.') === (locationLike.pathname === '/train/share');
  const result = matchesRoute ? decodeTrainSelection(fragment, nowSeconds) : { state: 'invalid' };
  const fallbackPresentation = appStoreFallbackPresentation(navigatorLike);

  appStoreLink.hidden = !fallbackPresentation.shouldShowAppStoreCTA;
  deviceDetail.textContent = fallbackPresentation.deviceDetail;

  if (result.state === 'valid') {
    status.textContent = `Someone shared a ${result.lineName} line train with you.`;
    detail.textContent = 'TubeBoard checks fresh TfL data to show where this train is and when it is expected at the shared station.';
  } else if (result.state === 'expired') {
    status.textContent = 'This shared train link has expired.';
    detail.textContent = 'Ask the sender to share the train again from a current TubeBoard departure board.';
  } else {
    status.textContent = 'This shared train link cannot be opened.';
    detail.textContent = 'Ask the sender to share the train again from a current TubeBoard departure board.';
  }
}

// Only a validated, unexpired fragment can become an app link. The train
// details never leave the fragment. Never accept a caller-supplied destination.
export function originalTrainLink(href, nowSeconds = Date.now() / 1000) {
  const prefix = 'https://www.tubeboard.co.uk/train/share#';
  if (typeof href !== 'string' || !href.startsWith(prefix)) return null;
  const fragment = href.slice(prefix.length);
  if (!fragment.includes('.')) return null;
  const result = decodeTrainSelection(fragment, nowSeconds);
  if (result.state !== 'valid') return null;
  return {
    url: 'https://tubeboard.co.uk/train/v1#' + fragment.replaceAll('.', ''),
    expiresAtSeconds: result.expiresAtSeconds
  };
}

if (typeof document !== 'undefined') {
  // Native #main navigation would overwrite the private journey fragment.
  document.querySelector('.skip-link').addEventListener('click', event => {
    event.preventDefault();
    const main = document.getElementById('main');
    main.focus();
    main.scrollIntoView();
  });
  const open = document.getElementById('train-open');
  let expiryTimer;
  function refresh() {
    clearTimeout(expiryTimer);
    const now = Date.now() / 1000;
    renderTrainFallback(document, window.location, window.navigator, now);
    const target = originalTrainLink(window.location.href, now);
    open.hidden = !target;
    if (!target) {
      open.removeAttribute('href');
      return;
    }
    open.href = target.url;
    const remaining = Math.ceil(1000 * (target.expiresAtSeconds - now));
    expiryTimer = setTimeout(refresh, Math.min(remaining, maximumLifetimeSeconds * 1000));
  }
  open.addEventListener('click', event => {
    if (originalTrainLink(window.location.href)?.url !== open.href) {
      event.preventDefault();
      refresh();
    }
  });
  window.addEventListener('pageshow', refresh);
  window.addEventListener('hashchange', refresh);
  document.addEventListener('visibilitychange', refresh);
  refresh();
}
