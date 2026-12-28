/* Recipient presentation only. Original train decoder and host-bound app-link
 * implementation remain authoritative and byte-identical.
 */
import {decodeTrainSelection, originalTrainLink, appStoreFallbackPresentation} from './train-20261215-v3.js';
// QR is optional. A failed canvas or module must not disable expiry or validation.
let qrLibrary;
let qrRequested = false;

const lines = ['bakerloo','central','circle','district','hammersmith-city','jubilee','metropolitan','northern','piccadilly','victoria','waterloo-city'];
const directions = new Set(['inbound','outbound','clockwise','anticlockwise','northbound','southbound','eastbound','westbound']);
const getText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
let lastQR = null;
export function snapshotText(fragment) {
  try {
    const joined = fragment.replaceAll('.', '').replaceAll('-', '+').replaceAll('_', '/');
    const bytes = Uint8Array.from(atob(joined + '='.repeat((4 - joined.length % 4) % 4)), ch => ch.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes));
    const time = new Intl.DateTimeFormat('en-GB', {hour:'numeric',minute:'2-digit',hourCycle:'h23',timeZone:'Europe/London',timeZoneName:'short'}).format(new Date(parsed.expectedArrival));
    const direction = typeof parsed.direction === 'string' && directions.has(parsed.direction.toLowerCase()) ? ' · ' + parsed.direction.toLowerCase() : '';
    return 'When shared, due at the shared station at ' + time + direction + '. This is not a live prediction.';
  } catch { return ''; }
}
function drawQR(url, doc) {
  if (!qrLibrary) return false;
  if (url === lastQR) return true;
  try {
    const qr = qrLibrary.QrCode.encodeText(url, qrLibrary.QrCode.Ecc.LOW);
    const canvas = doc.getElementById('train-qr');
    const scale=4,border=4;
    canvas.width=canvas.height=(qr.size+border*2)*scale;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle='#111111';
    for(let y=0;y<qr.size;y++)for(let x=0;x<qr.size;x++)if(qr.getModule(x,y))ctx.fillRect((x+border)*scale,(y+border)*scale,scale,scale);
    lastQR=url;return true;
  } catch { return false; }
}
export function validatedOriginalURL(locationLike, fragment) {
  const grouped = fragment.includes('.');
  if (grouped && locationLike.origin === 'https://www.tubeboard.co.uk' && locationLike.pathname === '/train/share' && !locationLike.search) {
    return 'https://www.tubeboard.co.uk/train/share#' + fragment;
  }
  if (!grouped && locationLike.origin === 'https://tubeboard.co.uk' && locationLike.pathname === '/train/v1') {
    return 'https://tubeboard.co.uk/train/v1#' + fragment;
  }
  return null;
}
export function renderRecipient(documentLike, locationLike, navigatorLike, nowMs=Date.now(), draw=drawQR) {
  const e=id=>documentLike.getElementById(id);
  const fragment=locationLike.hash.slice(1);
  const canonical=validatedOriginalURL(locationLike,fragment);
  const result=canonical?decodeTrainSelection(fragment,nowMs/1000):{state:'invalid'};
  const valid=result.state==='valid';
  const mobile=appStoreFallbackPresentation(navigatorLike).shouldShowAppStoreCTA;
  documentLike.querySelector('.recipient-ticket').dataset.device=mobile?'ios':'desktop';
  const link=e('train-open'); const store=e('train-app-store-link');
  const target=valid?originalTrainLink(locationLike.href,nowMs/1000):null;
  link.hidden=!Boolean(target&&mobile);
  if(target&&mobile)link.href=target.url;else link.removeAttribute('href');
  store.hidden=!(valid&&mobile);
  e('line-visual').hidden=!valid;
  e('link-remaining').hidden=!valid;
  e('shared-snapshot').hidden=!valid;
  e('recipient-premium-brief').hidden=!valid;
  // The original decoder also has a legacy renderer. Keep its actions contained
  // until the new view has confirmed both a usable link and an iOS recipient.
  e('recipient-actions').hidden=!(valid&&mobile);
  e('install-return').hidden=!valid;
  e('install-aside').hidden=!valid;
  e('desktop-scan').hidden=true;
  e('train-qr').hidden=true;
  if(valid) {
    const line=''+result.lineName+' line';
    getText(e('train-title'),'Someone shared a '+line+' train with you.');
    getText(e('train-status'),'Someone shared a '+line+' train with you.');
    getText(e('line-name'),line);
    e('line-visual').className='ticket-line '+(lines.includes(result.lineID)?'line-'+result.lineID:'');
    getText(e('shared-snapshot'),snapshotText(fragment));
    getText(e('link-remaining'),'Shared link expires in about '+Math.max(1,Math.ceil((result.expiresAtSeconds-nowMs/1000)/60))+' min. This is not the train arrival time.');
    getText(e('train-detail'),'To see current train calls and arrivals, open the original link in TubeBoard Premium on iPhone or iPad.');
    const canScan = !mobile && draw(canonical, documentLike);
    e('desktop-scan').hidden = !canScan;
    e('train-qr').hidden = !canScan;
    getText(e('train-device-detail'),mobile
      ? 'No app yet? Get TubeBoard, then return to the original message and open its link again. Live following requires Premium.'
      : canScan
        ? 'Scan with your iPhone or iPad, or open the original message there. Browser live tracking is not available.'
        : 'Open the original message on your iPhone or iPad and tap the shared link. Browser live tracking is not available.');
    return Math.max(1, Math.min(15000, Math.ceil(result.expiresAtSeconds*1000-nowMs)));
  }
  const canvas=e('train-qr');canvas.width=0;canvas.height=0;lastQR=null;
  getText(e('train-title'),'Someone shared their train with you.');
  getText(e('train-status'),result.state==='expired'?'This shared train link has expired.':'This shared train link cannot be opened.');
  getText(e('train-detail'),'Ask the sender for a fresh link from their current TubeBoard departure board.');
  getText(e('train-device-detail'),'Installing TubeBoard will not repair this link. The sender needs to share a new one.');
  getText(e('shared-snapshot'),'');
  getText(e('link-remaining'),'');
  return 15000;
}
if(typeof document!=='undefined'){
  let timer;
  const refresh=()=>{
    clearTimeout(timer);
    timer=setTimeout(refresh,renderRecipient(document,location,navigator));
    if (!qrRequested && !document.getElementById('shared-snapshot').hidden
        && !appStoreFallbackPresentation(navigator).shouldShowAppStoreCTA) {
      qrRequested=true;
      import('./qrcodegen-20261228.js').then(module=>{
        qrLibrary=module.qrcodegen;
        refresh(); // Revalidate the current fragment and expiry after the load.
      }).catch(()=>{ /* The original-message fallback is already visible. */ });
    }
  };
  window.addEventListener('pageshow',refresh);window.addEventListener('hashchange',refresh);document.addEventListener('visibilitychange',refresh);refresh();
}
