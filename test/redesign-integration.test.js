import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request} from 'node:http';
import {TubeBoardStatusMonitor,loadStatusConfig,renderStatusPage,statusSnapshotForVersion} from '../server/status-monitor.js';
import {renderRecipient,validatedOriginalURL} from '../train-20261228-v4.js';

const root=new URL('..',import.meta.url);
const read=name=>readFile(new URL(name,root),'utf8');
test('approved design preserves SEO, live CTA identity, no private preview material, and exact original train validator',async()=>{
 const [home,privacy,support,train,robots,script]=await Promise.all(['index.html','privacy.html','support.html','train-v1.html','robots.txt','train-20261215-v3.js'].map(read));
 assert.equal(createHash('sha256').update(script).digest('hex'),'10a76a0aa934a488d143e70a4209a16c5780d34047467371e0270faf5650ab6f');
 for(const page of [home,privacy,support]){assert.match(page,/name="robots" content="index, follow"/);assert.match(page,/rel="canonical" href="https:\/\/tubeboard.co.uk/);assert.match(page,/property="og:title"/);assert.match(page,/name="twitter:card"/);assert.doesNotMatch(page,/chatgpt\.site|private design preview/i);}
 assert.match(train,/name="robots" content="noindex, nofollow"/);assert.doesNotMatch(train,/preview=recipient|Example shared|chatgpt\.site|preview-open/);assert.match(robots,/Allow: \//);
 for(const id of ['widgets','watch-widgets','follow-train','train-sharing','station-layouts','overground','shortcuts','contact-title'])assert.equal([...support.matchAll(new RegExp('id="'+id+'"','g'))].length,1);
 for(const id of ['board','commute','whats-new','premium','faq','hero-title','board-title','picker-title','detail-title','commute-title','release-highlights-title','surfaces-title','trust-title','final-title','premium-title'])assert.equal([...home.matchAll(new RegExp('id="'+id+'"','g'))].length,1);
 assert.equal([...support.matchAll(/<details class="help-group"/g)].length,6);assert.equal([...privacy.matchAll(/class="legal-group"/g)].length,9);
 assert.equal([...home.matchAll(/href="https:\/\/apps.apple.com\/app\/apple-store\/id6779771046\?pt=128250092&amp;ct=tb-web-organic-202612&amp;mt=8"/g)].length,4);
});
test('status rendering retains actual monitor truth and distinct official service, escapes hostile text, opens selected line and prioritizes exceptions',()=>{
 const snap=new TubeBoardStatusMonitor({config:loadStatusConfig({})}).getSnapshot();
 const baseline=structuredClone(snap);const before=structuredClone(statusSnapshotForVersion(snap,1));
 snap.checkedAt='2026-12-28T08:00:00Z';snap.notice='<script>bad</script>';
 const district=snap.lines.find(line=>line.id==='district');district.tubeBoard.state='operational';district.tubeBoard.reason='Usable arrivals';district.official.state='disrupted';district.official.summary='Severe Delays';district.official.reason='TfL service report';
 const renderingInput=structuredClone(snap);const h=renderStatusPage(snap,'central');assert.deepEqual(snap,renderingInput);
 assert.match(h,/Last completed check/);assert.match(h,/28 Dec 2026/);assert.match(h,/&lt;script&gt;bad&lt;\/script&gt;/);assert.doesNotMatch(h,/<script>bad/);
 assert.match(h,/id="line-central" aria-current="true"/);assert.match(h,/<details class="status-disclosure" open>/);
 assert.equal([...h.matchAll(/id="line-[a-z-]+"/g)].length,17);
 assert.ok(h.indexOf('id="line-district"')<h.indexOf('id="line-bakerloo"'));
 const row=h.slice(h.indexOf('id="line-district"'),h.indexOf('</article>',h.indexOf('id="line-district"')));
 assert.match(row,/Operational/);assert.match(row,/Severe Delays/);assert.match(row,/TubeBoard data/);assert.match(row,/Official TfL service/);assert.match(row,/role="group" aria-label="TubeBoard data"/);assert.match(row,/role="group" aria-label="Official TfL service"/);
 assert.match(h,/Elizabeth line and DLR are not checked/);assert.match(h,/Unknown data|incomplete or unknown/);
 const unknown=renderStatusPage(baseline,null);assert.match(unknown,/No completed check yet/);assert.match(unknown,/not fully known/);assert.doesNotMatch(unknown,/all lines.*Good Service/i);
 assert.deepEqual(statusSnapshotForVersion(baseline,1),before);assert.equal(statusSnapshotForVersion(baseline,2).lines.length,17);
});
const now=1800000000000,s=now/1000;
const fixture={version:2,lineID:'central',vehicleID:'QA',sourceStationID:'QA-STATION',sourcePredictionID:'QA-PRED',expectedArrival:new Date(now+300000).toISOString(),direction:'eastbound',journeyAnchorStationID:'QA-ANCHOR',issuedAtSeconds:s-3,expiresAtSeconds:s+120};
const encode=x=>Buffer.from(JSON.stringify(x)).toString('base64url'),group=x=>encode(x).match(/.{1,128}/g).join('.');
const ids=['recipient-actions','install-return','install-aside','train-open','train-app-store-link','line-visual','line-name','link-remaining','shared-snapshot','recipient-premium-brief','desktop-scan','train-qr','train-status','train-detail','train-device-detail','train-title'];
const make=()=>{const nodes=new Map(ids.map(id=>[id,{hidden:true,textContent:'Checking...',href:null,removeAttribute(name){if(name==='href')this.href=null;},width:0,height:0}]));
const panel={dataset:{}};return{nodes,getElementById:id=>nodes.get(id),querySelector:()=>panel};};
const ios={userAgent:'iPhone',platform:'iPhone',maxTouchPoints:5}, desktop={userAgent:'Chrome Linux'};
test('recipient states use original www→bare link, no unvalidated CTA, no desktop app opening; current and legacy fragments stay local',()=>{
 const d=make(),seen=[];const qr=url=>{seen.push(url);return true};const f=group(fixture),bare=encode(fixture);
 const www=new URL('https://www.tubeboard.co.uk/train/share#'+f),classic=new URL('https://tubeboard.co.uk/train/v1#'+bare);
 renderRecipient(d,www,ios,now,qr);assert.equal(d.nodes.get('train-status').textContent,'Someone shared a Central line train with you.');assert.equal(d.nodes.get('train-open').href,'https://tubeboard.co.uk/train/v1#'+bare);assert.equal(d.nodes.get('train-open').hidden,false);assert.equal(d.nodes.get('train-app-store-link').hidden,false);assert.match(d.nodes.get('shared-snapshot').textContent,/not a live prediction/);assert.equal(seen.length,0);
 renderRecipient(d,www,ios,now+120000,qr);assert.equal(d.nodes.get('train-open').hidden,true);assert.equal(d.nodes.get('train-open').href,null);assert.equal(d.nodes.get('train-app-store-link').hidden,true);assert.match(d.nodes.get('train-detail').textContent,/Ask the sender for a fresh link/);
 renderRecipient(d,www,desktop,now,qr);assert.equal(d.nodes.get('train-open').hidden,true);assert.equal(d.nodes.get('train-app-store-link').hidden,true);assert.equal(d.nodes.get('train-qr').hidden,false);assert.equal(seen.at(-1),www.href);
 renderRecipient(d,classic,ios,now,qr);assert.equal(d.nodes.get('train-open').hidden,true);assert.equal(d.nodes.get('train-app-store-link').hidden,false);
 renderRecipient(d,classic,desktop,now,qr);assert.equal(seen.at(-1),classic.href);
 for(const bad of [new URL('https://fake.test/train/share#'+f),new URL('https://www.tubeboard.co.uk/train/share?x=1#'+f),new URL('https://www.tubeboard.co.uk/train/share#'+bare),new URL('https://tubeboard.co.uk/train/v1#'+f),new URL('https://www.tubeboard.co.uk/train/share#invalid')]){
  renderRecipient(d,bad,ios,now,qr);assert.equal(d.nodes.get('train-open').href,null);assert.equal(d.nodes.get('train-app-store-link').hidden,true);assert.equal(d.nodes.get('shared-snapshot').hidden,true);assert.equal(d.nodes.get('train-qr').hidden,true);assert.match(d.nodes.get('train-detail').textContent,/Ask the sender/);
 }
 const d2=make();renderRecipient(d2,www,ios,now,qr);assert.equal(d2.nodes.get('train-app-store-link').hidden,false);assert.equal(d2.nodes.get('train-open').hidden,false);
});
test('actual loopback server serves each exact redesign asset and route without broadening www or changing API/redirect/security contracts',{timeout:20000},async t=>{
 const dir=await mkdtemp(join(tmpdir(),'tb-redesign-'));const child=spawn(process.execPath,['server/index.js'],{cwd:root,stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH,PORT:'0',LIVE_ACTIVITY_WORKER_ENABLED:'false',DISRUPTION_ALERT_WORKER_ENABLED:'false',WIDGET_PUSH_WORKER_ENABLED:'false',TUBEBOARD_STATUS_MONITOR_ENABLED:'false',LIVE_ACTIVITY_DATA_FILE:join(dir,'live.json'),WIDGET_PUSH_DATA_FILE:join(dir,'widgets.json'),DISRUPTION_ALERT_DATA_FILE:join(dir,'alerts.json')}});t.after(async()=>{if(child.exitCode===null){const exited=once(child,'exit');child.kill('SIGTERM');await exited;}await rm(dir,{recursive:true,force:true});});
 const port=await new Promise((resolve,reject)=>{let output='';const timer=setTimeout(()=>reject(Error('startup timed out')),7000);child.once('exit',()=>{clearTimeout(timer);reject(Error('service exited'));});child.stdout.on('data',chunk=>{output+=chunk;const m=output.match(/listening on http:\/\/localhost:(\d+)/);if(m){clearTimeout(timer);resolve(+m[1]);}});});
 const hit=(host,path,method='GET')=>new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port,path,method,headers:{Host:host}},res=>{let body='';res.setEncoding('utf8');res.on('data',c=>body+=c);res.on('end',()=>resolve({code:res.statusCode,headers:res.headers,body}));});req.on('error',reject);req.setTimeout(3000,()=>req.destroy(Error('HTTP timeout')));req.end();});
 const bare='tubeboard.co.uk',www='www.tubeboard.co.uk';
 for(const [host,path] of [[bare,'/'],[bare,'/support'],[bare,'/privacy'],[bare,'/status?line=district'],[bare,'/train/v1'],[www,'/train/share']]){
  const r=await hit(host,path);assert.equal(r.code,200,path);assert.match(r.headers['content-type'],/^text\/html/);assert.match(r.headers['content-security-policy'],/script-src 'self'/);assert.match(r.headers['content-security-policy'],/style-src 'self'/);assert.doesNotMatch(r.body,/chatgpt\.site|Design preview|Example shared Central/i);
 }
 for(const path of ['/styles-20261228-v3.css','/pages-20261228-v3.css','/train-20261228-v4.js','/qrcodegen-20261228.js','/train-20261215-v3.js','/assets/tubeboard-icon-v3-180.png']){
  for(const host of [bare,www]){const r=await hit(host,path);assert.equal(r.code,200,path);assert.match(r.headers['cache-control'],/immutable/);assert.equal((await hit(host,path,'HEAD')).body,'');}
 }
 for(const [path,to] of [['/privacy.html','/privacy'],['/privacy/','/privacy'],['/support.html','/support'],['/support/','/support'],['/status/?line=district','/status?line=district'],['/train/v1/','/train/v1']]){const r=await hit(bare,path);assert.equal(r.code,308,path);assert.equal(r.headers.location,to);}
 assert.equal((await hit(www,'/train/share?x=1')).code,400);
 assert.equal((await hit(www,'/api/status/v1')).code,308);
 assert.equal((await hit(www,'/accordion-links-20261228.js')).code,308);
 assert.equal((await hit(www,'/train-20261228-v4.js?x=1')).code,308);
 assert.equal((await hit(bare,'/never-an-existing-route')).code,404);
 assert.equal(JSON.parse((await hit(bare,'/api/status/v1')).body).lines.length,11);
 assert.equal(JSON.parse((await hit(bare,'/api/status/v2')).body).lines.length,17);
 assert.equal(JSON.parse((await hit(bare,'/healthz')).body).ok,true);
});

