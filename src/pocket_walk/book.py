"""Validate and index the static, unlit GLB emitted by pocket/pack.py.

No rendering libraries, temporary copies of an entire GLB or network reads.
The source matrices below are glTF metres. All image bytes remain original.
"""
from __future__ import annotations
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import re
import struct
import sys

SCALAR={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}
BYTE={5121:1,5123:2,5125:4,5126:4}
CORNER=10000. # int boxes in tenths of a millimetre, rounded outwards


def require(ok,reason):
    if not ok:raise ValueError(reason)


def read(path):
    with path.open('r',encoding='utf-8-sig')as stream:return json.load(stream)


def sha(path):
    with path.open('rb')as stream:return hashlib.file_digest(stream,'sha256').hexdigest()


def names(path):
    if not path:return {},None
    if path.suffix.lower()=='.jsonl':
        result={}
        with path.open('r',encoding='utf-8-sig')as f:
            for row in f:
                item=json.loads(row)
                result[item['id']]=item['name']
        return result,None
    data=read(path)
    if isinstance(data,list):return {r['id']:r['name']for r in data},None
    return {int(k):r[0]for k,r in data['nodes'].items()},data.get('glb')


def fail_if_transformed(node):
    # The packer writes positions in world space and identity mesh parents.
    require(not any(k in node for k in ('matrix','translation','rotation','scale','skin','weights')),
            'Expected world-coordinate Pocket mesh batches, without node transforms')


def clean_label(label,key):
    title=re.sub('^'+re.escape(key)+r'\s*[·/]\s*','',label)
    title=re.split(r'\s{3,}',title)[0].strip()
    return title or key


def compare(x,y,where,tol):
    a=max(abs(u-v)for u,v in zip(x,y,strict=True))
    require(math.isfinite(a)and a<tol,where+' mismatch '+str(a))
    return a


def lenses(doc,measured):
    found={}
    maxpix=0.
    for node in doc['nodes']:
        if 'camera' not in node:continue
        cam=doc['cameras'][node['camera']]
        require(cam['type']=='perspective','Only perspective gates are used')
        gate=cam['perspective']
        data=cam['extras']
        key=data['source']
        require(key not in found,'Duplicate perspective '+key)
        W,H=data['full']
        x,y,w,h=data['crop']
        f=.5*H/math.tan(.5*gate['yfov'])
        native=[f,f,.5*W-x,.5*H-y]
        compare([gate['aspectRatio']],[W/H],key+' full gate',1.e-6)
        M=node['matrix']
        require(len(M)==16 and M[15]==1,'Camera matrix')
        near,far=gate['znear'],gate['zfar']
        require(0<near<far,'Invalid camera clip planes')
        if measured:
            src=measured[key]
            require(src['projection']=='perspective'and src['frame']==[w,h],'Lens '+key)
            ideal=[src[k]for k in ('fx','fy','cx','cy')]
            maxpix=max(maxpix,compare(native,ideal,key+' shifted crop',.0005))
            compare(M,[v for col in zip(*src['gltfCameraToWorld'])for v in col],key+' pose',1.e-7)
            compare([near,far],src['clip_m'],key+' clips',.00001)
            native=ideal
        found[key]=dict(key=key,title=clean_label(cam['name'],key),frame=[w,h],gate=native,
                        clip=[near,far],matrix=M,focus=data.get('focus_m'))
    if measured:
        expected={k for k,v in measured.items()if v['projection']=='perspective'}
        require(set(found)==expected,'Incomplete perspective collection')
    require('A'in found,'Primary perspective A missing')
    return list(found.values()),maxpix


class Locator:
    """Two horizontal traces at fixed levels for the small orientation inset.
    Coordinates increase along room depth to the right, width downwards.
    Their sole purpose is orientation, not a dimensioned working drawing.
    """
    WIDTH=512
    HEIGHT=288
    HIGH=(.255,.786)
    def __init__(self):
        self.grid=[set()for h in self.HIGH]

    def trace(self,v,idx,lo,hi):
        # Only process sections plausibly reaching a shelf or a seat.
        if hi[0]<0 or hi[2]<0 or lo[0]>3.60 or lo[2]>6.4:return
        if max(hi[0]-lo[0],hi[2]-lo[2])<.019:return
        for h,paint in zip(self.HIGH,self.grid):
            if not lo[1]<h<=hi[1]:continue
            for k in range(0,len(idx),3):
                a,b,c=idx[k]*3,idx[k+1]*3,idx[k+2]*3
                ap,bp,cp=v[a+1]<h,v[b+1]<h,v[c+1]<h
                if ap==bp==cp:continue
                if ap==bp:a,b,c=c,a,b
                elif ap==cp:a,b,c=b,a,c
                t=(h-v[a+1])/(v[b+1]-v[a+1])
                u=(h-v[a+1])/(v[c+1]-v[a+1])
                x0=round((v[a+2]+(v[b+2]-v[a+2])*t)*80)
                y0=round((v[a]+(v[b]-v[a])*t)*80)
                dx=round((v[a+2]+(v[c+2]-v[a+2])*u)*80)-x0
                dy=round((v[a]+(v[c]-v[a])*u)*80)-y0
                steps=max(abs(dx),abs(dy),1)
                for i in range(steps+1):
                    x=x0+round(dx*i/steps);y=y0+round(dy*i/steps)
                    if 0<=x<self.WIDTH and 0<=y<self.HEIGHT:paint.add(y*self.WIDTH+x)

    def export(self):
        return [sorted(g)for g in self.grid]


