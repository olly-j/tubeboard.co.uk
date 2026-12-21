import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';
import {
  DISRUPTION_ALERT_CONTRACT_VERSION,
  validateRegistrationPayload
} from '../server/disruption-alerts.js';
import { validateTokenPayload } from '../server/live-activity.js';
import { validateWidgetPushPayload, WIDGET_KINDS } from '../server/widget-push.js';
import { LIVE_ACTIVITY_CONTRACT_VERSION } from '../server/version.js';
import {
  appStoreFallbackPresentation,
  decodeTrainSelection,
  originalTrainLink,
  renderTrainFallback
} from '../train-20261215-v3.js';

const schemaPath = new URL('../contracts/live-activity-registration-v1.schema.json', import.meta.url);
const fixturePath = new URL('../contracts/fixtures/live-activity-registration-v1.json', import.meta.url);
const disruptionAlertSchemaPath = new URL('../contracts/disruption-alert-registration-v1.schema.json', import.meta.url);
const disruptionAlertFixturePath = new URL('../contracts/fixtures/disruption-alert-registration-v1.json', import.meta.url);
const disruptionAlertV2SchemaPath = new URL('../contracts/disruption-alert-registration-v2.schema.json', import.meta.url);
const disruptionAlertV2FixturePath = new URL('../contracts/fixtures/disruption-alert-registration-v2.json', import.meta.url);
const homePagePath = new URL('../index.html', import.meta.url);
const privacyPagePath = new URL('../privacy.html', import.meta.url);
const supportPagePath = new URL('../support.html', import.meta.url);
const trainPagePath = new URL('../train-v1.html', import.meta.url);
const trainScriptPath = new URL('../train-20261215-v3.js', import.meta.url);
const aasaPath = new URL('../.well-known/apple-app-site-association', import.meta.url);
const styleSheetPath = new URL('../styles-20260820.css', import.meta.url);
const appStoreURL = 'https://apps.apple.com/gb/app/tubeboard-live-departures/id6779771046';
const v12ProductAssets = [
  'follow-train-v1-2-20260905103957',
  'live-board-v1-2-20260905103957',
  'by-destination-v1-2-20260905103957',
  'system-board-v1-2-20260905103957',
  'overground-v1-2-20260905103957',
  'disruption-widget-v1-2-20260905103957',
  'next-departures-v1-2-20260905103957'
];

