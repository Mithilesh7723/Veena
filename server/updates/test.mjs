import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'


const manifest={version:'1.3.0',versionCode:42,size:123,sha256:'a'.repeat(64),notes:'- Better playback'}
const apk='Veena-v1.3.0-release.apk'
const origin='https://veena.horizonflare.in'
// Exercise the actual TS update manager, substituting only the native bridge.
const {outputFiles}=await build({entryPoints:['src/services/appUpdate.ts'],write:false,bundle:true,format:'esm',
 define:{__APP_VERSION__:'"1.2.3"'},plugins:[{name:'test-phone',setup(b){
 b.onResolve({filter:/^(@capacitor\/core|@\/services\/mediaNotification)$/},a=>({namespace:'mock',path:a.path}))
 b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const Capacitor={isNativePlatform:()=>true},NativeMediaNotification={addListener:async()=>({remove(){}}),downloadAppUpdate:async args=>{globalThis.params=args;return {launchedInstaller:true}}}'}))
 }}]})
const app=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
test('upgrade across versions pins URL and checksum through native install',async t=>{
 t.mock.method(globalThis,'fetch',async url=>{assert.equal(url,origin+'/api/version');return Response.json(manifest)})
 const update=await app.checkForAppUpdate({force:true})
 assert.equal(update.status,'update_available')
 assert.equal((await app.downloadAndInstallAppUpdate(update)).stage,'installer_launched')
 assert.equal(globalThis.params.expectedSha256,manifest.sha256)
 assert.equal(globalThis.params.url,origin+'/downloads/'+apk)
})
test('no prompt for current or older versions',async t=>{
 const stub=t.mock.method(globalThis,'fetch')
 for(const version of ['1.2.3','1.2.0']){
  stub.mock.mockImplementation(async()=>Response.json({...manifest,version}))
  assert.equal((await app.checkForAppUpdate({force:true})).status,'up_to_date')
 }
})
test('missing or invalid Netlify data falls back to the stable public release',async t=>{
 const stub=t.mock.method(globalThis,'fetch')
 for(const fail of [()=>new Response('',{status:503}),()=>Response.json({...manifest,sha256:''}),()=>{throw Error('timeout')}]){
  stub.mock.mockImplementation(async url=>!url.startsWith('https://api.github.com/')?fail():Response.json([{tag_name:'v1.4.0',prerelease:true},{tag_name:'v1.2.4',assets:[{name:'Veena-v1.2.4-release.apk',browser_download_url:'https://github.com/example.apk'}]}]))
  assert.equal((await app.checkForAppUpdate({force:true})).latestVersion,'1.2.4')
 }
})

test('Netlify site works before custom DNS is ready',async t=>{
 t.mock.method(globalThis,'fetch',async url=>url.startsWith(origin)?new Response('',{status:503}):Response.json(manifest))
 const update=await app.checkForAppUpdate({force:true})
 assert.equal(update.downloadUrl,'https://veena-horizonflare.netlify.app/downloads/'+apk)
})

test('automatic checks share a six-hour window across screens and restarts, manual checks bypass it',async t=>{
 let now=Date.now()+86400000
 t.mock.method(Date,'now',()=>now)
 const storage=new Map()
 globalThis.localStorage={setItem:(k,v)=>storage.set(k,v),getItem:k=>storage.get(k)}
 const stub=t.mock.method(globalThis,'fetch',async()=>Response.json(manifest))
 await Promise.all([app.checkForAppUpdate(),app.checkForAppUpdate()])
 assert.equal(stub.mock.callCount(),1)
 const restart=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64')+'#restart')
 now+=21600000-1
 assert.equal(restart.nextUpdateDelay(),1)
 assert.equal((await restart.checkForAppUpdate()).status,'update_available')
 assert.equal(stub.mock.callCount(),1)
 now++
 await restart.checkForAppUpdate()
 assert.equal(stub.mock.callCount(),2)
 await restart.checkForAppUpdate({force:true})
 assert.equal(stub.mock.callCount(),3)
 stub.mock.mockImplementation(async()=>{throw Error('offline')})
 assert.equal((await restart.checkForAppUpdate({force:true})).status,'unavailable')
 const calls=stub.mock.callCount()
 assert.equal((await restart.checkForAppUpdate()).status,'unavailable')
 assert.equal(stub.mock.callCount(),calls)
 delete globalThis.localStorage
})
