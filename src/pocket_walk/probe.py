"""Tiny numerical GPU fixture. Test data only, not part of a scene release."""
from __future__ import annotations
import argparse
import json
import math
from pathlib import Path
import struct
import zlib
from book import read

HERE=Path(__file__).resolve().parent


def linear(x):
    t=x/255.
    return t/12.92 if t<.04045 else ((t+.055)/1.055)**2.4


def encode(x):
    return round(255.*(12.92*x if x<.0031308 else 1.055*x**(1/2.4)-.055))


def png(rows):
    def chunk(kind,data):
        return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data))
    width=len(rows[0]);height=len(rows)
    raw=b''.join(b'\0'+b''.join(bytes(p)for p in row)for row in rows)
    return (b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',width,height,8,6,0,0,0))+
            chunk(b'IDAT',zlib.compress(raw))+chunk(b'IEND',b''))


def build(cameras,period,folder):
    nightly=period=='02'
    name='night'if nightly else'day'
    meta={'scene':period,'source':'colour-check','trial':True,'vertices':0,'triangles':0}
    g=dict(asset=dict(version='2.0',extras=meta),scene=0,scenes=[{'nodes':[]}],
           nodes=[],meshes=[],accessors=[],bufferViews=[],cameras=[],materials=[],textures=[],images=[],
           extensionsUsed=['KHR_materials_unlit'],extensionsRequired=['KHR_materials_unlit'],
           samplers=[dict(wrapS=33071,wrapT=33071,minFilter=9987,magFilter=9729)])
    raw=bytearray()
    def add(k,d):
        a=g[k];a.append(d);return len(a)-1
    def node(d):g['scenes'][0]['nodes'].append(add('nodes',d))
    def scene_bytes(data):
        raw.extend(b'\0'*(-len(raw)%4))
        view=add('bufferViews',dict(buffer=0,byteOffset=len(raw),byteLength=len(data)))
        raw.extend(data);return view
    def accessor(rows,kind,fmt,cn,norm=False):
        data=b''.join(struct.pack('<'+fmt,*v)for v in rows)
        return add('accessors',dict(count=len(rows),type=kind,componentType=cn,normalized=norm,bufferView=scene_bytes(data)))
    for key,d in cameras.items():
        if d['projection']!='perspective':continue
        w,h=d['frame'];u,v=d['cx'],d['cy'];X=max(u,w-u);Y=max(v,h-v)
        cam=add('cameras',dict(type='perspective',name=d['label'],
            perspective=dict(aspectRatio=X/Y,yfov=2.*math.atan2(Y,d['fy']),znear=d['clip_m'][0],zfar=d['clip_m'][1]),
            extras=dict(source=key,full=[2*X,2*Y],crop=[X-u,Y-v,w,h],focus_m=1.)))
        node(dict(camera=cam,matrix=[x for row in zip(*d['gltfCameraToWorld'])for x in row]))
    cam=cameras['A']
    def pos(u,v,d):
        x=d*(u*cam['frame'][0]-cam['cx'])/cam['fx']
        y=d*(cam['cy']-v*cam['frame'][1])/cam['fy']
        return [a*x+b*y-c*d+w for a,b,c,w in cam['gltfCameraToWorld'][:3]]
    def square(box,d,key,rgb,texture=None,alpha=1.):
        u,v,r,b=box
        points=[pos(i,j,d)for i,j in ((u,v),(u,b),(r,b),(r,v))]
        a=dict(POSITION=accessor(points,'VEC3','fff',5126))
        tint=[round(65535*linear(k))for k in rgb]+[65535]
        a['COLOR_0']=accessor([tint]*4,'VEC4','HHHH',5123,True)
        surface=dict(baseColorFactor=[1.,1.,1.,alpha])
        if texture:
            a['TEXCOORD_0']=accessor([(0,0),(0,65535),(65535,65535),(65535,0)],'VEC2','HH',5123,True)
            im=add('images',dict(bufferView=scene_bytes(texture),mimeType='image/png'))
            surface['baseColorTexture']=dict(index=add('textures',dict(source=im,sampler=0)))
        mat=add('materials',dict(doubleSided=False,extensions={'KHR_materials_unlit':{}},
             pbrMetallicRoughness=surface,alphaMode='BLEND'if alpha<1. else'OPAQUE'))
        idx=accessor([(i,)for i in (0,1,2,0,2,3)],'SCALAR','H',5123)
        prim=dict(attributes=a,indices=idx,material=mat)
        node(dict(mesh=add('meshes',dict(primitives=[prim],extras=dict(ranges=[[key,2]])))))
        meta['triangles']+=2;meta['vertices']+=4
    tint=[31,54,100]if nightly else [224,213,185]
    swatches=[[222,79,44],[7,143,94],[21,84,172],[247,204,51]]
    if nightly:swatches=swatches[::-1]
    test=png([[swatches[(j//8)*2+i//8]+[255]for i in range(16)]for j in range(16)])
    (folder/(name+'.png')).write_bytes(test)
    fill=[105,160,224]if not nightly else[139,102,233]
    pane=[246,105,73];alpha=.375
    merged=[encode((1-alpha)*linear(x)+alpha*linear(y))for x,y in zip(tint,pane)]
    square((-.01,-.01,1.01,1.01),2.0,11,tint)
    square((.12,.14,.44,.46),1.,12,[255]*3,test)
    square((.56,.14,.88,.46),1.,13,fill)
    square((.56,.56,.88,.88),.86,14,pane,alpha=alpha)
    square((.12,.56,.44,.88),1.99995,15,[18,24,29])
    checks=[[.025,.025,tint],[.20,.22,swatches[0]],[.36,.22,swatches[1]],[.20,.38,swatches[2]],[.36,.38,swatches[3]],
            [.7,.3,fill],[.7,.7,merged],[.26,.7,[18,24,29]]]
    (folder/(name+'.json')).write_text(json.dumps(checks))
    meta['sourceCount']=5
    raw.extend(b'\0'*(-len(raw)%4));g['buffers']=[dict(byteLength=len(raw))]
    head=json.dumps(g,ensure_ascii=False,separators=(',',':')).encode()
    head+=b' '*(-len(head)%4)
    with (folder/(name+'.glb')).open('wb')as f:
        f.write(struct.pack('<4sIII4s',b'glTF',2,28+len(head)+len(raw),len(head),b'JSON'))
        f.write(head);f.write(struct.pack('<I4s',len(raw),b'BIN\0'));f.write(raw)


def check(path,folder,period):
    from PIL import Image
    with Image.open(path)as image:
        checks=read(folder/(period+'.json'))
        errors=[]
        for u,v,color in checks:
            pixel=image.getpixel((int(image.width*u),int(image.height*v)))[:3]
            err=max(abs(a-b)for a,b in zip(pixel,color))
            print(u,v,color,pixel,err)
            errors.append(err)
        assert max(errors)<=3,errors


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--views',type=Path,default=HERE.parent/'finish/h53/AllViews.json')
    cli.add_argument('--out',type=Path,default=HERE/'tmp'/'fixture')
    cli.add_argument('--check',type=Path)
    cli.add_argument('--period',choices=['day','night'],default='day')
    opt=cli.parse_args()
    if opt.check:check(opt.check,opt.out,opt.period)
    else:
        opt.out.mkdir(parents=True,exist_ok=True)
        for tag in ('01','02'):build(read(opt.views)['cameras'],tag,opt.out)
