/* A local script, never fetch(), is used for each short payload. Pages
   have no side effects beyond invoking their one active receiver. */
const WalkData=(()=>{
  const table=new Uint32Array(256)
  for(let i=0;i<table.length;i++){
    let x=i
    for(let k=0;k<8;k++)x=x&1?0xedb88320^(x>>>1):x>>>1
    table[i]=x>>>0
  }
  function crc(bytes){
    let x=-1
    for(let i=0;i<bytes.length;i++)x=table[(x^bytes[i])&255]^(x>>>8)
    return (x^-1)>>>0
  }
  function unpack(s){
    if(Uint8Array.fromBase64)return Uint8Array.fromBase64(s)
    const a=atob(s),result=new Uint8Array(a.length)
    for(let i=0;i<a.length;i++)result[i]=a.charCodeAt(i)
    return result
  }
  let waiting=null
  function accept(key,encoded){
    if(waiting&&waiting.key===key)waiting.done(encoded)
  }
  function request(row){
    const [key,size,check]=row
    if(!/^[a-f0-9]{28}$/.test(key))throw Error('无效的本地资源编号')
    return new Promise((resolve,reject)=>{
      if(waiting){reject(Error('本地读取顺序出错'));return}
      let finished=false
      const script=document.createElement('script')
      const stop=(error,bytes)=>{
        if(finished)return
        finished=true;waiting=null;clearTimeout(timer)
        script.onerror=script.onload=null;script.remove()
        if(error)reject(error);else resolve(bytes)
      }
      const timer=setTimeout(()=>stop(Error('本地资源读取超时')),20000)
      const fail=()=>stop(Error('请将 WalkData 文件夹放回网页旁边，然后重试。'))
      waiting={key,done(s){
        try{
          const bytes=unpack(s)
          if(bytes.length!==size||crc(bytes)!==check)throw Error('本地分片校验失败，请重新解压完整文件夹。')
          stop(null,bytes)
        }catch(e){stop(e)}
      }}
      script.src='WalkData/'+key+'.js'
      script.async=true
      script.onerror=fail
      script.onload=()=>{if(!finished)fail()}
      document.head.appendChild(script)
    })
  }
  class Store{
    constructor(data){this.data=data;this.cache=new Map();this.osBytes=0;this.readCount=0}
    async page(index){
      if(this.cache.has(index)){
        const page=this.cache.get(index)
        this.cache.delete(index);this.cache.set(index,page)
        return page
      }
      const bytes=await request(this.data.pages[index])
      this.cache.set(index,bytes);this.osBytes+=bytes.length;this.readCount++
      if(this.cache.size>4)this.cache.delete(this.cache.keys().next().value)
      return bytes
    }
    async load(id){
      const [,n,pieces]=this.data.views[id]
      let bytes=pieces.length===1?null:new Uint8Array(n)
      let put=0
      for(const [index,off,size]of pieces){
        const page=await this.page(index)
        if(off<0||size<1||off+size>page.length)throw Error('本地分片范围异常')
        const part=page.subarray(off,off+size)
        if(bytes)bytes.set(part,put);else bytes=part
        put+=size
      }
      if(put!==n)throw Error('本地分片不完整')
      return bytes
    }
    clear(){this.cache.clear()}
  }
  async function picture(bytes,w,h,small){
    const blob=new Blob([bytes],{type:'image/png'})
    const opt={premultiplyAlpha:'none',imageOrientation:'none',colorSpaceConversion:'none'}
    if(small)Object.assign(opt,{resizeWidth:w,resizeHeight:h,resizeQuality:'high'})
    let image
    if(typeof createImageBitmap==='function'){
      try{image=await createImageBitmap(blob,opt)}catch(e){image=null}
    }
    if(!image){
      const url=URL.createObjectURL(blob)
      image=new Image()
      try{image.src=url;await image.decode()}finally{URL.revokeObjectURL(url)}
    }
    if(image.width===w&&image.height===h)return image
    if(!small){if(image.close)image.close();throw Error('纹理尺寸不一致')}
    const temp=document.createElement('canvas')
    temp.width=w;temp.height=h
    const ctx=temp.getContext('2d')
    ctx.imageSmoothingQuality='high';ctx.drawImage(image,0,0,w,h)
    if(image.close)image.close()
    return temp
  }
  function plan(data,period,quality,maximum,mobile=false){
    const ids=new Set(),images=new Map()
    for(const b of data.frames[period]){
      ids.add(b.p);ids.add(b.i)
      if(b.uv)ids.add(b.uv[0])
      if(b.colour)ids.add(b.colour[0])
      if(b.tex){
        const [id,w,h,s,t]=b.tex
        if(!images.has(id))images.set(id,{id,w,h,s,t,ow:w,oh:h})
      }
    }
    const buffers=[...ids].sort((a,b)=>a-b)
    const queue=[...images.values()].sort((a,b)=>a.id-b.id)
    const maxPixels=(quality==='max'?Infinity:quality==='low'?112:mobile?245:1376)*1048576*3/16
    const geometry=buffers.reduce((n,id)=>n+data.views[id][1],0)
    let pixels=0
    for(const photo of queue){
      while(Math.max(photo.w,photo.h)>maximum){
        photo.w=Math.max(1,photo.w>>1);photo.h=Math.max(1,photo.h>>1)
      }
      pixels+=photo.w*photo.h
    }
    // Lossless masters remain in the pages. Only constrained modes may ask
    // for a coarser GPU allocation, always starting with the largest plate.
    while(pixels>maxPixels){
      const t=queue.reduce((a,b)=>a.w*a.h>b.w*b.h?a:b)
      if(Math.max(t.w,t.h)<=128)break
      pixels-=t.w*t.h;t.w=Math.max(1,t.w>>1);t.h=Math.max(1,t.h>>1)
      pixels+=t.w*t.h
    }
    for(const t of queue)t.small=t.w!==t.ow||t.h!==t.oh
    return {geometry,buffers,images:queue,pixels,scaled:queue.filter(q=>q.small).length}
  }
  return {Store,picture,plan,accept,crc,unpack}
})()
if(typeof window!=='undefined')window.GW=WalkData.accept
