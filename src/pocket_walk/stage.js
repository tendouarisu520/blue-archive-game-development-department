/* Single-pass unlit material evaluation. Vertex attributes arrive in
   scene-linear space. PNGs are sampled with hardware sRGB decoding and
   filtered mip levels, then composited into an sRGB render target. */
const WalkStage=(()=>{
  const VS='#version 300 es\n'+String.raw`
    precision highp float;
    layout(location=0) in vec3 position;
    layout(location=1) in vec2 uv;
    layout(location=2) in vec4 shade;
    uniform mat4 mvp;
    centroid out vec2 st;
    centroid out vec4 pigment;
    out vec3 positionW;
    void main(){gl_Position=mvp*vec4(position,1.);st=uv;pigment=shade;positionW=position;}
  `
  const FS='#version 300 es\n'+String.raw`
    precision highp float;
    precision highp int;
    precision highp sampler2D;
    centroid in vec2 st;
    centroid in vec4 pigment;
    in vec3 positionW;
    uniform int style;
    uniform vec3 eye;
    uniform sampler2D plate;
    uniform vec4 base;
    uniform int mode;
    uniform float cutoff;
    uniform bool textured;
    #ifdef PICKING
      uniform uint label;
      layout(location=0) out uvec4 result;
    #else
      out vec4 result;
    #endif
    void main(){
      vec4 c=base*pigment;
      if(textured)c*=texture(plate,st);
      if(mode==2&&c.a<cutoff)discard;
      if(mode==1&&c.a<=.0001)discard;
      // Monotone camera-axis depth with a two-metre knee. This keeps
      // sub-millimetre decals distinct even at the shifted long views.
      gl_FragDepth=.5/(gl_FragCoord.w+.5);
      #ifdef PICKING
        result=uvec4(label,floatBitsToUint(1./gl_FragCoord.w),0u,1u);
      #else
        if(style!=0){
          // Faceted study made from the real projected triangle. Keep the
          // transparent films and the alpha cuts of labels and textiles.
          vec3 normal=cross(dFdx(positionW),dFdy(positionW));
          normal*=inversesqrt(max(1.e-25,dot(normal,normal)));
          vec3 towards=normalize(eye-positionW);
          if(dot(normal,towards)<0.)normal=-normal;
          vec3 light=normalize(.59*towards+vec3(-.49,.92,-.21));
          float sun=dot(normal,light);
          float hemi=.49+.5*normal.y;
          float rim=pow(1.-clamp(dot(normal,towards),0.,1.),3.);
          float shade=.15+.17*hemi+.42*max(sun,0.)+.048*sun;
          vec3 paper=vec3(.86,.89,.90)*shade+rim*vec3(.088,.114,.13);
          c.rgb=style==1?paper:mix(paper,c.rgb,.42);
        }
        result=vec4(c.rgb,mode==1?c.a:1.);
      #endif
    }
  `
  const EDGE_V='#version 300 es\n'+String.raw`
    precision highp float;
    layout(location=0) in vec3 position;
    uniform mat4 mvp;
    void main(){gl_Position=mvp*vec4(position,1.);}
  `
  const EDGE_F='#version 300 es\n'+String.raw`
    precision highp float;
    out vec4 result;
    void main(){
      gl_FragDepth=max(.5/(gl_FragCoord.w+.5)-.00005,0.);
      result=vec4(.011,.054,.080,.67);
    }
  `
  const PASS_V='#version 300 es\n'+String.raw`
    out vec2 st;
    void main(){
      vec2 p=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
      st=p;
      gl_Position=vec4(p*2.-1.,0.,1.);
    }
  `
  const PASS_F='#version 300 es\n'+String.raw`
    precision highp float;
    precision highp sampler2D;
    in vec2 st;
    uniform sampler2D plate;
    uniform vec2 area;
    out vec4 pixel;
    vec3 toDisplay(vec3 v){
      return mix(1.055*pow(max(v,vec3(0.)),vec3(1./2.4))-.055,12.92*v,
                 lessThanEqual(v,vec3(.0031308)));
    }
    void main(){
      vec2 halfTexel=.5/vec2(textureSize(plate,0));
      vec2 at=clamp(st*area,halfTexel,area-halfTexel);
      pixel=vec4(toDisplay(texture(plate,at).rgb),1.);
    }
  `
  function program(gl,v,f,keys){
    const p=gl.createProgram()
    for(const [kind,text]of [[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]]){
      const s=gl.createShader(kind)
      gl.shaderSource(s,text);gl.compileShader(s)
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){
        const log=gl.getShaderInfoLog(s)
        gl.deleteShader(s);gl.deleteProgram(p);throw Error('着色器未通过本机编译。'+log)
      }
      gl.attachShader(p,s);gl.deleteShader(s)
    }
    gl.linkProgram(p)
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error('着色器连接失败。'+gl.getProgramInfoLog(p))
    const out={p}
    for(const k of keys.split(' '))out[k]=gl.getUniformLocation(p,k)
    return out
  }
  function valid(gl){
    const code=gl.getError()
    if(code!==gl.NO_ERROR)throw Error(code===gl.OUT_OF_MEMORY?'图形内存不足，请改用轻量画质。':'图形设备返回错误 '+code)
  }
  function ready(gl){
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
      throw Error('图形设备无法创建颜色缓存。')
  }
  function samples(gl){
    const a=gl.getInternalformatParameter(gl.RENDERBUFFER,gl.SRGB8_ALPHA8,gl.SAMPLES)||[]
    const b=gl.getInternalformatParameter(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,gl.SAMPLES)||[]
    return [4,2].find(k=>a.includes(k)&&b.includes(k))||0
  }
  function attachment(gl,place,type,w,h,count){
    const rb=gl.createRenderbuffer()
    gl.bindRenderbuffer(gl.RENDERBUFFER,rb)
    if(count)gl.renderbufferStorageMultisample(gl.RENDERBUFFER,count,type,w,h)
    else gl.renderbufferStorage(gl.RENDERBUFFER,type,w,h)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,place,gl.RENDERBUFFER,rb)
    return rb
  }
  function target(gl,w,h,count){
    const surface=gl.createFramebuffer(),tex=gl.createTexture()
    const multi=count?gl.createFramebuffer():surface
    let z=null,c=null
    const destroy=()=>{
      gl.deleteFramebuffer(surface);gl.deleteTexture(tex)
      if(count)gl.deleteFramebuffer(multi)
      if(c)gl.deleteRenderbuffer(c)
      if(z)gl.deleteRenderbuffer(z)
    }
    try{
      gl.bindFramebuffer(gl.FRAMEBUFFER,surface)
      gl.bindTexture(gl.TEXTURE_2D,tex)
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.SRGB8_ALPHA8,w,h)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0)
      ready(gl)
      gl.bindFramebuffer(gl.FRAMEBUFFER,multi)
      if(count)c=attachment(gl,gl.COLOR_ATTACHMENT0,gl.SRGB8_ALPHA8,w,h,count)
      z=attachment(gl,gl.DEPTH_ATTACHMENT,gl.DEPTH_COMPONENT24,w,h,count)
      gl.bindTexture(gl.TEXTURE_2D,null)
      valid(gl);ready(gl)
      return {surface,multi,tex,w,h,count,destroy}
    }catch(e){destroy();throw e}
  }
  class Stage{
    constructor(canvas,book){
      const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,
        preserveDrawingBuffer:false,premultipliedAlpha:false,powerPreference:'default'})
      if(!gl)throw Error('当前环境未能启用 WebGL 2。')
      this.gl=gl;this.canvas=canvas;this.book=book
      this.store=new WalkData.Store(book)
      this.mobile=(navigator.deviceMemory||8)<=4||matchMedia('(pointer:coarse) and (max-width:1050px)').matches
      this.limit=Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),gl.getParameter(gl.MAX_TEXTURE_SIZE))
      this.extension=gl.getExtension('EXT_texture_filter_anisotropic')
      this.highest=this.extension?gl.getParameter(this.extension.MAX_TEXTURE_MAX_ANISOTROPY_EXT):1
      this.aa=samples(gl)
      this.buffers=new Map();this.photos=new Map();this.draws=[];this.fbo=null
      this.objs=new Map(Object.entries(book.parts).map(([key,row])=>
        [+key,{id:+key,name:row[0],box:row.slice(1).map(x=>x/book.scale)}]))
      this.hidden=new Set()
      gl.disable(gl.DITHER)
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT,1)
      const keys='mvp base mode cutoff textured'
      this.art=program(gl,VS,FS,keys+' style eye')
      this.style=0;this.edge=program(gl,EDGE_V,EDGE_F,'mvp')
      this.id=program(gl,VS,FS.replace('#version 300 es','#version 300 es\n#define PICKING'),keys+' label')
      this.out=program(gl,PASS_V,PASS_F,'area')
      this.white=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,this.white)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]))
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
      this.picker=gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER,this.picker)
      this.hit=attachment(gl,gl.COLOR_ATTACHMENT0,gl.RGBA32UI,1,1,0)
      this.zhit=attachment(gl,gl.DEPTH_ATTACHMENT,gl.DEPTH_COMPONENT24,1,1,0)
      valid(gl);ready(gl);gl.bindFramebuffer(gl.FRAMEBUFFER,null)
      this.ready=false
    }
    releaseDraws(){
      const gl=this.gl
      gl.bindVertexArray(null)
      for(const b of this.draws){gl.deleteVertexArray(b.vao);if(b.lines)gl.deleteBuffer(b.lines)}
      this.draws=[];this.ready=false
    }
    close(){
      const gl=this.gl
      this.releaseDraws()
      this.store.clear()
      if(this.fbo){this.fbo.destroy();this.fbo=null}
      for(const b of this.buffers.values())gl.deleteBuffer(b)
      for(const b of this.photos.values())gl.deleteTexture(b.tex)
      for(const p of [this.id,this.art,this.out,this.edge])gl.deleteProgram(p.p)
      gl.deleteFramebuffer(this.picker);gl.deleteRenderbuffer(this.hit);gl.deleteRenderbuffer(this.zhit)
      gl.deleteTexture(this.white)
      this.buffers.clear();this.photos.clear()
    }
    upload(id,bytes){
      const gl=this.gl,b=gl.createBuffer()
      const kind=this.book.views[id][0]==='i'?gl.ELEMENT_ARRAY_BUFFER:gl.ARRAY_BUFFER
      gl.bindBuffer(kind,b);gl.bufferData(kind,bytes,gl.STATIC_DRAW)
      gl.bindBuffer(kind,null)
      try{valid(gl)}catch(e){gl.deleteBuffer(b);throw e}
      this.buffers.set(id,b)
    }
    async image(desc,bytes){
      const {w,h,id,small,s,t}=desc
      const bitmap=await WalkData.picture(bytes,w,h,small)
      const gl=this.gl,tex=gl.createTexture()
      try{
        gl.bindTexture(gl.TEXTURE_2D,tex)
        gl.texStorage2D(gl.TEXTURE_2D,1+Math.floor(Math.log2(Math.max(w,h))),gl.SRGB8_ALPHA8,w,h)
        gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,bitmap)
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,s)
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,t)
        gl.generateMipmap(gl.TEXTURE_2D);valid(gl)
        this.photos.set(id,{tex,w,h,s,t})
      }catch(e){gl.deleteTexture(tex);throw e}
      finally{if(bitmap.close)bitmap.close()}
    }
    async load(period,quality,progress,cancel){
      this.releaseDraws()
      const gl=this.gl,data=this.book
      if(gl.isContextLost())throw Error('图形设备已断开。')
      this.period=period;this.quality=quality
      const plan=WalkData.plan(data,period,quality,this.limit,this.mobile)
      this.plan=plan
      const keep=new Set(plan.buffers)
      const images=new Map(plan.images.map(t=>[t.id,t]))
      for(const [id,b]of this.buffers)if(!keep.has(id)){
        gl.deleteBuffer(b);this.buffers.delete(id)
      }
      for(const [id,t]of this.photos){
        const planned=images.get(id)
        if(!planned||planned.w!==t.w||planned.h!==t.h){
          gl.deleteTexture(t.tex);this.photos.delete(id)
        }
      }
      let total=0,at=0
      const needs=[]
      for(const id of plan.buffers)if(!this.buffers.has(id))needs.push(id)
      for(const t of plan.images)if(!this.photos.has(t.id))needs.push(t.id)
      for(const id of needs)total+=data.views[id][1]
      // Sequential page order keeps one decoded image resident at a time.
      needs.sort((a,b)=>data.views[a][2][0][0]-data.views[b][2][0][0])
      progress(0,total)
      try{
        for(const id of needs){
          if(cancel())return false
          const bytes=await this.store.load(id)
          if(cancel())return false
          if(images.has(id))await this.image(images.get(id),bytes)
          else this.upload(id,bytes)
          at+=bytes.length;progress(at,total)
        }
      }finally{this.store.clear()}
      if(cancel())return false
      this.aniso=Math.min(this.highest,quality==='low'?2:quality==='max'?16:this.mobile?4:8)
      if(this.extension)for(const {tex}of this.photos.values()){
        gl.bindTexture(gl.TEXTURE_2D,tex)
        gl.texParameterf(gl.TEXTURE_2D,this.extension.TEXTURE_MAX_ANISOTROPY_EXT,this.aniso)
      }
      this.draws=data.frames[period].map(src=>this.prepare(src))
      this.spans(this.hidden)
      gl.bindTexture(gl.TEXTURE_2D,null);gl.bindVertexArray(null)
      gl.bindBuffer(gl.ARRAY_BUFFER,null)
      valid(gl);this.ready=true
      return true
    }
    prepare(b){
      const gl=this.gl,vao=gl.createVertexArray()
      gl.bindVertexArray(vao)
      const attr=(k,id,w,t,n)=>{
        gl.bindBuffer(gl.ARRAY_BUFFER,this.buffers.get(id));gl.enableVertexAttribArray(k)
        gl.vertexAttribPointer(k,w,t,!!n,0,0)
      }
      attr(0,b.p,3,gl.FLOAT,0)
      if(b.uv)attr(1,...b.uv)
      if(b.colour)attr(2,...b.colour)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,this.buffers.get(b.i))
      let first=0
      const runs=b.runs.map(([key,n])=>{
        const run={first,count:n*3,obj:this.objs.get(key)}
        first+=n*3
        return run
      })
      if(first!==3*b.nt)throw Error('面区间不完整')
      return {b,vao,runs,mode:b.mode==='BLEND'?1:b.mode==='MASK'?2:0}
    }
    spans(hidden){
      this.hidden=new Set(hidden)
      for(const draw of this.draws){
        let block=null
        const spans=[]
        for(const r of draw.runs){
          if(hidden.has(r.obj.id)){block=null;continue}
          if(!block||block.count>=9000||block.total>=40||draw.mode===1){
            block={first:r.first,count:0,total:0,box:Lens.blank()}
            spans.push(block)
          }
          Lens.setBox(block.box,r.obj.box)
          block.count+=r.count;block.total++
        }
        draw.blocks=spans
      }
    }
    size(width,height,density){
      const gl=this.gl,quality=this.quality
      const pixels=quality==='low'?900000:quality==='max'?6500000:this.mobile?1600000:3550000
      const ratio=Math.min(Math.max(quality==='low'?1:quality==='max'?1.75:1.2,density),Math.sqrt(pixels/(width*height)),
                           this.limit/Math.max(width,height))
      const w=Math.max(1,Math.round(width*ratio)),h=Math.max(1,Math.round(height*ratio))
      const count=quality==='low'?0:this.aa
      if(this.fbo&&this.fbo.w===w&&this.fbo.h===h&&this.fbo.count===count)return
      if(this.fbo){this.fbo.destroy();this.fbo=null}
      if(w!==this.canvas.width||h!==this.canvas.height){this.canvas.width=w;this.canvas.height=h}
      try{this.fbo=target(gl,w,h,count)}
      catch(e){
        if(!count||gl.isContextLost())throw e
        this.aa=0
        this.fbo=target(gl,w,h,0)
      }
    }
    bind(draw,p){
      const {b,mode}=draw,gl=this.gl
      gl.bindVertexArray(draw.vao)
      if(!b.uv)gl.vertexAttrib2f(1,0,0)
      if(!b.colour)gl.vertexAttrib4f(2,1,1,1,1)
      if(b.sides)gl.disable(gl.CULL_FACE);else{gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK)}
      gl.uniform4fv(p.base,b.base)
      gl.uniform1i(p.mode,mode);gl.uniform1f(p.cutoff,b.cut);gl.uniform1i(p.textured,b.tex?1:0)
      if(!b.tex)gl.bindTexture(gl.TEXTURE_2D,this.white)
      else{
        const [id,w,h,s,t]=b.tex,photo=this.photos.get(id)
        gl.bindTexture(gl.TEXTURE_2D,photo.tex)
        if(photo.s!==s){photo.s=s;gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,s)}
        if(photo.t!==t){photo.t=t;gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,t)}
      }
    }
    wires(m,frustum){
      const gl=this.gl,p=this.edge
      gl.useProgram(p.p)
      gl.uniformMatrix4fv(p.mvp,false,new Float32Array(m))
      gl.enable(gl.BLEND);gl.disable(gl.CULL_FACE);gl.depthMask(false)
      gl.depthFunc(gl.LEQUAL)
      // A second index buffer is created only when the user first asks
      // for edges. Each vertex is read from the original GLB position VBO.
      for(const draw of this.draws){
        if(draw.mode===1||!draw.blocks.some(r=>Lens.inside(r.box,frustum)))continue
        gl.bindVertexArray(draw.vao)
        if(!draw.lines){
          const src=new Uint16Array(draw.b.nt*3),dst=new Uint16Array(src.length*2)
          gl.getBufferSubData(gl.ELEMENT_ARRAY_BUFFER,0,src)
          for(let i=0,j=0;i<src.length;i+=3){
            dst[j++]=src[i];dst[j++]=src[i+1]
            dst[j++]=src[i+1];dst[j++]=src[i+2]
            dst[j++]=src[i+2];dst[j++]=src[i]
          }
          draw.lines=gl.createBuffer()
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,draw.lines)
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,dst,gl.STATIC_DRAW)
        }else gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,draw.lines)
        let first=0,n=0
        for(const block of draw.blocks){
          if(!Lens.inside(block.box,frustum))continue
          if(n&&first+n!==block.first){
            gl.drawElements(gl.LINES,n*2,gl.UNSIGNED_SHORT,first*4);n=0
          }
          if(!n)first=block.first
          n+=block.count
        }
        if(n)gl.drawElements(gl.LINES,n*2,gl.UNSIGNED_SHORT,first*4)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,this.buffers.get(draw.b.i))
      }
      gl.depthFunc(gl.LESS)
    }
    render(cam,drag=false){
      if(!this.ready||!this.fbo)return
      const gl=this.gl,fbo=this.fbo,program=this.art
      const {w,h,count}=fbo
      const k=drag?Math.min(1,Math.sqrt((this.mobile?360000:840000)/(w*h))):1
      const W=Math.max(1,Math.round(k*w)),H=Math.max(1,Math.round(k*h))
      const m=cam.matrix(),frustum=Lens.planes(m)
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo.multi);gl.viewport(0,0,W,H)
      gl.disable(gl.BLEND);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LESS);gl.depthMask(true)
      gl.clearColor(.0105,.016,.026,1);gl.clearDepth(1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT)
      gl.useProgram(program.p);gl.uniformMatrix4fv(program.mvp,false,new Float32Array(m))
      gl.uniform1i(program.style,this.style);gl.uniform3fv(program.eye,cam.eye)
      const transparent=[]
      let countDraws=0,countTris=0
      for(const draw of this.draws){
        let bound=false,first=0,num=0
        for(const block of draw.blocks){
          const b=block.box
          if(!Lens.inside(b,frustum))continue
          if(draw.mode===1){
            const z=((b[0]+b[3])*.5-cam.eye[0])*cam.back[0]+((b[1]+b[4])*.5-cam.eye[1])*cam.back[1]+
                    ((b[2]+b[5])*.5-cam.eye[2])*cam.back[2]
            transparent.push({z,draw,block});continue
          }
          if(!bound){this.bind(draw,program);bound=true}
          if(num&&first+num!==block.first){
            gl.drawElements(gl.TRIANGLES,num,gl.UNSIGNED_SHORT,first*2);countDraws++;countTris+=num/3;num=0
          }
          if(!num)first=block.first
          num+=block.count
        }
        if(num){gl.drawElements(gl.TRIANGLES,num,gl.UNSIGNED_SHORT,first*2);countDraws++;countTris+=num/3}
      }
      transparent.sort((a,b)=>a.z-b.z)
      gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA)
      gl.depthMask(false)
      for(const {draw,block}of transparent){
        this.bind(draw,program)
        if(draw.b.sides){
          // Closed glass or thin films: show the back before the front.
          gl.enable(gl.CULL_FACE);gl.cullFace(gl.FRONT)
          gl.drawElements(gl.TRIANGLES,block.count,gl.UNSIGNED_SHORT,block.first*2)
          gl.cullFace(gl.BACK);countDraws++
        }
        gl.drawElements(gl.TRIANGLES,block.count,gl.UNSIGNED_SHORT,block.first*2)
        countDraws++;countTris+=block.count/3
      }
      if(this.style===2&&!drag)this.wires(m,frustum)
      gl.bindVertexArray(null)
      gl.depthMask(true);gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE)
      if(count){
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fbo.multi)
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,fbo.surface)
        gl.blitFramebuffer(0,0,W,H,0,0,W,H,gl.COLOR_BUFFER_BIT,gl.NEAREST)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER,null)
      gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight)
      gl.useProgram(this.out.p);gl.uniform2f(this.out.area,W/w,H/h)
      gl.bindTexture(gl.TEXTURE_2D,fbo.tex);gl.drawArrays(gl.TRIANGLES,0,3)
      gl.bindTexture(gl.TEXTURE_2D,null)
      this.stats={countDraws,countTris,width:W,height:H,samples:count,aniso:this.aniso}
      if(!drag)valid(gl)
    }
    pick(cam,u,v,glass=false){
      if(!this.ready)return null
      const p=this.id,gl=this.gl,axis=cam.ray(u,v),[n,f]=cam.clips()
      gl.bindFramebuffer(gl.FRAMEBUFFER,this.picker);gl.viewport(0,0,1,1)
      gl.disable(gl.BLEND);gl.enable(gl.DEPTH_TEST);gl.depthMask(true)
      gl.clearBufferuiv(gl.COLOR,0,new Uint32Array(4))
      gl.clearBufferfv(gl.DEPTH,0,new Float32Array([1]))
      gl.useProgram(p.p)
      gl.uniformMatrix4fv(p.mvp,false,new Float32Array(cam.matrix([u,v])))
      for(const draw of this.draws){
        if(draw.mode===1&&!glass)continue
        let bound=false
        for(const run of draw.runs){
          const obj=run.obj
          if(this.hidden.has(obj.id)||!Lens.intersect(obj.box,cam.eye,axis,n,f))continue
          if(!bound){this.bind(draw,p);bound=true}
          gl.uniform1ui(p.label,obj.id+2)
          gl.drawElements(gl.TRIANGLES,run.count,gl.UNSIGNED_SHORT,run.first*2)
        }
      }
      const pixel=new Uint32Array(4)
      gl.readPixels(0,0,1,1,gl.RGBA_INTEGER,gl.UNSIGNED_INT,pixel)
      gl.bindVertexArray(null);gl.bindFramebuffer(gl.FRAMEBUFFER,null)
      valid(gl)
      const id=pixel[0]-2,depth=new Float32Array(pixel.buffer)[1],obj=this.objs.get(id)
      if(!obj||!(depth>0))return null
      return {obj,depth,point:cam.point(u,v,depth)}
    }
  }
  return Stage
})()


