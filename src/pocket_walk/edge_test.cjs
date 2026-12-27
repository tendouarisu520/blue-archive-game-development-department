/* Authoring QA for an isolated, offline, software-rendered browser.
   Only invoke when its separate memory/test window is available. */
'use strict'
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const {pathToFileURL}=require('node:url')
const base=__dirname
const parent=path.resolve(process.argv[2]||path.join(base,'tmp/probe'))
const run=process.argv[3]||'probe'
const home=path.join(base,'tmp','edge',run)
const mode=process.argv[4]||'N'
function ensure(p){
  if(!/^[DE]:[\\/]/i.test(p))throw Error('Test paths must reside on D: or E:')
  fs.mkdirSync(p,{recursive:true});return p
}
const tmp=p=>ensure(path.join(home,p))
for(const [key,d]of Object.entries({TEMP:'temp',TMP:'temp',TMPDIR:'temp',APPDATA:'profile/Roaming',
  LOCALAPPDATA:'profile/Local',XDG_CONFIG_HOME:'config',XDG_CACHE_HOME:'cache',
  PLAYWRIGHT_BROWSERS_PATH:'local-browser',NODE_COMPILE_CACHE:'compile'}))process.env[key]=tmp(d)
const binary=process.env.WALK_EDGE||'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const onReceiver=run==='receiver'||run==='glass'
const mobile=run==='touch'||run==='phone'||run==='glass'
const viewport=mobile?{width:390,height:814}:run==='full'?{width:1440,height:900}:{width:1280,height:764}
const file=path.join(parent,'GDD_Walk.html')
let subject=file
if(run==='missing'){subject=path.join(tmp('solo'),'GDD_Walk.html');fs.copyFileSync(file,subject)}
const flags=['--no-first-run','--no-default-browser-check','--disable-sync','--disable-extensions','--disable-component-update',
  '--disable-background-networking','--disable-breakpad','--disable-crash-reporter','--disable-search-engine-choice-screen',
  '--disable-gpu','--disable-gpu-shader-disk-cache','--disable-application-cache','--disable-translate',
  '--disable-features=MediaRouter','--metrics-recording-only','--no-pings','--disable-logging',
  '--crash-dumps-dir='+tmp('crash'),'--disk-cache-dir='+tmp('cache'),'--disk-cache-size=1048576']