test('QR failures, unusable shares and missing status evidence do not offer misleading next steps',async()=>{
  const d=make(), url=new URL('https://www.tubeboard.co.uk/train/share#'+group(fixture));
  const get=id=>d.getElementById(id);
  renderRecipient(d,url,desktop,now,()=>false);
  assert.equal(get('desktop-scan').hidden,true);
  assert.equal(get('train-qr').hidden,true);
  assert.equal(get('recipient-actions').hidden,true);
  assert.doesNotMatch(get('train-device-detail').textContent,/scan/i);
  assert.match(get('train-device-detail').textContent,/original message/);
  renderRecipient(d,url,ios,now,()=>false);
  for(const id of ['recipient-actions','install-return','install-aside'])assert.equal(get(id).hidden,false);
  for(const [href,time] of [[url,now+121000],[new URL('https://www.tubeboard.co.uk/train/share#bad'),now]]){
    renderRecipient(d,href,ios,time,()=>false);
    for(const id of ['recipient-actions','install-return','install-aside','desktop-scan'])assert.equal(get(id).hidden,true);
  }
  const html=await read('train-v1.html');
  for(const id of ['recipient-actions','install-return','install-aside'])assert.match(html,new RegExp('id="'+id+'"[^>]* hidden'));
  const unavailable=renderStatusPage(new TubeBoardStatusMonitor({config:loadStatusConfig({})}).getSnapshot());
  assert.match(unavailable,/17 lines covered/);
  assert.doesNotMatch(unavailable,/checked lines|No current confirmed line problem/);
});