class Parts:
    """Accumulate the footage and conservative bounds of each original object."""
    def __init__(self,labels,mapview=False):
        self.labels=labels
        self.table={}
        self.counts=Counter()
        self.map=Locator()if mapview else None

    def add(self,positions,indices,ranges):
        require(sys.byteorder=='little','A little-endian build machine is required')
        vertices=memoryview(positions).cast('f')
        index=memoryview(indices).cast('H')
        require(sum(n for k,n in ranges)*3==len(index),'Range table does not cover its batch')
        require(len(vertices)%3==0 and max(index)<len(vertices)//3,'Invalid index')
        seek=0
        for k,n in ranges:
            require(n>0 and k>=-1,'Invalid source range')
            self.counts[k]+=n
            used=set(index[seek:seek+3*n]);seek+=3*n
            mins=[math.inf]*3
            maxs=[-math.inf]*3
            for idx in used:
                a=3*idx
                x,y,z=vertices[a],vertices[a+1],vertices[a+2]
                if x<mins[0]:mins[0]=x
                if x>maxs[0]:maxs[0]=x
                if y<mins[1]:mins[1]=y
                if y>maxs[1]:maxs[1]=y
                if z<mins[2]:mins[2]=z
                if z>maxs[2]:maxs[2]=z
            if self.map and k>=0:self.map.trace(vertices,index[seek-3*n:seek],mins,maxs)
            box=self.table.get(k)
            if box is None:
                name='窗外光幕'if k<0 else self.labels.get(k,'部件 '+str(k))
                box=self.table[k]=[name,*([1<<30]*3),*([-1<<30]*3)]
            for j in range(3):
                box[j+1]=min(box[j+1],math.floor(CORNER*mins[j]))
                box[j+4]=max(box[j+4],math.ceil(CORNER*maxs[j]))

    def check(self):
        missing=set(self.table)-set(self.labels)-{-1}
        require(not self.labels or not missing,'Source labels missing '+str(sorted(missing)[:10]))


class Book:
    def __init__(self,path,mode,measured,store,parts,study=False,model=None):
        self.path=path
        self.period=mode
        self.stream=path.open('rb')
        try:
            magic,version,count,n,kind=struct.unpack('<4sIII4s',self.stream.read(20))
            require(magic==b'glTF'and version==2 and kind==b'JSON'and count==path.stat().st_size,'Invalid GLB v2')
            require(n<12<<20,'Unexpectedly large Pocket header')
            self.doc=g=json.loads(self.stream.read(n))
            length,tag=struct.unpack('<I4s',self.stream.read(8))
            self.start=self.stream.tell()
            require(tag==b'BIN\0'and self.start+length==count and len(g['buffers'])==1 and
                   g['buffers'][0]['byteLength']in range(length-3,length+1),'Buffer size mismatch')
            require(set(g.get('extensionsRequired',[]))=={'KHR_materials_unlit'},'Only unlit Pocket is supported')
            require(not any(g.get(k)for k in ('animations','skins')),'Only static models')
            self.size=length
            self.extras=e=g['asset']['extras']
            if not study:
                require(e['scene']==('01','02')[mode]and not e.get('trial'),'Period or production status mismatch')
            if model:require(model==e['source'],'Index is from a different room')
            self.cameras,self.shift=lenses(g,measured)
            self.store=store
            self.parts=parts
            self.texels=0
            self.resolved={}
            self.buffer_seen=set()
            self.batches=self.draws()
            self.vertices=sum(b['nv']for b in self.batches)
            self.triangles=sum(b['nt']for b in self.batches)
            require(self.vertices==e['vertices']and self.triangles==e['triangles'],'Count mismatch')
            require(len(self.buffer_seen)==len(g['bufferViews']),'Unexpected unreferenced buffer data')
            require(sum(k>=0 for k in parts.counts)==e['sourceCount'],'Source node count mismatch')
            parts.check()
        finally:self.stream.close()
        self.summary=dict(name=path.name,sha256=sha(path),bytes=count,batches=len(self.batches),
            vertices=self.vertices,triangles=self.triangles,source=e['source'],objects=e['sourceCount'],
            images=len(g['images']),texels=self.texels,cameras=len(self.cameras),poseError_px=self.shift,
            offFrame=[c['key']for c in self.cameras if not (0<=c['gate'][2]<=c['frame'][0] and 0<=c['gate'][3]<=c['frame'][1])])
        # Keep the review and draw data. Drop all accessor tables immediately.
        self.doc=None

    def span(self,id):
        view=self.doc['bufferViews'][id]
        p=view.get('byteOffset',0);n=view['byteLength']
        require(view['buffer']==0 and p>=0 and 0<n<=self.size-p and not view.get('byteStride'),'Non-packed view')
        self.buffer_seen.add(id)
        return self.start+p,n

    def raw(self,view):
        p,n=self.span(view);self.stream.seek(p)
        return self.stream.read(n)

    def resource(self,index,kind):
        key=(index,kind)
        if key in self.resolved:return self.resolved[key]
        p,n=self.span(index)
        rid=self.store.use(self.path,self.stream,p,n,kind,self.period)
        self.resolved[key]=rid
        return rid

    def attr(self,which,index):
        data=self.doc['accessors'][index]
        k=data['bufferView'];w=SCALAR[data['type']]
        t=data['componentType'];n=data['count']
        norm=data.get('normalized',False)
        expected={'position':[(3,5126,False)],'index':[(1,5123,False)],
                  'uv':[(2,5123,True),(2,5126,False)],'colour':[(4,5123,True)]}
        require((w,t,norm)in expected[which],'Unexpected '+which+' format')
        require(not data.get('sparse')and not data.get('byteOffset')and self.span(k)[1]==n*w*BYTE[t],
                'Accessor is not an entire packed view')
        return [self.resource(k,'i'if which=='index'else'v'),w,t,1 if norm else 0],n,k

    def texture(self,tex):
        g=self.doc
        require(tex.get('texCoord',0)==0 and not tex.get('extensions'),'Only the native UV map is used')
        t=g['textures'][tex['index']]
        im=g['images'][t['source']]
        require(im['mimeType']=='image/png'and 'bufferView'in im and 'uri'not in im,'Only embedded PNGs')
        sampler=g['samplers'][t['sampler']]
        require(sampler.get('minFilter')==9987 and sampler.get('magFilter')==9729,'Sampler filter')
        wrap=[sampler[k]for k in ('wrapS','wrapT')]
        require(all(k in (10497,33071,33648)for k in wrap),'Sampler wrap')
        key=im['bufferView']
        p,n=self.span(key)
        self.stream.seek(p);head=self.stream.read(24)
        require(head[:8]==b'\x89PNG\r\n\x1a\n'and head[12:16]==b'IHDR','PNG signature')
        w,h=struct.unpack('>II',head[16:24])
        require(0<w<=4096 and 0<h<=4096,'PNG bounds')
        if (key,'p')not in self.resolved:self.texels+=w*h
        return [self.resource(key,'p'),w,h,*wrap]

    def draws(self):
        g=self.doc;found=set();seq=[]
        def visit(i):
            require(i not in found,'Repeated content node')
            found.add(i)
            node=g['nodes'][i]
            if 'camera' in node:return
            fail_if_transformed(node)
            if 'mesh'in node:seq.append(node['mesh'])
            for j in node.get('children',[]):visit(j)
        for i in g['scenes'][g.get('scene',0)]['nodes']:visit(i)
        require(sorted(seq)==list(range(len(g['meshes']))),'Missing or multiplied scene batches')
        batches=[]
        for mesh in g['meshes']:
            prim,=mesh['primitives']
            require(prim.get('mode',4)==4 and not prim.get('extensions'),'Indexed TRIANGLES required')
            attrib=prim['attributes']
            require(set(attrib)<={'POSITION','TEXCOORD_0','COLOR_0'},'Unexpected PBR attributes')
            position,nv,p=self.attr('position',attrib['POSITION'])
            index,nn,q=self.attr('index',prim['indices'])
            require(nn%3==0 and 2<nv<65536,'Index shape')
            batch=dict(nv=nv,nt=nn//3,p=position[0],i=index[0],runs=mesh['extras']['ranges'])
            for key,label in [('TEXCOORD_0','uv'),('COLOR_0','colour')]:
                if key in attrib:
                    a,n,k=self.attr(label,attrib[key])
                    require(n==nv,label+' count')
                    batch[label]=a
            mat=g['materials'][prim['material']]
            require('KHR_materials_unlit'in mat.get('extensions',{}),'PBR batch')
            state=mat.get('alphaMode','OPAQUE')
            require(state in ('OPAQUE','BLEND','MASK'),'Unknown alpha mode')
            surface=mat['pbrMetallicRoughness']
            if 'baseColorTexture'in surface:
                require('uv'in batch,'Missing UVs')
                batch['tex']=self.texture(surface['baseColorTexture'])
            batch.update(base=surface.get('baseColorFactor',[1,1,1,1]),sides=bool(mat.get('doubleSided',False)),
                         mode=state,cut=mat.get('alphaCutoff',.5))
            self.parts.add(self.raw(p),self.raw(q),batch['runs'])
            batches.append(batch)
        return batches