if(run==='flat')flags.push('--disable-webgl')
else flags.push('--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-webgl')
const stats={run,viewport,errors:[],issues:[],network:[],pages:[],source:path.basename(file)}
const testStart=Date.now()
const log=()=>fs.writeFileSync(path.join(home,'status.json'),JSON.stringify(stats,null,2))
async function runTest(){
  const {chromium}=require('playwright-core')
  const browser=await chromium.launch({headless:true,executablePath:binary,args:flags,env:{...process.env},
    timeout:20000,downloadsPath:tmp('downloads'),tracesDir:tmp('traces')})
  try{
    const context=await browser.newContext({viewport,deviceScaleFactor:1,hasTouch:mobile,isMobile:mobile,offline:true,
      acceptDownloads:true,serviceWorkers:'block'})
    await context.route(/^https?:/i,async route=>{stats.network.push(route.request().url());await route.abort()})
    const page=await context.newPage()
    page.setDefaultTimeout(45000)
    page.on('pageerror',e=>stats.errors.push(e.message))
    page.on('console',m=>{
      if(m.type()==='error'||m.type()==='warning')stats.issues.push(m.text().slice(0,310))
    })
    page.on('request',r=>{
      if(r.url().includes('WalkData/'))stats.pages.push(r.url().split('/').at(-1))
    })
    async function settle(wanted='ready'){
      await page.waitForFunction(()=>document.body.dataset.state!=='busy',null,{timeout:150000})
      const actual=await page.locator('body').getAttribute('data-state')
      if(actual!==wanted)throw Error('Expected '+wanted+', saw '+actual+' '+await page.locator('#reason').textContent())
      await page.waitForTimeout(380)
    }
    const shot=async name=>{
      await page.waitForTimeout(260)
      await page.screenshot({path:path.join(home,name+'.png'),fullPage:false,timeout:50000})
      const overflow=await page.evaluate(()=>[document.documentElement.scrollWidth-innerWidth,document.documentElement.scrollHeight-innerHeight])
      assert(overflow[0]<=2&&overflow[1]<=2,'layout overflow '+overflow)
    }
    async function camera(key){
      if(!await page.locator('#library').isVisible())await page.click('#toggle')
      await page.locator('#search').fill(key)
      await page.locator('#search').press('Enter')
      assert.equal(await page.locator('#cameraKey').textContent(),key)
    }
    async function save(name){
      const pending=page.waitForEvent('download')
      await page.click('#save')
      const download=await pending
      await download.saveAs(path.join(home,name+'.png'))
    }
    await page.goto(pathToFileURL(subject).href+'#'+mode,{waitUntil:'domcontentloaded'})
    const fallback=run==='flat'||run==='missing'
    await settle(fallback?'still':'ready')
    const phase=mode.startsWith('N')?'1':'0'
    if(!fallback&&mode.includes('-'))assert.equal(await page.locator('#cameraKey').textContent(),mode.split('-')[1])
    assert.equal(await page.locator('body').getAttribute('data-period'),phase)
    stats.ready_s=(Date.now()-testStart)/1000
    stats.stats=await page.locator('#technical').textContent()
    console.log('ready',stats.ready_s,stats.stats,stats.issues.slice(0,3))
    await shot('first')
    if(fallback){
      assert(await page.locator('#cover'+phase).isVisible())
      await page.click('#larger')
      assert.match(await page.locator('#cover'+phase).getAttribute('style'),/scale\(1\.35\)/)
      await page.click(phase==='1'?'#day':'#night')
      await settle('still')
    }else if(run==='probe'||run==='touch'||onReceiver){
      if(run==='probe'||run==='receiver')await save(phase==='1'?'night':'day')
      await page.click(phase==='1'?'#day':'#night')
      await settle()
      if(run==='probe'||run==='receiver')await save(phase==='1'?'day':'night')
      const b=await page.locator('#frame').boundingBox()
      const x=b.x+b.width*(onReceiver?791/1280:.2),y=b.y+b.height*(onReceiver?507/900:.23)
      if(mobile)await page.touchscreen.tap(x,y)
      else await page.mouse.click(x,y)
      await page.waitForSelector('#item:not([hidden])')
      const selected=await page.locator('#partno').textContent()
      if(onReceiver){
        const name=await page.locator('#partname').textContent()
        console.log('Selection',selected,name)
        assert.equal(selected,'#14978')
        assert.match(name,/弧面玻璃/)
      }else assert.equal(selected,'#00012')
      await shot('selection');await page.click('#closer')
      await page.click('#hideItem');await page.click('#slice')
      assert.match(await page.locator('#occlusion').textContent(),/1/)
      await page.locator('#near').focus();await page.keyboard.press('ArrowRight')
      await page.click('#reveal')
      assert.equal(await page.locator('#near').inputValue(),'0')
      await page.click('#closeCut');await page.click('#back');await page.click('#reset')
      if(mobile){
        const session=await context.newCDPSession(page)
        const send=(type,r)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:r?
          [{x:x-r,y,id:1},{x:x+r,y,id:2}]:[]})
        await send('touchStart',14);await send('touchMove',31);await send('touchEnd',0)
      }else{
        await page.mouse.move(x,y);await page.mouse.down()
        await page.mouse.move(x+84,y+49,{steps:3});await page.mouse.up();await page.mouse.wheel(0,-117)
      }
      await shot('moved')
      assert(await page.locator('#back').isEnabled())
      await page.click('#back')
      await camera('ZB');await page.click('#expand')
      await page.click('#clean')
      assert(await page.locator('#showUI').isVisible());await page.click('#showUI')
      await page.click('#settings');await page.click('#toggleStill');await settle('still')
      await page.click('#settings');await page.click('#toggleStill');await settle()
    }else if(run==='full'||run==='phone'){
      if(!await page.locator('#library').isVisible())await page.click('#toggle')
      if(await page.locator('#mini').isVisible()){
        await page.click('#every')
        const n=page.locator('#rail .go img')
        assert.equal(await n.count(),84)
        await page.waitForFunction(()=>Array.from(document.querySelectorAll('#rail .go img')).every(el=>el.naturalWidth===160))
        await shot('picker')
        await page.click('#mini');assert.equal(await n.count(),0)
        await page.click('#mini');assert.equal(await n.count(),84)
        await page.click('#rail [data-key="V"] .go')
        assert.equal(await page.locator('#cameraKey').textContent(),'V')
        await shot('V')
      }
      await camera('ZA');await shot('ZA')
      await camera('ZB');await shot('ZB')
      await page.click(phase==='1'?'#day':'#night')
      await settle();await shot('reverse')
      assert.equal(await page.locator('#cameraKey').textContent(),'ZB')
      const anchor=new URL(page.url()).hash
      if(anchor.endsWith('-ZB'))assert.equal(anchor,phase==='1'?'#D-ZB':'#N-ZB')
      stats.endCamera=anchor
    }
    if(run==='explore'||run==='full'||run==='phone'){
      async function rendered(mode){
        await page.waitForFunction(m=>document.querySelector('#view').dataset.surface===String(m),mode,{timeout:55000})
        assert(Number(await page.locator('#view').getAttribute('data-triangles'))>1000)
      }
      const position=async()=>await page.locator('#view').getAttribute('data-position')
      if(mobile){
        await page.click('#settings');await page.click('#stand')
      }else await page.click('#entry')
      await rendered(0)
      assert.equal(await page.locator('#cameraKey').textContent(),'ZK')
      assert.equal(await page.locator('#turn').getAttribute('aria-pressed'),'true')
      await shot('entered');stats.from=await position()
      await page.keyboard.down('w');await page.waitForTimeout(390);await page.keyboard.up('w')
      await page.waitForFunction(p=>document.querySelector('#view').dataset.position!==p,stats.from)
      stats.moved=await position()
      assert.equal(stats.from.split(',')[1],stats.moved.split(',')[1])
      await page.keyboard.press('q')
      await page.waitForFunction(p=>document.querySelector('#view').dataset.position!==p,stats.moved)
      assert(Number((await position()).split(',')[1])<Number(stats.from.split(',')[1]))
      await camera('B')
      if(mobile){
        await page.click('#settings');await page.selectOption('#surface','1')
      }else await page.click('#mode')
      await rendered(1);await shot('clay')
      await page.keyboard.press('m');await rendered(2);await shot('wire')
      await page.keyboard.press('m');await rendered(0);await shot('normal')
      assert(!fs.readFileSync(path.join(home,'clay.png')).equals(fs.readFileSync(path.join(home,'wire.png'))))
      assert(!fs.readFileSync(path.join(home,'normal.png')).equals(fs.readFileSync(path.join(home,'clay.png'))))
      stats.displays=3
    }
    stats.ok=true;assert.equal(stats.errors.length,0);assert.equal(stats.network.length,0)
    await context.close()
  }catch(e){stats.ok=false;throw e}
  finally{stats.elapsed_s=(Date.now()-testStart)/1000;log();await browser.close()}
}
runTest().then(()=>console.log('Passed',run,stats.pages.length,'local pages',stats.elapsed_s,'s'))
  .catch(e=>{console.error(e);console.error(stats.issues.slice(-4));process.exitCode=1})
