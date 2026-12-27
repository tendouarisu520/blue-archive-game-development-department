/* Static pinhole poses. Axes follow the original right-handed, Y-up GLB.
   Source frame coordinates start at the upper-left edge of the first pixel. */
const Lens=(()=>{
  const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x))
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
  const add=(a,b,k=1)=>[a[0]+k*b[0],a[1]+k*b[1],a[2]+k*b[2]]
  const mul=(a,k)=>[k*a[0],k*a[1],k*a[2]]
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
  const norm=a=>Math.sqrt(dot(a,a))
  const unit=a=>mul(a,1/Math.max(1.e-14,norm(a)))
  const Y=[0,1,0]
  function rotate(a,u,t){
    let c=Math.cos(t),s=Math.sin(t)
    return add(add(mul(a,c),cross(u,a),s),u,(1-c)*dot(a,u))
  }
  function inverse(r,u,b){
    let x=cross(u,b),y=cross(b,r),z=cross(r,u),d=1/dot(r,x)
    return [mul(x,d),mul(y,d),mul(z,d)]
  }
  function setBox(a,b){
    for(let k=0;k<3;k++){a[k]=Math.min(a[k],b[k]);a[k+3]=Math.max(a[k+3],b[k+3])}
    return a
  }
  const blank=()=>[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]
  function intersect(box,p,d,near,far){
    for(let j=0;j<3;j++){
      if(Math.abs(d[j])<1.e-15){
        if(p[j]<box[j]||p[j]>box[j+3])return false
        continue
      }
      const a=(box[j]-p[j])/d[j],b=(box[j+3]-p[j])/d[j]
      near=Math.max(near,Math.min(a,b))
      far=Math.min(far,Math.max(a,b))
      if(near>far)return false
    }
    return true
  }
  function planes(m){
    const sides=[]
    for(let k=0;k<3;k++)for(const s of [-1,1]){
      const a=m[3]+s*m[k],b=m[7]+s*m[4+k],c=m[11]+s*m[8+k]
      sides.push([a,b,c,m[15]+s*m[12+k],a>0?3:0,b>0?4:1,c>0?5:2])
    }
    return sides
  }
  function inside(box,clip){
    for(let i=0;i<clip.length;i++){
      const p=clip[i]
      if(p[0]*box[p[4]]+p[1]*box[p[5]]+p[2]*box[p[6]]+p[3]<-1e-7)return false
    }
    return true
  }
  class Camera{
    constructor(def){this.aspect=0;this.load(def)}
    load(def){
      this.definition=def
      const m=def.matrix
      this.right=m.slice(0,3);this.up=m.slice(4,7);this.back=m.slice(8,11);this.eye=m.slice(12,15)
      this.distance=clamp(def.focus>0?def.focus:1.65,.018,12)
      this.cut=0
      this.moved=false
      this.window(this.aspect)
    }
    snapshot(){
      return {definition:this.definition,right:this.right.slice(),up:this.up.slice(),back:this.back.slice(),
        eye:this.eye.slice(),distance:this.distance,cut:this.cut,moved:this.moved}
    }
    restore(s){Object.assign(this,s);this.window(this.aspect)}
    window(ratio=0){
      this.aspect=ratio
      const [w,h]=this.definition.frame
      const [fx,fy,cx,cy]=this.definition.gate
      this.w=ratio>0?Math.max(w,h*ratio):w
      this.h=ratio>0?Math.max(h,w/ratio):h
      this.fx=fx;this.fy=fy
      this.cx=cx+.5*(this.w-w)
      this.cy=cy+.5*(this.h-h)
    }
    clips(){
      const [a,b]=this.definition.clip
      let z=this.moved?Math.max(.0001,Math.min(.005,a,.04*this.distance)):a
      // V begins inside the handheld's shell. A small drag should not
      // restore it in front of the four jacks. Release the special near
      // range as the eye leaves the shell and approaches the sockets.
      if(this.moved&&this.definition.key==='V'&&a>.05){
        const p=this.eye,d=norm(sub(p,this.definition.matrix.slice(12,15)))
        const f=clamp((.24-d)/.126,0,1)
        if(f>0)z=Math.max(z,Math.min(.23,Math.max(a,(p[2]-1.924)*1.34))*f)
      }
      return [Math.min(Math.max(z,this.cut*this.distance),.97*b),b]
    }
    ray(u=.5,v=.5){
      const x=(u*this.w-this.cx)/this.fx,y=(this.cy-v*this.h)/this.fy
      return sub(add(mul(this.right,x),this.up,y),this.back)
    }
    point(u=.5,v=.5,d=this.distance){return add(this.eye,this.ray(u,v),d)}
    project(p){
      const [x,y,z]=inverse(this.right,this.up,this.back),r=sub(p,this.eye),d=-dot(z,r)
      return [this.cx+this.fx*dot(x,r)/d,this.cy-this.fy*dot(y,r)/d,d]
    }
    matrix(pick=null){
      const [x,y,z]=inverse(this.right,this.up,this.back)
      const [a,b]=this.clips()
      const fx=pick?2*this.fx:2*this.fx/this.w,fy=pick?2*this.fy:2*this.fy/this.h
      // Keep the principal point, including outside-frame shift. A pick is
      // the same projection on a one-pixel window around the pointer ray.
      const ox=pick?2*(pick[0]*this.w-this.cx):1-2*this.cx/this.w
      const oy=pick?2*(this.cy-pick[1]*this.h):2*this.cy/this.h-1
      const rows=[add(mul(x,fx),z,ox),add(mul(y,fy),z,oy),mul(z,(a+b)/(a-b)),mul(z,-1)]
      const m=new Float64Array(16)
      for(let k=0;k<4;k++){
        const row=rows[k]
        m[k]=row[0];m[k+4]=row[1];m[k+8]=row[2]
        m[k+12]=-dot(row,this.eye)+(k===2?2*a*b/(a-b):0)
      }
      return m
    }
    orbit(yaw,pitch,look=false){
      const pivot=this.point(),unitRay=unit(this.ray())
      const axis=unit(cross(unitRay,Y))
      const a=norm(axis)>.5?axis:unit(this.right)
      const tilt=Math.asin(clamp(unitRay[1],-1,1)),limit=1.568
      pitch=clamp(tilt+pitch,Math.min(-limit,tilt),Math.max(limit,tilt))-tilt
      const turn=v=>rotate(rotate(v,a,pitch),Y,yaw)
      this.right=unit(turn(this.right));this.up=unit(turn(this.up));this.back=unit(turn(this.back))
      if(!look)this.eye=add(pivot,this.ray(),-this.distance)
      this.moved=true
    }
    pan(dx,dy){
      this.eye=add(add(this.eye,this.right,-dx*this.distance*this.w/this.fx),
                   this.up,dy*this.distance*this.h/this.fy)
      this.moved=true
    }
    walk(x,z,y,metres){
      const ray=this.ray()
      let forward=unit([ray[0],0,ray[2]])
      if(norm(forward)<.5)forward=unit(cross(Y,this.right))
      const right=unit(cross(forward,Y))
      const next=add(add(add(this.eye,right,metres*x),forward,metres*z),Y,metres*y)
      // Keep walking within the room envelope. This is an inspection
      // camera, so it can still travel through desks and prop interiors.
      this.eye=next.map((p,i)=>clamp(p,.05,[3.55,2.95,6.29][i]))
      this.moved=true
    }
    step(x,z,y){
      const f=unit(this.ray()),r=unit(this.right)
      const speed=clamp(this.distance*.125,.016,.22)
      this.eye=add(add(add(this.eye,r,speed*x),f,speed*z),Y,speed*y)
      this.moved=true
    }
    zoom(factor,u=.5,v=.5){
      const d=clamp(this.distance*factor,.009,16)
      this.eye=add(this.eye,this.ray(u,v),this.distance-d)
      this.distance=d;this.moved=true
    }
    aim(p){
      const from=unit(this.ray()),to=unit(sub(p,this.eye))
      const yaw=Math.atan2(from[2]*to[0]-from[0]*to[2],from[0]*to[0]+from[2]*to[2])
      const pitch=Math.asin(clamp(to[1],-1,1))-Math.asin(clamp(from[1],-1,1))
      this.orbit(yaw,pitch,true)
      // Retain the original eye for a single pick. A separate close-up
      // moves only along the unobstructed ray through the target.
      this.distance=norm(sub(p,this.eye))/norm(this.ray())
      const a=unit(this.ray()),axis=cross(a,to),len=norm(axis)
      if(len>1e-10){
        const correction=v=>rotate(v,mul(axis,1/len),Math.atan2(len,dot(a,to)))
        this.right=correction(this.right);this.up=correction(this.up);this.back=correction(this.back)
      }
    }
    focus(p,d,box,closer=true){
      const size=Math.hypot(box[3]-box[0],box[4]-box[1],box[5]-box[2])
      const fit=Math.max(this.fx/this.w,this.fy/this.h)*size*1.15
      const near=Math.max(.012,.27*d),far=Math.max(near,.77*d)
      this.distance=closer?clamp(fit,near,far):d
      this.eye=add(p,this.ray(),-this.distance)
      this.cut=0;this.moved=true
    }
  }
  return {Camera,clamp,sub,add,dot,cross,norm,unit,blank,setBox,planes,inside,intersect}
})()


