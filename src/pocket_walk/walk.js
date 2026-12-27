(()=>{
  const $=id=>document.getElementById(id)
  const body=document.body
  const catalog=JSON.parse($('manifest').textContent)
  $('manifest').textContent=''
  const svg=k=>'<svg class="ico" aria-hidden="true"><use href="#i-'+k+'"/></svg>'
  for(const el of document.querySelectorAll('[data-icon]')){
    el.insertAdjacentHTML('afterbegin',svg(el.dataset.icon))
    if(el.getAttribute('aria-label'))el.title=el.getAttribute('aria-label')
  }
  const setIcon=(id,key)=>$(id).querySelector('use').setAttribute('href','#i-'+key)
  const pressed=(id,value)=>$(id).setAttribute('aria-pressed',String(value))
  const expanded=(id,value)=>$(id).setAttribute('aria-expanded',String(value))
  const on=(id,cb)=>$(id).addEventListener('click',cb)
  const cameras=new Map(catalog.cameras.map(d=>[d.key,d]))
  const favorites=new Set(),frames=catalog.cameras
  const cam=new Lens.Camera(cameras.get('A'))
  const layout=matchMedia('(max-width:1090px),(max-aspect-ratio:7/5)')
  const allOrder=frames.map(c=>c.key)
  const highlights=[
    ['部室全景',['A','ZA','ZB','Q','ZK']],
    ['游玩区',['B','C','D','G','XK','YV']],
    ['窗边与工作台',['J','K','L','O','E','N']],
    ['细看',['XA','XD','XS','YK','ZC','ZF','ZG']]
  ]
  let period=0,quality='auto',selected=null,turnHead=false,wide=false,library=false
  let stage=null,status='busy',wantedStill=false,queue=false,loading=false,generation=0
  let showFilm=!!catalog.previews
  let filter='chosen',order=[],touchedSlider=false,frameWidth=1,frameHeight=1
  const history=[],hidden=new Set(),pointers=new Map()
  let baseline=null,gesture=false,multiple=false,lastWheel=-1e4,lastPress=-1e4
  let redraw=0,soft=false,wheelTimer=0,toastTimer=0
  const photo={scale:1,x:0,y:0}
  const currentKey=()=>cam.definition.key
  const can3d=()=>status==='ready'&&!!stage&&stage.ready
  const hasCover=()=>!!$('cover'+period).getAttribute('src')
  const activeStill=()=>status==='still'
  const popup=(id,open)=>{$(id).hidden=!open;expanded(id==='options'?'settings':'slice',open)}
  const dismiss=()=>{popup('options',false);popup('cut',false)}
  const closeMobile=()=>{if(layout.matches)openLibrary(false)}
  const format=n=>n.toLocaleString('zh-Hans')
  const clean=()=>body.classList.contains('clean')
  function toast(text){
    clearTimeout(toastTimer)
    $('transient').textContent=text;$('transient').hidden=false
    toastTimer=setTimeout(()=>$('transient').hidden=true,2150)
  }
  function openLibrary(show){
    library=!!show&&!activeStill();body.classList.toggle('libraryOpen',library)
    expanded('toggle',library);dismiss()
    if(library)revealCurrent()
    layoutFrame()
  }
  function cleanView(){
    dismiss();closeMobile()
    body.classList.toggle('clean')
    layoutFrame()
  }
  const styles=['材质','白模','网格']
  let modelStyle=0
  function changeStyle(n){
    modelStyle=n
    $('surface').value=String(n)
    $('mode').querySelector('span').textContent=styles[n]
    $('mode').title=styles[n]+' · 切换材质、白模与三角网格 (M)'
    $('mode').setAttribute('aria-label',$('mode').title)
    pressed('mode',n!==0)
    if(can3d()){stage.style=n;paint(false)}
  }
  on('mode',()=>changeStyle((modelStyle+1)%3))
  $('surface').addEventListener('change',e=>{changeStyle(+e.target.value);dismiss()})
  function setPeriod(n,sync=false){
    if(sync)saveLink(n)
    if(n!==period&&catalog.previews){
      for(const img of $('rail').querySelectorAll('img[data-key]')){
        img.src=catalog.previews[img.dataset.key][n]
      }
    }
    period=n;body.dataset.period=String(n)
    pressed('day',n===0);pressed('night',n===1)
    paintPlan()
    request()
  }
  function setState(state){
    status=state;body.dataset.state=state
    if(state==='still')openLibrary(false)
    $('notice').hidden=true
    $('item').hidden=!(can3d()&&selected)
    $('marker').hidden=true
    for(const k of ['reset','turn','slice','expand','save','mode','surface','stand','entry'])$(k).disabled=state!=='ready'
    $('toggleStill').hidden=!hasCover()&&state!=='still'
    $('toggleStill').lastChild.textContent=state==='still'?'返回三维漫游':'切换到静帧浏览'
    $('quality').disabled=state==='busy'
    $('back').disabled=state!=='ready'||!history.length
    $('previous').disabled=$('next').disabled=order.length<2
  }
  function showError(error){
    console.warn('Walk',error)
    wantedStill=true;setState('still')
    if(stage&&!stage.gl.isContextLost())stage.close()
    stage=null
    $('technical').textContent='当前使用静帧，可以平移和放大。'
    $('titleNote').textContent=hasCover()?'当前显示原机位静帧':'暂时无法显示此机位'
    $('reason').textContent=(error.message||String(error)).slice(0,154)
    $('notice').hidden=false
    fitStill()
  }
  function request(){
    generation++;queue=true
    if(!loading)run()
  }
  async function run(){
    loading=true
    try{
      while(queue){
        queue=false
        const token=generation,mode=period,q=quality
        dismiss()
        if(wantedStill){
          if(stage){stage.close();stage=null}
          if(!hasCover()){showError(Error('本时段未附静帧，请重试三维视图。'));continue}
          setState('still')
          $('technical').textContent='静帧可拖动、缩放。切回三维可继续上次的观察位置。'
          fitStill();continue
        }
        setState('busy');fitStill();progress(0,1)
        try{
          if(!stage)stage=new WalkStage($('view'),catalog)
          const drawn=await stage.load(mode,q,progress,()=>token!==generation)
          if(!drawn||token!==generation)continue
          stage.style=modelStyle;stage.spans(hidden);setState('ready');layoutFrame();update()
          if(redraw){cancelAnimationFrame(redraw);redraw=0}
          render(false)
        }catch(e){
          if(generation===token)showError(e)
        }
      }
    }finally{loading=false}
  }
  function progress(done,total){
    const p=total?Math.round(done*100/total):100
    $('loadword').textContent=catalog.study?'载入局部试样':period===0?'载入午后部室':'载入深夜部室'
    $('percent').textContent=p+'%';$('bar').style.width=p+'%'
  }
  function request3d(){
    wantedStill=false;request()
  }
  $('view').addEventListener('webglcontextlost',e=>{
    e.preventDefault();generation++;stage=null
    showError(Error('图形环境已中断，可尝试轻量画质。'))
  })
  $('view').addEventListener('webglcontextrestored',()=>{
    if(activeStill())$('reason').textContent='图形环境已恢复，可以重试三维视图。'
  })
  function layoutFrame(){
    const rect=$('matte').getBoundingClientRect()
    if(rect.width<2||rect.height<2)return
    const live=can3d()
    const frame=(live?cam.definition:cameras.get('A')).frame
    const maxed=wide&&live
    const pad=maxed||clean()||rect.width<670||rect.height<460?0:24
    const s=Math.min((rect.width-pad)/frame[0],(rect.height-pad)/frame[1])
    frameWidth=maxed?rect.width:frame[0]*s
    frameHeight=maxed?rect.height:frame[1]*s
    $('frame').style.width=frameWidth+'px';$('frame').style.height=frameHeight+'px'
    cam.window(maxed?frameWidth/frameHeight:0)
    if(live){
      try{stage.size(frameWidth,frameHeight,window.devicePixelRatio||1);paint(false)}
      catch(e){showError(e)}
    }else showPhoto()
  }
  function updateTech(){
    if(!can3d()||!stage.stats)return
    const s=stage.stats,g=stage.plan
    const qualityText=g.scaled?g.scaled+' 张纹理以较小尺寸显示':'使用原始纹理'
    const aa=s.samples?s.samples+'× 抗锯齿':'单采样'
    $('technical').textContent=s.width+' × '+s.height+'　'+aa+'　'+s.aniso+'× 各向异性。'+qualityText+'。'
  }
  function render(lite){
    if(!can3d())return
    try{
      stage.render(cam,lite)
      if(!lite)canvasNote()
      if(selected){
        const [u,v,d]=cam.project(selected.point)
        const visible=d>cam.clips()[0]&&u>0&&v>0&&u<cam.w&&v<cam.h
        $('marker').hidden=!visible
        if(visible){
          $('marker').style.left=(100*u/cam.w)+'%'
          $('marker').style.top=(100*v/cam.h)+'%'
        }
      }else $('marker').hidden=true
      if(!lite)updateTech()
    }catch(e){showError(e)}
    needle()
  }
  function canvasNote(){
    if(stage&&stage.stats){
      const a=stage.stats
      $('view').setAttribute('aria-label',styles[modelStyle]+' · '+cam.definition.title+'。拖动查看，点选聚焦，WASD 移动。')
      $('view').dataset.triangles=a.countTris
      $('view').dataset.surface=modelStyle
      $('view').dataset.position=cam.eye.map(x=>x.toFixed(5)).join(',')
    }
  }
  function paint(lite){
    soft=!!lite
    if(!redraw)redraw=requestAnimationFrame(()=>{redraw=0;render(soft)})
  }
  function showPhoto(){
    photo.x=Lens.clamp(photo.x,-frameWidth*(photo.scale-1)/2,frameWidth*(photo.scale-1)/2)
    photo.y=Lens.clamp(photo.y,-frameHeight*(photo.scale-1)/2,frameHeight*(photo.scale-1)/2)
    $('cover'+period).style.transform='translate('+photo.x+'px,'+photo.y+'px) scale('+photo.scale+')'
    $('smaller').disabled=photo.scale<=1;$('larger').disabled=photo.scale>=8
  }
  function fitStill(){
    Object.assign(photo,{scale:1,x:0,y:0});layoutFrame();showPhoto()
  }
  function photoZoom(k,u=.5,v=.5){
    const ratio=Lens.clamp(photo.scale*k,1,8)/photo.scale
    photo.x=photo.x*ratio+(1-ratio)*(u-.5)*frameWidth
    photo.y=photo.y*ratio+(1-ratio)*(v-.5)*frameHeight
    photo.scale*=ratio;showPhoto()
  }
  function paintPlan(){
    const el=$('floor'),ctx=el.getContext('2d')
    if(!ctx)return
    ctx.clearRect(0,0,512,288)
    ctx.fillStyle=getComputedStyle(body).getPropertyValue('--low')
    for(let i=0;i<catalog.locator.length;i++){
      ctx.globalAlpha=i ? .8 : .52
      for(const p of catalog.locator[i])ctx.fillRect((p%512)-.45,Math.floor(p/512)-.45,2.2,2.2)
    }
    ctx.globalAlpha=1;needle()
  }
  function needle(){
    const p=cam.eye,d=cam.ray(),z=p[2]*80,x=p[0]*80
    const angle=Math.atan2(d[0],d[2])*180/Math.PI
    $('aim').setAttribute('transform','translate('+Lens.clamp(z,10,502)+' '+Lens.clamp(x,10,278)+') rotate('+angle+')')
    $('mapkey').textContent=(z<0||x<0||z>512||x>288)?'视点在室外':'视点与朝向'
  }
  function remember(){
    history.push({pose:cam.snapshot(),hidden:Array.from(hidden),wide,turnHead})
    if(history.length>84)history.shift()
    $('back').disabled=false
  }
  function undo(){
    const row=history.pop()
    if(!row)return
    cam.restore(row.pose);wide=row.wide;turnHead=row.turnHead;selected=null
    saveLink()
    hidden.clear();for(const id of row.hidden)hidden.add(id)
    if(stage)stage.spans(hidden)
    update();layoutFrame();revealCurrent()
  }
  function clearOcclusion(){
    hidden.clear();cam.cut=0
    if(stage)stage.spans(hidden)
  }
  function update(){
    $('cameraKey').textContent=currentKey()
    $('cameraTitle').textContent=cam.definition.title
    $('current').title=cam.definition.title+(cam.moved?' · 自由观察':' · 原机位')
    $('back').disabled=!history.length||!can3d()
    $('near').value=String(Math.round(100*cam.cut))
    $('cutvalue').textContent=cam.cut?Math.round(100*cam.cut)+'%':'关闭'
    $('occlusion').textContent=hidden.size?'已隐去 '+hidden.size+' 个部件。':'点选一件物品后，可将它单独隐去。'
    $('slice').classList.toggle('modified',!!cam.cut||!!hidden.size)
    $('reveal').disabled=!cam.cut&&!hidden.size
    pressed('turn',turnHead);setIcon('turn',turnHead?'look':'orbit')
    $('turn').querySelector('span').textContent=turnHead?'环顾':'环绕'
    $('turn').title=turnHead?'原地环顾，点击改为环绕目标':'环绕目标，点击改为原地环顾'
    $('turn').setAttribute('aria-label',$('turn').title)
    pressed('expand',wide);$('expand').title=wide?'恢复原画幅':'延展至窗口'
    $('expand').setAttribute('aria-label',$('expand').title)
    $('item').hidden=!(selected&&can3d())
    if(selected){
      $('partname').textContent=selected.obj.name
      $('partno').textContent=selected.obj.id<0?'WINDOW':'#'+String(selected.obj.id).padStart(5,'0')
    }
    for(const row of $('rail').querySelectorAll('.row')){
      const active=row.dataset.key===currentKey()
      row.classList.toggle('current',active)
      row.querySelector('.go').setAttribute('aria-current',String(active))
    }
    $('marker').hidden=!selected
    needle();paint(false)
  }
  function switchCamera(key,push=true){
    if(!cameras.has(key))return
    stopMotion()
    if(push)remember()
    cam.load(cameras.get(key));wide=false;turnHead=false;selected=null;clearOcclusion()
    if(push)saveLink()
    dismiss();closeMobile();update();layoutFrame();revealCurrent()
  }
  function revealCurrent(){
    const current=$('rail').querySelector('.current')
    if(current&&library)current.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  function cycle(direction){
    const keys=order.length?order:allOrder
    const i=keys.indexOf(currentKey())
    switchCamera(keys[i<0?(direction>0?0:keys.length-1):(i+direction+keys.length)%keys.length])
  }
  function rebuildList(){
    const s=$('search').value.trim().toLowerCase()
    let groups
    if(s)groups=[['搜索结果',frames.filter(c=>(c.key+' '+c.title).toLowerCase().includes(s)).map(c=>c.key)]]
    else if(filter==='marks')groups=[['本次收藏',[...favorites]]]
    else if(filter==='chosen')groups=highlights
    else groups=[['近景与全景',allOrder.filter(k=>k.length<2)],
                 ['设备细节',allOrder.filter(k=>k.length>1&&k[0]==='X')],
                 ['室内光景',allOrder.filter(k=>k.length>1&&k[0]==='Y')],
                 ['反向观察',allOrder.filter(k=>k.length>1&&k[0]==='Z')]]
    const node=$('rail')
    node.classList.toggle('preview',showFilm)
    node.replaceChildren();order=[]
    for(const [title,keys]of groups){
      const list=keys.filter(k=>cameras.has(k))
      if(!list.length)continue
      const group=document.createElement('div')
      group.className='railgroup';group.textContent=title;node.appendChild(group)
      for(const key of list){
        const d=cameras.get(key),row=document.createElement('div')
        order.push(key)
        row.className='row';row.dataset.key=key
        const go=document.createElement('button'),pin=document.createElement('button')
        go.className='go';pin.className='pin'
        go.innerHTML='<strong></strong><span></span>'
        go.querySelector('strong').textContent=key;go.querySelector('span').textContent=d.title
        if(showFilm){
          const img=document.createElement('img')
          img.dataset.key=key;img.alt='';img.decoding='async';img.draggable=false
          img.src=catalog.previews[key][period]
          go.prepend(img)
        }
        go.title=key+' · '+d.title
        go.addEventListener('click',()=>switchCamera(key))
        pin.innerHTML=svg('pin')
        const refresh=()=>{
          const fav=favorites.has(key)
          pin.setAttribute('aria-pressed',String(fav))
          pin.title=(fav?'取消收藏':'收藏')+' '+key+' · '+d.title
          pin.setAttribute('aria-label',pin.title)
        }
        refresh()
        pin.addEventListener('click',()=>{
          if(favorites.has(key))favorites.delete(key);else favorites.add(key)
          if(filter==='marks')rebuildList();else refresh()
        })
        row.append(go,pin);node.appendChild(row)
      }
    }
    if(!order.length){
      const tip=document.createElement('p');tip.className='empty'
      tip.textContent=s?'没有匹配的机位。试试名称中的一两个字。':'点击机位旁的书签，把想回看的视角放在这里。'
      node.appendChild(tip)
    }
    for(const id of ['chosen','every','marks'])pressed(id,id===filter&&!s)
    $('count').textContent=order.length+' / '+frames.length
    $('previous').disabled=$('next').disabled=order.length===1
    node.scrollTop=0;update()
  }
  function pick(u,v,closer=false){
    if(!can3d())return
    try{
      const hit=stage.pick(cam,u,v,$('glass').checked)
      if(!hit){selected=null;update();return}
      remember();selected=hit;cam.aim(hit.point)
      if(closer)cam.focus(hit.point,cam.distance,hit.obj.box)
      update()
    }catch(e){showError(e)}
  }
  function enter(){
    if(!selected)return
    remember()
    cam.aim(selected.point);cam.focus(selected.point,cam.distance,selected.obj.box)
    update()
  }
  function unselect(){selected=null;$('item').hidden=true;$('marker').hidden=true}
  function save(){
    if(!can3d())return
    render(false)
    $('view').toBlob(blob=>{
      if(!blob){toast('暂时无法保存此视图');return}
      const a=document.createElement('a'),url=URL.createObjectURL(blob)
      a.href=url;a.download='GDD_Walk_'+(period?'Night':'Day')+'_'+currentKey()+'.png'
      document.body.appendChild(a);a.click();a.remove()
      setTimeout(()=>URL.revokeObjectURL(url),10000)
    },'image/png')
  }
  function point(e){
    const b=$('frame').getBoundingClientRect()
    return {x:e.clientX,y:e.clientY,u:(e.clientX-b.left)/b.width,v:(e.clientY-b.top)/b.height}
  }
  function pair(){
    const [a,b]=pointers.values()
    return {u:(a.u+b.u)*.5,v:(a.v+b.v)*.5,w:Math.max(2,Math.hypot(a.x-b.x,a.y-b.y))}
  }
  const frame=$('frame')
  frame.addEventListener('contextmenu',e=>e.preventDefault())
  frame.addEventListener('pointerdown',e=>{
    if(status==='busy'||pointers.size>1)return
    dismiss();e.preventDefault()
    if(e.pointerType==='mouse'&&can3d())$('view').focus({preventScroll:true})
    const p=point(e)
    if(!pointers.size){gesture=false;multiple=false;baseline=p}
    else multiple=true
    pointers.set(e.pointerId,p)
    frame.setPointerCapture(e.pointerId)
  })
  frame.addEventListener('pointermove',e=>{
    if(!pointers.has(e.pointerId))return
    const two=pointers.size===2
    const before=two?pair():pointers.get(e.pointerId),p=point(e)
    if(!gesture&&!two&&!multiple&&Math.hypot(p.x-baseline.x,p.y-baseline.y)<4)return
    pointers.set(e.pointerId,p)
    const after=two?pair():p,dx=after.u-before.u,dy=after.v-before.v
    if(!gesture){
      if(can3d())remember()
      gesture=true
    }
    if(activeStill()){
      photo.x+=dx*frameWidth;photo.y+=dy*frameHeight
      if(two)photoZoom(after.w/before.w,after.u,after.v);else showPhoto()
      return
    }
    if(!can3d())return
    if(two||e.buttons===2||e.buttons===4||e.shiftKey||e.ctrlKey){
      cam.pan(dx,dy);unselect()
      if(two)cam.zoom(before.w/after.w,after.u,after.v)
    }else{
      const speed=.98*Math.min(3.4,Math.max(.34,cam.w/cam.fx))
      const factor=turnHead?1:-1
      cam.orbit(factor*dx*speed,factor*dy*speed*cam.h/cam.w,turnHead)
      if(turnHead)unselect()
    }
    paint(true)
  })
  function release(e){
    if(!pointers.has(e.pointerId))return
    const p=point(e)
    pointers.delete(e.pointerId)
    if(!pointers.size){
      if(!gesture&&!multiple&&e.type==='pointerup'&&e.button===0&&p.u>=0&&p.u<=1&&p.v>=0&&p.v<=1){
        if(can3d())pick(p.u,p.v)
        else if(activeStill()&&performance.now()-lastPress<300)photoZoom(photo.scale>1 ? .01 : 2,p.u,p.v)
        lastPress=performance.now()
      }
      if(can3d())update()
    }
  }
  for(const name of ['pointerup','pointercancel','lostpointercapture'])frame.addEventListener(name,release)
  frame.addEventListener('wheel',e=>{
    e.preventDefault()
    const p=point(e),unit=e.deltaMode===1?16:e.deltaMode===2?360:1
    const f=Math.exp(Lens.clamp(e.deltaY*unit*(e.ctrlKey ? .008 : .0014),-.48,.48))
    if(activeStill()){photoZoom(1/f,p.u,p.v);return}
    if(!can3d())return
    const now=performance.now()
    if(now-lastWheel>320)remember()
    lastWheel=now
    cam.zoom(f,p.u,p.v);unselect();paint(true)
    clearTimeout(wheelTimer);wheelTimer=setTimeout(update,125)
  },{passive:false})
  on('toggle',()=>openLibrary(!library))
  on('closeLib',()=>openLibrary(false));on('scrim',()=>openLibrary(false))
  on('current',()=>openLibrary(true))
  on('day',()=>{if(period)setPeriod(0,true)})
  on('night',()=>{if(!period&&catalog.dual)setPeriod(1,true)})
  on('settings',()=>{const open=$('options').hidden;dismiss();popup('options',open);updateTech()})
  on('closeOptions',dismiss);on('closeCut',dismiss)
  on('toggleStill',()=>{wantedStill=!activeStill();request()})
  on('retry',request3d);on('dismiss',()=>{$('notice').hidden=true})
  on('smaller',()=>photoZoom(1/1.35));on('larger',()=>photoZoom(1.35));on('stillFit',fitStill)
  on('slice',()=>{const open=$('cut').hidden;dismiss();popup('cut',open)})
  on('turn',()=>{turnHead=!turnHead;update();toast(turnHead?'原地环顾':'环绕当前焦点')})
  on('expand',()=>{remember();wide=!wide;update();layoutFrame();toast(wide?'已延展画幅':'已恢复原画幅')})
  on('save',save);on('back',undo)
  on('reset',()=>switchCamera(currentKey()))
  on('previous',()=>cycle(-1));on('next',()=>cycle(1))
  on('closer',enter);on('cancelItem',unselect)
  on('hideItem',()=>{
    if(!selected||!can3d())return
    remember();hidden.add(selected.obj.id);stage.spans(hidden)
    selected=null;update();toast('已隐去，可在遮挡菜单恢复')
  })
  on('reveal',()=>{remember();clearOcclusion();update()})
  $('near').addEventListener('input',()=>{
    if(!touchedSlider){remember();touchedSlider=true}
    cam.cut=Number($('near').value)/100;unselect();update();paint(true)
  })
  $('near').addEventListener('change',()=>{touchedSlider=false;paint(false)})
  $('quality').addEventListener('change',()=>{quality=$('quality').value;request3d()})
  for(const id of ['chosen','every','marks'])on(id,()=>{
    filter=id;$('search').value='';rebuildList();revealCurrent()
  })
  $('search').addEventListener('input',rebuildList)
  $('search').addEventListener('keydown',e=>{
    if(e.key==='Enter'&&order.length){switchCamera(order[0]);$('search').blur()}
    if(e.key==='Escape'){$('search').value='';rebuildList();$('search').blur();e.stopPropagation()}
  })
  for(const id of ['help','help2'])on(id,()=>{dismiss();$('guide').showModal()})
  on('closeGuide',()=>$('guide').close())
  $('guide').addEventListener('click',e=>{
    if(e.target!==$('guide'))return
    const r=$('guide').getBoundingClientRect()
    if(e.clientX<r.left||e.clientY<r.top||e.clientX>r.right||e.clientY>r.bottom)$('guide').close()
  })
  for(const id of ['clean','showUI'])on(id,cleanView)
  async function fullscreen(){
    dismiss()
    try{
      if(document.fullscreenElement)await document.exitFullscreen()
      else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen()
      else cleanView()
    }catch(e){if(!clean())cleanView()}
  }
  for(const id of ['full','full2'])on(id,fullscreen)
  document.addEventListener('fullscreenchange',()=>{
    const active=!!document.fullscreenElement
    $('full').setAttribute('aria-label',active?'退出全屏':'全屏')
    $('full').title=$('full').getAttribute('aria-label')
    $('full2').lastChild.textContent=active?'退出全屏':'全屏查看'
    setIcon('full',active?'restore':'full');layoutFrame()
  })
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest('.flyout,#settings,#slice'))dismiss()
  },true)
  // One undo step per key chord. Distance is measured in metres and
  // integrated from elapsed time, independent of the OS key repeat speed.
  const held=new Set()
  let glideFrame=0,lastTick=0,runningFast=false
  function stopMotion(){
    if(!held.size&&!glideFrame)return
    held.clear();cancelAnimationFrame(glideFrame);glideFrame=0
    if(can3d())update()
  }
  function moveFrame(t){
    glideFrame=0
    if(!can3d()||!held.size||$('guide').open||document.hidden){stopMotion();return}
    const pressed=k=>held.has(k)?1:0
    const dx=pressed('d')-pressed('a'),dz=pressed('w')-pressed('s'),dy=pressed('e')-pressed('q')
    const dt=Lens.clamp((t-lastTick)*.001,0,.075)
    lastTick=t
    const size=Math.hypot(dx,dy,dz)
    if(size){
      cam.walk(dx/size,dz/size,dy/size,dt*(runningFast?1.83:.83))
      render(true)
    }
    glideFrame=requestAnimationFrame(moveFrame)
  }
  function stand(){
    if(!can3d())return
    switchCamera('ZK')
    turnHead=true;wide=true
    update();layoutFrame()
    toast('入口处 · 拖动环顾，WASD 移动，Q E 升降')
  }
  on('stand',stand)
  on('entry',stand)
  window.addEventListener('blur',stopMotion)
  document.addEventListener('visibilitychange',stopMotion)
  document.addEventListener('keyup',e=>{
    if(e.key==='Shift')runningFast=false
    const k=e.code&&/^Key[WASDQE]$/.test(e.code)?e.code.slice(-1).toLowerCase():e.key.toLowerCase()
    if(held.delete(k)&&!held.size)stopMotion()
  })
  document.addEventListener('keydown',e=>{
    if($('guide').open||e.altKey||e.ctrlKey||e.metaKey)return
    if(e.target.matches('input,select,textarea'))return
    const key=e.key.toLowerCase()
    if(key==='escape'){
      if(clean())cleanView()
      else if(!$('options').hidden||!$('cut').hidden)dismiss()
      else if(selected)unselect()
      else closeMobile()
      return
    }
    if(key==='h'){cleanView();return}
    if(key==='f'){fullscreen();return}
    if(key==='1'&&period)setPeriod(0,true)
    if(key==='2'&&!period&&catalog.dual)setPeriod(1,true)
    if(!can3d())return
    if(key==='m'&&!e.repeat){changeStyle((modelStyle+1)%3);return}
    if(key==='g'&&!e.repeat){stand();return}
    if(key==='arrowright'||key==='arrowleft'){cycle(key==='arrowright'?1:-1);e.preventDefault();return}
    if(key==='r'){switchCamera(e.shiftKey?'A':currentKey());return}
    if(key==='backspace'){e.preventDefault();undo();return}
    runningFast=e.shiftKey
    const code=e.code&&/^Key[WASDQE]$/.test(e.code)?e.code.slice(-1).toLowerCase():key
    if(/^[wasdqe]$/.test(code)){
      e.preventDefault()
      if(held.has(code)||e.repeat)return
      if(!held.size){remember();unselect();turnHead=true;update()}
      held.add(code)
      if(!glideFrame){
        lastTick=performance.now()-30
        moveFrame(performance.now())
      }
    }
  })
  if(catalog.study){
    $('typeTag').textContent='局部校样'
    $('day').querySelector('span').textContent='校样甲'
    $('night').querySelector('span').textContent='校样乙'
  }
  if(!catalog.dual)$('night').disabled=true
  $('total').textContent=format(catalog.stats[0].objects)+' 件'
  layout.addEventListener('change',()=>openLibrary(!layout.matches))
  window.addEventListener('resize',layoutFrame)
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(layoutFrame).observe($('matte'))
  const parseLink=()=>{
    const parts=/^#([DN])(?:-([A-Z]{1,2}))?$/.exec(location.hash.toUpperCase())
    return {time:parts&&parts[1]==='N'&&catalog.dual?1:0,key:parts&&cameras.has(parts[2])?parts[2]:'A'}
  }
  function saveLink(n=period){
    const key=currentKey()
    const mark=(n?'#N':'#D')+(key==='A'?'':'-'+key)
    if(location.hash===mark)return
    try{window.history.replaceState(null,'',mark)}catch(e){/* Some browsers protect local URLs. */}
  }
  window.addEventListener('hashchange',()=>{
    const loc=parseLink()
    if(loc.key!==currentKey())switchCamera(loc.key,false)
    if(loc.time!==period)setPeriod(loc.time)
  })
  if(catalog.previews){
    $('mini').hidden=false
    pressed('mini',true)
    on('mini',()=>{
      showFilm=!showFilm
      pressed('mini',showFilm);rebuildList();revealCurrent()
    })
  }
  const first=parseLink()
  changeStyle(0)
  if(first.key!=='A'){
    cam.load(cameras.get(first.key))
    if(!highlights.some(g=>g[1].includes(first.key)))filter='every'
  }
  period=first.time
  rebuildList();openLibrary(!layout.matches);setPeriod(first.time)
})()


