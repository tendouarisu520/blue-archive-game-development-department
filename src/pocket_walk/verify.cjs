/* Node 18+ static verification. No browser, GPU, renderer or external requests. */
'use strict'
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict')
const base=__dirname,dir=path.resolve(process.argv[2]||path.join(base,'tmp/sample'))
const htmlFile=path.join(dir,'GDD_Walk.html')
function readManifest(file){
  // JPEG previews can be large. Only retain bytes following the manifest marker.
  const begin=Buffer.from('<script id="manifest" type="application/json">')
  const end=Buffer.from('</script>')
  const fd=fs.openSync(file,'r'),buffer=Buffer.alloc(65536)
  let carry=Buffer.alloc(0),started=false
  const parts=[]
  try{
    while(true){
      const n=fs.readSync(fd,buffer,0,buffer.length,null)
      if(!n)break
      let part=Buffer.concat([carry,buffer.subarray(0,n)])
      if(!started){
        const j=part.indexOf(begin)
        if(j<0){carry=part.subarray(Math.max(0,part.length-begin.length+1));continue}
        part=part.subarray(j+begin.length)
        started=true
      }
      const j=part.indexOf(end)
      if(j>=0){parts.push(part.subarray(0,j));return JSON.parse(Buffer.concat(parts).toString())}
      carry=part.subarray(Math.max(0,part.length-end.length+1))
      parts.push(part.subarray(0,part.length-carry.length))
    }
  }finally{fs.closeSync(fd)}
  throw Error('Missing manifest')
}
const catalog=readManifest(htmlFile)
const script=key=>fs.readFileSync(path.join(base,key),'utf8')
const merged=['lens.js','data.js','stage.js','walk.js'].map(script).join('\n;\n')
new vm.Script('"use strict";\n'+merged)
const {Lens,WalkData}=new Function('window',script('lens.js')+'\n;'+script('data.js')+'\n;return {Lens,WalkData}')({})
const orig=process.argv[3]?JSON.parse(fs.readFileSync(process.argv[3],'utf8').replace(/^\uFEFF/,'')).cameras:null
const report={cameras:0,offscreen:[],points:0,source:0,screen:0,crop:0,float32:0,aim:0,pivot:0,wheel:0,
              periods:[],packets:catalog.pages.length,bytes:0}
function proj(v,p){
  const [x,y,z]=p
  return [0,1,2,3].map(i=>v[i]*x+v[i+4]*y+v[i+8]*z+v[i+12])
}
function pixel(m,p,w,h){
  const q=proj(m,p)
  return [(1+q[0]/q[3])*.5*w,(1-q[1]/q[3])*.5*h]
}
const delta=(a,b)=>Math.max(...a.map((q,i)=>Math.abs(q-b[i])))
const peak=(key,v)=>report[key]=Math.max(report[key],v)
for(const c of catalog.cameras){
  const [w,h]=c.frame
  if(c.gate[2]<0||c.gate[2]>w||c.gate[3]<0||c.gate[3]>h)report.offscreen.push(c.key)
  const cam=new Lens.Camera(c),m=cam.matrix(),s=cam.snapshot()
  assert(c.clip[0]>0&&c.clip[1]>c.clip[0])
  if(orig)assert(delta(orig[c.key].clip_m,c.clip)<.00001)
  if(catalog.previews){
    const seq=catalog.previews[c.key]
    assert.equal(seq.length,2)
    for(const src of seq){
      assert(src.startsWith('data:image/webp;base64,'))
      const raw=Buffer.from(src.split(',')[1],'base64')
      assert(raw.length>100&&raw.subarray(8,12).toString()==='WEBP')
    }
    if(c.key==='V'){
      assert(Math.abs(c.clip[0]-.052)<.000001)
      const shot=new Lens.Camera(c)
      shot.orbit(.005,.005)
      assert(shot.clips()[0]>=.051)
    }
  }
  report.cameras++
  for(const u of [.004,.2,.5,.82,.996])for(const v of [.01,.5,.98]){
    const p=cam.point(u,v)
    const uv=[u*w,v*h]
    peak('screen',delta(uv,pixel(m,p,w,h)))
    peak('float32',delta(uv,pixel(new Float32Array(m),new Float32Array(p),w,h)))
    peak('crop',delta([.5,.5],pixel(cam.matrix([u,v]),p,1,1)))
    if(orig){
      const a=orig[c.key]
      const [x,y,z]=a.gltfWorldToCamera.map(r=>r[0]*p[0]+r[1]*p[1]+r[2]*p[2]+r[3])
      peak('source',delta(uv,[a.cx-a.fx*x/z,a.cy+a.fy*y/z]))
    }
    cam.aim(p)
    peak('aim',delta([w*.5,h*.5],cam.project(p)))
    const pivot=cam.point()
    cam.orbit(.23,-.34)
    peak('pivot',delta(pivot,cam.point()))
    const target=cam.point(u,v)
    cam.zoom(.61,u,v)
    peak('wheel',delta(target,cam.point(u,v)))
    cam.restore(s)
    report.points++
  }
  cam.window(1.95)
  const extra=cam.point(.5,.5)
  peak('screen',delta([cam.w*.5,cam.h*.5],pixel(cam.matrix(),extra,cam.w,cam.h)))
  cam.window(0)
  assert.deepEqual(cam.snapshot(),s)
}
for(const name of ['pivot','wheel','screen','aim','crop'])assert(report[name]<.000005,name+' '+report[name])
assert(report.source<.001,'camera orientation error '+report.source)
assert(report.float32<.15,'32-bit camera error '+report.float32)
for(let i=0;i<2;i++){
  const plan=WalkData.plan(catalog,i,'auto',4096,false)
  let tris=0
  for(const b of catalog.frames[i]){
    assert.equal(catalog.views[b.i][0],'i')
    assert.equal(catalog.views[b.i][1],6*b.nt)
    assert.equal(catalog.views[b.p][0],'v')
    assert.equal(catalog.views[b.p][1],12*b.nv)
    assert.equal(b.runs.reduce((u,[id,n])=>{
      const part=catalog.parts[id]
      assert(part&&part.length===7&&n>0)
      return u+n
    },0),b.nt)
    tris+=b.nt
    if(b.uv)assert.equal(catalog.views[b.uv[0]][1],b.nv*(b.uv[2]===5123?4:8))
    if(b.colour)assert.equal(catalog.views[b.colour[0]][1],b.nv*8)
    if(b.tex)assert.equal(catalog.views[b.tex[0]][0],'p')
  }
  assert.equal(tris,catalog.stats[i].triangles)
  report.periods.push({triangles:tris,geometry:plan.geometry,texels:plan.pixels,scaled:plan.scaled})
}
for(const [key,n,expected]of catalog.pages){
  assert(/^[a-f0-9]{28}$/.test(key))
  const raw=fs.readFileSync(path.join(dir,'WalkData',key+'.js'),'ascii')
  const start='GW("'+key+'","'
  assert(raw.startsWith(start)&&raw.endsWith('");\n'))
  const bytes=WalkData.unpack(raw.slice(start.length,-4))
  assert.equal(bytes.length,n)
  assert.equal(WalkData.crc(bytes),expected)
  report.bytes+=n
}
console.log(JSON.stringify(report,null,2))