test('widget contract copy pins the exact optional operational registration fields', async () => {
  const schema = JSON.parse(await fs.readFile(new URL('../contracts/widget-push-registration-v1.schema.json', import.meta.url), 'utf8'));
  const fixture = JSON.parse(await fs.readFile(new URL('../contracts/fixtures/widget-push-registration-v1.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(fixture).sort(), schema.$defs.put.required.slice().sort());
  assert.equal(schema.$defs.put.additionalProperties, false);
  assert.deepEqual(schema.$defs.put.properties.kinds.items.enum, WIDGET_KINDS);
  assert.deepEqual(validateWidgetPushPayload('PUT', fixture), fixture);
});

test('versioned registration fixture matches the service validator', async () => {
  const schema = JSON.parse(await fs.readFile(schemaPath, 'utf8'));
  const fixture = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
  const validation = validateTokenPayload(fixture);

  assert.equal(schema['x-tubeboard-contract-version'], LIVE_ACTIVITY_CONTRACT_VERSION);
  assert.equal(validation.ok, true, validation.errors.join('\n'));
  assert.deepEqual(
    Object.keys(fixture).sort(),
    Object.keys(schema.properties).sort()
  );
  assert.deepEqual(
    schema.required.filter((field) => fixture[field] === undefined),
    []
  );
  assert.equal(schema.required.includes('selectionMode'), false);
  assert.equal(
    validateTokenPayload({ ...fixture, selectionMode: undefined }).ok,
    true
  );
  assert.deepEqual(schema.allOf[0].if.required, ['selectionMode']);
});

test('versioned disruption-alert fixture matches the service validator', async () => {
  const schema = JSON.parse(await fs.readFile(disruptionAlertSchemaPath, 'utf8'));
  const fixture = JSON.parse(await fs.readFile(disruptionAlertFixturePath, 'utf8'));
  const validation = validateRegistrationPayload(fixture);

  assert.equal(schema['x-tubeboard-contract-version'], 1);
  assert.equal(validation.ok, true, validation.errors.join('\n'));
  assert.deepEqual(Object.keys(fixture).sort(), Object.keys(schema.properties).sort());
  assert.deepEqual(schema.required.filter((field) => fixture[field] === undefined), []);
});

test('versioned disruption-alert v2 fixture adds the six named Overground lines', async () => {
  const schema = JSON.parse(await fs.readFile(disruptionAlertV2SchemaPath, 'utf8'));
  const fixture = JSON.parse(await fs.readFile(disruptionAlertV2FixturePath, 'utf8'));
  const validation = validateRegistrationPayload(fixture);

  assert.equal(schema['x-tubeboard-contract-version'], DISRUPTION_ALERT_CONTRACT_VERSION);
  assert.equal(validation.ok, true, validation.errors.join('\n'));
  assert.deepEqual(Object.keys(fixture).sort(), Object.keys(schema.properties).sort());
  assert.deepEqual(schema.required.filter((field) => fixture[field] === undefined), []);
  assert.deepEqual(
    schema.properties.selectedLineIDs.items.enum.slice(-6),
    ['liberty', 'lioness', 'mildmay', 'suffragette', 'weaver', 'windrush']
  );
});

test('public home page links to the live App Store listing without launch placeholders', async () => {
  const html = await fs.readFile(homePagePath, 'utf8');
  const structuredDataText = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  const structuredData = JSON.parse(structuredDataText);
  const website = structuredData['@graph'].find((item) => item['@type'] === 'WebSite');
  const organization = structuredData['@graph'].find((item) => item['@type'] === 'Organization');
  const mobileApplication = structuredData['@graph'].find((item) => item['@type'] === 'MobileApplication');

  assert.match(html, new RegExp(appStoreURL.replaceAll('.', '\\.')));
  assert.match(html, /Download on the App Store/);
  assert.doesNotMatch(html, /coming soon/i);
  assert.doesNotMatch(html, /preparing for (?:its )?App Store release/i);
  assert.equal(website.url, 'https://tubeboard.co.uk/');
  assert.equal(organization.url, 'https://tubeboard.co.uk/');
  assert.equal(organization.downloadUrl, undefined);
  assert.equal(mobileApplication.url, appStoreURL);
  assert.equal(mobileApplication.downloadUrl, appStoreURL);
});

test('1.3 website retains existing compatibility and historic asset provenance', async () => {
  const html = await fs.readFile(homePagePath, 'utf8');
  const structuredDataText = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  const structuredData = JSON.parse(structuredDataText);
  const mobileApplication = structuredData['@graph'].find((item) => item['@type'] === 'MobileApplication');

  assert.match(html, /Elizabeth line/);
  assert.match(html, /saved station and one of its real platforms/i);
  assert.match(html, /Apple Watch/);
  assert.match(html, /Apple Vision Pro/);
  assert.match(html, /Opt-in disruption alerts/i);
  assert.match(html, /selected supported lines/i);
  assert.match(html, /London Overground/i);
  assert.match(html, /cached or offline data clear/i);
  assert.match(html, /severity, resumed-service and quiet-hour controls/i);
  assert.doesNotMatch(html, /refresh (?:their|its) Tube data throughout the day/i);
  assert.doesNotMatch(html, /Apple TV|tvOS/i);
  assert.doesNotMatch(html, /assets\/product\/(?:live-board|station-picker|detailed-board|time-to-leave)-20260723/i);
  assert.match(html, /assets\/product\/tubeboard-og-v1-3-20261216113658\.png/);
  assert.doesNotMatch(html, /assets\/product\/elizabeth-line-v1-1/i);
  assert.match(mobileApplication.operatingSystem, /watchOS 11\.5 or later/);
  assert.match(mobileApplication.operatingSystem, /visionOS 26\.0 or later/);
  assert.ok(mobileApplication.featureList.includes('Elizabeth line stations, arrivals and status'));
  assert.ok(mobileApplication.featureList.some((feature) => /London Overground/i.test(feature)));
  assert.ok(mobileApplication.featureList.some((feature) => /Premium Follow a Train/i.test(feature)));
  assert.ok(mobileApplication.featureList.some((feature) => /By destination/i.test(feature)));
  assert.match(html, /Next departures within each direction/);

  for (const asset of v12ProductAssets) {
    await fs.access(new URL(`../assets/product/${asset}.png`, import.meta.url));
    await fs.access(new URL(`../assets/product/${asset}.webp`, import.meta.url));
  }
  const currentProductAssets = ["live-board-v1-3-20261216113658", "choose-station-v1-3-20261216113658", "saved-station-v1-3-20261216113658"];
  assert.equal(mobileApplication.softwareVersion, '1.3');
  assert.doesNotMatch(html, /v1-2-|pending approval|awaiting App Store approval/);
  for (const asset of currentProductAssets) {
    assert.match(html, new RegExp(`/assets/product/${asset}\\.png`));
    assert.match(html, new RegExp(`/assets/product/${asset}\\.webp`));
    await fs.access(new URL(`../assets/product/${asset}.png`, import.meta.url));
    await fs.access(new URL(`../assets/product/${asset}.webp`, import.meta.url));
  }
  await fs.access(new URL('../assets/tubeboard-og-v1-2-20260905103957.png', import.meta.url));
  const social = await fs.readFile(new URL('../assets/product/tubeboard-og-v1-3-20261216113658.png', import.meta.url));
  assert.deepEqual([social.readUInt32BE(16), social.readUInt32BE(20)], [1200, 630]);
  for (const size of [32, 180, 512]) {
    const path = '/assets/product/tubeboard-icon-v1-3-20261216113658-' + size + '.png';
    assert.ok(html.includes(path));
    const icon = await fs.readFile(new URL('..' + path, import.meta.url));
    assert.deepEqual([icon.readUInt32BE(16), icon.readUInt32BE(20)], [size, size]);
    if (size !== 512) {
      const receiver = await fs.readFile(new URL('../assets/tubeboard-icon-v3-' + size + '.png', import.meta.url));
      assert.deepEqual(icon, receiver);
    }
  }
});

test('1.3 support preserves widget recovery and explains added journeys', async () => {
  const html = await fs.readFile(supportPagePath, 'utf8');

  assert.match(html, /choose a saved station and then choose one of its available platforms/i);
  assert.match(html, /reports that it is offline/i);
  assert.match(html, /shown separately as no current departures/i);
  assert.match(html, /Apple Watch/);
  assert.match(html, /Apple Vision Pro/);
  assert.match(html, /choose the lines you want under Settings/i);
  assert.match(html, /named London Overground lines/i);
  assert.match(html, /Route context and live train information are separate/);
  assert.match(html, /Browser live tracking is not available/);
  assert.match(html, /existing monthly, yearly or Lifetime purchase includes the new Premium features/);
  assert.match(html, /assets\/product\/tubeboard-og-v1-3-20261216113658\.png/);
  assert.doesNotMatch(html, /Apple TV|tvOS/i);
});

test('privacy scope describes the supported London rail service without changing data-use claims', async () => {
  const html = await fs.readFile(privacyPagePath, 'utf8');

  assert.match(html, /intended for supported London rail departure information/i);
  assert.doesNotMatch(html, /intended for London Underground information/i);
  assert.match(html, /does not knowingly collect children’s information/i);
});

test('Follow a Train universal-link surface is app-associated, private by construction and honest when the app is absent', async () => {
  const association = JSON.parse(await fs.readFile(aasaPath, 'utf8'));
  const html = await fs.readFile(trainPagePath, 'utf8');
  const script = await fs.readFile(trainScriptPath, 'utf8');

  assert.deepEqual(association.applinks.details.map((detail) => detail.appIDs), [
    ['5B8YD7QXWZ.OllyJ.My-Train-Times']
  ]);
  assert.deepEqual(
    association.applinks.details.flatMap((detail) => detail.components.map((component) => component['/'])),
    ['/train/v1']
  );
  assert.match(html, /Someone shared their train with you/i);
  assert.match(html, /are not sent to TubeBoard’s server/i);
  assert.match(html, /tubeboard-icon-v3-180\.png/);
  assert.doesNotMatch(html, /invitation to re-check/i);
  assert.match(html, new RegExp(appStoreURL.replaceAll('.', '\\.')));
  assert.match(html, /id="train-app-store-link"[^>]*hidden/);
  assert.match(html, /shared live view opens in TubeBoard on iPhone or iPad/i);
  assert.ok(html.includes('src="/train-20261215-v3.js"'));
  assert.match(script, /iPhone\|iPad/i);
  assert.match(script, /maxTouchPoints/);
  assert.match(script, /Browser tracking is not available yet/);
  assert.match(html, /<noscript>/);
  assert.doesNotMatch(html, /analytics|tracking pixel|account sign-in/i);
});

test('Follow a Train fallback offers the App Store on iPhone and both iPad user-agent modes', () => {
  const devices = [
    {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
      maxTouchPoints: 5
    },
    {
      userAgent: 'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      platform: 'iPad',
      maxTouchPoints: 5
    },
    {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.6 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5
    }
  ];

  for (const device of devices) {
    const presentation = appStoreFallbackPresentation(device);
    const { documentLike, elements } = trainFallbackDocument();
    renderTrainFallback(documentLike, { hash: '#invalid' }, device, 1_787_925_000);

    assert.equal(presentation.shouldShowAppStoreCTA, true);
    assert.match(presentation.deviceDetail, /iPhone or iPad/i);
    assert.match(presentation.deviceDetail, /open this shared link again/i);
    assert.equal(elements.appStoreLink.hidden, false);
    assert.equal(elements.deviceDetail.textContent, presentation.deviceDetail);
  }
});

test('Follow a Train fallback keeps the App Store action hidden on non-touch desktop', () => {
  const presentation = appStoreFallbackPresentation({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.6 Safari/605.1.15',
    platform: 'MacIntel',
    maxTouchPoints: 0
  });

  assert.equal(presentation.shouldShowAppStoreCTA, false);
  assert.equal(
    presentation.deviceDetail,
    'This shared live view currently opens in TubeBoard on iPhone or iPad. Browser tracking is not available yet.'
  );
  const { documentLike, elements } = trainFallbackDocument();
  renderTrainFallback(
    documentLike,
    { hash: '#invalid' },
    {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.6 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 0
    },
    1_787_925_000
  );
  assert.equal(elements.appStoreLink.hidden, true);
  assert.equal(elements.deviceDetail.textContent, presentation.deviceDetail);
});

test('Follow a Train fallback gives JavaScript-disabled iPhone and iPad users an App Store next step', async () => {
  const html = await fs.readFile(trainPagePath, 'utf8');
  const noscript = html.match(/<noscript>([\s\S]*?)<\/noscript>/i)?.[1];

  assert.ok(noscript);
  assert.match(noscript, /JavaScript is off/i);
  assert.match(noscript, /If you’re on iPhone or iPad/i);
  assert.match(noscript, /open this shared link again/i);
  assert.match(noscript, new RegExp(appStoreURL.replaceAll('.', '\\.')));
  assert.match(noscript, />Get TubeBoard on the App Store<\/a>/);
  assert.doesNotMatch(noscript, /hidden/);
});

test('Follow a Train fallback validates the public payload deterministically and fails closed', () => {
  const nowSeconds = 1_787_925_000;
  const selection = {
    version: 1,
    lineID: 'victoria',
    vehicleID: 'vehicle-42',
    sourceStationID: '940GZZLUVIC',
    sourcePredictionID: 'prediction-42',
    expectedArrival: '2026-08-28T12:30:00Z',
    destinationStationID: '940GZZLUWWL',
    direction: 'outbound',
    issuedAtSeconds: nowSeconds - 60,
    expiresAtSeconds: nowSeconds + 600
  };
  const encoded = Buffer.from(JSON.stringify(selection)).toString('base64url');

  for (const payload of [selection, { ...selection, version: 2, journeyAnchorStationID: selection.sourceStationID }]) {
    const legacy = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const grouped = legacy.match(/.{1,128}/g).join('.');
    assert.ok(grouped.includes('.'));
    const page = 'https://www.tubeboard.co.uk/train/share#' + grouped;
    assert.equal(originalTrainLink(page, nowSeconds).url, 'https://tubeboard.co.uk/train/v1#' + legacy);
    for (const [path, fragment, valid] of [
      ['/train/share', grouped, true], ['/train/v1', legacy, true],
      ['/train/share', legacy, false], ['/train/v1', grouped, false]
    ]) {
      const { documentLike, elements } = trainFallbackDocument();
      renderTrainFallback(documentLike, { pathname: path, hash: '#' + fragment }, {}, nowSeconds);
      assert.match(elements.status.textContent, valid ? /Victoria/ : /cannot be opened/);
    }
    for (const bad of [page.replace('www.', ''), page.replace('https:', 'http:'),
      page.replace('www.', 'user@www.'), page.replace('/share#', '/share?q=#'),
      page.replace('www.', 'other.'), page + '.', page.replace(grouped, legacy)]) {
      assert.equal(originalTrainLink(bad, nowSeconds), null);
    }
    assert.equal(originalTrainLink(page, nowSeconds + 600), null);
    const withChanges = changes => 'https://www.tubeboard.co.uk/train/share#'
      + Buffer.from(JSON.stringify({ ...payload, ...changes })).toString('base64url').match(/.{1,128}/g).join('.');
    for (const lineID of ['elizabeth', 'liberty', 'lioness', 'mildmay', 'suffragette', 'weaver', 'windrush', 'dlr']) {
      assert.equal(originalTrainLink(withChanges({ lineID }), nowSeconds), null);
    }
    assert.equal(originalTrainLink(withChanges({issuedAtSeconds: nowSeconds + 301}), nowSeconds), null);
    assert.ok(originalTrainLink(withChanges({issuedAtSeconds: nowSeconds + 300}), nowSeconds));
    assert.deepEqual(decodeTrainSelection(grouped, nowSeconds), decodeTrainSelection(legacy, nowSeconds));
    assert.equal(decodeTrainSelection(grouped, nowSeconds + 600).state, 'expired');
    for (const damaged of ['.' + grouped, grouped + '.', grouped.replace('.', '..'), grouped + '=',
      legacy.slice(0, 3) + '.' + legacy.slice(3), grouped.split('.')[0]]) {
      assert.equal(decodeTrainSelection(damaged, nowSeconds).state, 'invalid');
    }
  }

  assert.deepEqual(decodeTrainSelection(encoded, nowSeconds), {
    state: 'valid',
    lineID: 'victoria',
    lineName: 'Victoria',
    expiresAtSeconds: nowSeconds + 600
  });
  assert.deepEqual(decodeTrainSelection(encoded, nowSeconds + 600), {
    state: 'expired',
    expiresAtSeconds: nowSeconds + 600
  });
  const versionTwo = {
    ...selection,
    version: 2,
    journeyAnchorStationID: '940GZZLULVT'
  };
  assert.deepEqual(
    decodeTrainSelection(Buffer.from(JSON.stringify(versionTwo)).toString('base64url'), nowSeconds),
    {
      state: 'valid',
      lineID: 'victoria',
      lineName: 'Victoria',
      expiresAtSeconds: nowSeconds + 600
    }
  );
  assert.deepEqual(
    decodeTrainSelection(Buffer.from(JSON.stringify({ ...selection, version: 2 })).toString('base64url'), nowSeconds),
    { state: 'invalid' }
  );
  assert.deepEqual(
    decodeTrainSelection(Buffer.from(JSON.stringify({ ...selection, journeyAnchorStationID: '940GZZLULVT' })).toString('base64url'), nowSeconds),
    { state: 'invalid' }
  );
  assert.deepEqual(
    decodeTrainSelection(Buffer.from(JSON.stringify({ ...versionTwo, unexpected: true })).toString('base64url'), nowSeconds),
    { state: 'invalid' }
  );
  assert.deepEqual(
    decodeTrainSelection(Buffer.from(JSON.stringify({ ...versionTwo, version: 3 })).toString('base64url'), nowSeconds),
    { state: 'invalid' }
  );
  assert.deepEqual(
    decodeTrainSelection(Buffer.from(JSON.stringify({ ...versionTwo, vehicleID: '000' })).toString('base64url'), nowSeconds),
    { state: 'invalid' }
  );
  assert.deepEqual(
    decodeTrainSelection(Buffer.from(JSON.stringify({ ...selection, lineID: 'bus' })).toString('base64url'), nowSeconds),
    { state: 'invalid' }
  );
  assert.deepEqual(decodeTrainSelection('not+base64', nowSeconds), { state: 'invalid' });
  assert.deepEqual(decodeTrainSelection('a'.repeat(2_049), nowSeconds), { state: 'invalid' });
});

test('muted website copy keeps WCAG AA contrast on the softest section background', async () => {
  const css = await fs.readFile(styleSheetPath, 'utf8');
  const muted = css.match(/--muted:\s*(#[0-9a-f]{6})/i)?.[1];
  const surfacesBackground = css.match(/\.surfaces\s*\{[^}]*background:\s*(#[0-9a-f]{6})/is)?.[1];

  assert.ok(muted);
  assert.ok(surfacesBackground);
  assert.ok(contrastRatio(muted, surfacesBackground) >= 4.5);
});

function contrastRatio(first, second) {
  const luminances = [first, second].map((hex) => {
    const channels = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
    const linear = channels.map((value) => {
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  }).sort((left, right) => right - left);

  return (luminances[0] + 0.05) / (luminances[1] + 0.05);
}

function trainFallbackDocument() {
  const elements = {
    status: { textContent: '' },
    detail: { textContent: '' },
    deviceDetail: { textContent: '' },
    appStoreLink: { hidden: true }
  };
  const elementsByID = new Map([
    ['train-status', elements.status],
    ['train-detail', elements.detail],
    ['train-device-detail', elements.deviceDetail],
    ['train-app-store-link', elements.appStoreLink]
  ]);
  return {
    documentLike: {
      getElementById(identifier) {
        return elementsByID.get(identifier);
      }
    },
    elements
  };
}
