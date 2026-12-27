"""Build a self-starting, network-free WebGL2 viewer from two Pocket GLBs."""
from __future__ import annotations
import argparse
import base64
from contextlib import ExitStack
import hashlib
import json
from pathlib import Path
import zlib
from book import Book,Parts,names,read,require,sha,CORNER

HERE=Path(__file__).resolve().parent
ASSETS='WalkData'
PAGE='GDD_Walk.html'
SOURCES=('lens.js','data.js','stage.js','walk.js')
LIMIT=896*1024
BLOCK=128*1024


def encode(value):
    return json.dumps(value,ensure_ascii=False,allow_nan=False,separators=(',',':')).replace('<','\\u003c')


def digest(handle,start,n):
    handle.seek(start)
    h=hashlib.sha256()
    while n:
        chunk=handle.read(min(n,BLOCK))
        require(chunk,'Short buffer')
        h.update(chunk)
        n-=len(chunk)
    return h.hexdigest()


class Library:
    """Hash entire views, pack shared pages first, never re-encode any accessor."""
    def __init__(self):
        self.byhash={}
        self.items=[]
        self.pages=[]
        self.pending=bytearray()
        self.reused=0

    def use(self,path,fp,p,n,kind,time):
        tag=(kind,digest(fp,p,n))
        if tag in self.byhash:
            rid=self.byhash[tag]; row=self.items[rid]
            require(row['length']==n,'Conflicting view length')
            row['times']|=1<<time
            self.reused+=n
            return rid
        rid=len(self.items)
        self.byhash[tag]=rid
        self.items.append(dict(path=path,offset=p,length=n,kind=kind,sig=tag[1],times=1<<time,parts=[]))
        return rid

    def flush(self):
        if not self.pending:return
        raw=self.pending;key=hashlib.sha256(raw).hexdigest()[:28]
        dest=self.directory/(key+'.js')
        # Literal data only. The caller checks the requested key, length and CRC.
        content=b'GW("'+key.encode('ascii')+b'","'+base64.b64encode(raw)+b'");\n'
        if not dest.exists()or dest.read_bytes()!=content:
            temp=dest.with_suffix('.pending')
            temp.write_bytes(content);temp.replace(dest)
        self.pages.append([key,len(raw),zlib.crc32(raw)])
        self.pending=bytearray()

    def write(self,folder):
        self.directory=folder
        folder.mkdir(parents=True,exist_ok=True)
        with ExitStack()as stack:
            handles={}
            for mask in (3,1,2):
                for group in ('buffer','image'):
                    for entry in self.items:
                        if entry['times']!=mask or (group=='image')!=(entry['kind']=='p'):continue
                        path=entry['path']
                        if path not in handles:handles[path]=stack.enter_context(path.open('rb'))
                        handle=handles[path]
                        left=entry['length'];handle.seek(entry['offset'])
                        # Keep almost every view wholly within one page.
                        if left>LIMIT-len(self.pending)and len(self.pending)>LIMIT//2:self.flush()
                        tee=hashlib.sha256()
                        while left:
                            n=min(left,LIMIT-len(self.pending))
                            chunk=handle.read(n)
                            require(len(chunk)==n,'Premature EOF')
                            tee.update(chunk)
                            entry['parts'].append([len(self.pages),len(self.pending),n])
                            self.pending.extend(chunk);left-=n
                            if len(self.pending)==LIMIT:self.flush()
                        require(tee.hexdigest()==entry['sig'],'The GLB changed while building')
                    self.flush()
        return [[item['kind'],item['length'],item['parts']]for item in self.items]

    def verify(self):
        # Decode every generated packet a second time. Confirm the digest of
        # each original GLB view across page boundaries and day/night reuse.
        previous=-1
        for entry in sorted(self.items,key=lambda e:e['parts'][0][:2]):
            h=hashlib.sha256()
            for index,off,n in entry['parts']:
                if index!=previous:
                    key,size,crc=self.pages[index]
                    code=(self.directory/(key+'.js')).read_bytes()
                    head=('GW("'+key+'","').encode()
                    require(code.startswith(head)and code.endswith(b'");\n'),'Packet envelope')
                    data=base64.b64decode(code[len(head):-4],validate=True)
                    require(len(data)==size and zlib.crc32(data)==crc and hashlib.sha256(data).hexdigest()[:28]==key,
                            'Packet verification failed')
                    previous=index
                h.update(data[off:off+n])
            require(h.hexdigest()==entry['sig'],'Different staged bytes')


def picture(stream,path):
    if path is None:return
    with path.open('rb')as src:
        header=src.read(12);src.seek(0)
        kind='jpeg'if header.startswith(b'\xff\xd8')else 'png'if header.startswith(b'\x89PNG')else None
        require(kind,'Fallback images must be PNG or JPEG')
        stream.write((' src="data:image/'+kind+';base64,').encode())
        for block in iter(lambda:src.read(49152),b''):stream.write(base64.b64encode(block))
        stream.write(b'"')


def emit(dst,manifest,covers):
    base=(HERE/'frame.html').read_text(encoding='utf8')
    css=(HERE/'case.css').read_text(encoding='utf8')
    base=base.replace('<!--STYLE-->','<style>'+css+'</style>')
    a,b=base.split('<!--DATA-->')
    a0,a=a.split('<!--COVER0-->')
    a1,a2=a.split('<!--COVER1-->')
    temp=dst.with_suffix('.pending')
    with temp.open('wb')as f:
        f.write(a0.encode());picture(f,covers[0]);f.write(a1.encode());picture(f,covers[1]);f.write(a2.encode())
        f.write(b'<script id="manifest" type="application/json">')
        # Stream the per-object data rather than constructing a second HTML copy.
        f.write(b'{')
        for j,(key,value)in enumerate(manifest.items()):
            if j:f.write(b',')
            f.write((encode(key)+':').encode())
            f.write(encode(value).encode())
        f.write(b'}</script>\n<script>\n"use strict";\n')
        for name in SOURCES:
            raw=(HERE/name).read_bytes()
            require(b'</script'not in raw.lower(),'Unsafe source terminator')
            f.write(raw);f.write(b'\n;\n')
        f.write(b'</script>');f.write(b.encode())
    temp.replace(dst)


def thumbnails(folder,views,periods):
    """Generate the camera picker only from validated projections of these GLBs."""
    import io
    from PIL import Image
    require(views is not None,'Missing camera source for contact sheet')
    labels={}
    for j,(code,book)in enumerate(zip('DN',periods)):
        info=read(folder/'inspection'/(code+'.json'))
        require(info['source']==book.summary['sha256'] and info['cameras']==sha(views),'Contact sheet belongs to a different GLB or calibration')
        require(info['edition']==('02'if j else'01'),'Wrong lighting')
        rows={r['key']:r for r in info['files']}
        require(len(rows)==len(info['files'])==len(book.cameras),'Incomplete contact sheet')
        for lens in book.cameras:
            key=lens['key'];rec=rows[key]
            name=Path(rec['name'])
            require(len(name.parts)==1 and name.suffix=='.png','Invalid preview filename')
            file=folder/'sweep'/name
            require(sha(file)==rec['sha'] and rec['objects']>1,'Missing or occluded camera preview '+key)
            with Image.open(file)as image,io.BytesIO()as encoded:
                w,h=image.size
                require(min(w,h)>160 and 45*w==64*h,'Unexpected preview frame')
                pic=image.convert('RGB').resize((160,113),Image.Resampling.LANCZOS)
                pic.save(encoded,format='WEBP',method=5,quality=84)
                labels.setdefault(key,[]).append('data:image/webp;base64,'+base64.b64encode(encoded.getvalue()).decode('ascii'))
    require(all(len(r)==2 for r in labels.values()),'Time pair missing')
    return labels


def run(opt):
    dest=opt.out.resolve()
    require(opt.day.is_file(),'Day file missing')
    require(opt.night is not None or opt.study,'A second period is required')
    nightfile=opt.night or opt.day
    labels,model=names(opt.index)
    measured=read(opt.views)['cameras']if opt.views else None
    store=Library()
    first=Parts(labels,True)
    a=Book(opt.day,0,measured,store,first,opt.study,model)
    same=nightfile.resolve()==opt.day.resolve()
    if same:
        b=a
        for r in store.items:r['times']=3
    else:
        second=Parts(labels)
        b=Book(nightfile,1,measured,store,second,opt.study,model)
        require(a.cameras==b.cameras,'Perspective tables differ across periods')
        require(first.counts==second.counts and a.extras['source']==b.extras['source'],'Different source geometry')
        require(first.table==second.table,'Day and night show different object limits')
        del second
    dest.mkdir(exist_ok=True,parents=True)
    refs=store.write(dest/ASSETS)
    store.verify()
    sizes={name:sum(k['length']for k in store.items if k['times']==mask)
           for name,mask in [('shared',3),('day',1),('night',2)]}
    catalog=dict(version=1,study=opt.study,dual=not same,
                 cameras=a.cameras,parts=first.table,scale=CORNER,locator=first.map.export(),
                 frames=[a.batches,b.batches],views=refs,pages=store.pages,
                 stats=[a.summary,b.summary],sizes=sizes)
    if getattr(opt,'thumbs',None):
        require(not same,'Need both models to index the contact prints')
        catalog['previews']=thumbnails(opt.thumbs,opt.views,(a,b))
    covers=(opt.fallback_day,opt.fallback_night)
    emit(dest/PAGE,catalog,covers)
    summary=dict(inputs=[a.summary,b.summary],cameraPreviews=2*len(catalog.get('previews',{})),pages=len(store.pages),views=len(refs),payload=sizes,
                 sha256=sha(dest/PAGE),html=(dest/PAGE).stat().st_size,
                 preview=[sha(f)if f else None for f in covers],
                 js=sum((dest/ASSETS/(key+'.js')).stat().st_size for key,n,c in store.pages),
                 verification='Reassembled all packed views. SHA256 matches the corresponding original GLB bytes.')
    if opt.report:
        opt.report.parent.mkdir(exist_ok=True,parents=True)
        opt.report.write_text(json.dumps(summary,indent=2,ensure_ascii=False)+'\n',encoding='utf8')
    print('Walk',len(a.cameras),'calibrated views,',len(first.table),'object boxes,',len(refs),'unique views')
    print('bytes',sizes,'pages',len(store.pages),'js',summary['js'],'html',summary['html'])
    print('All staged views byte-exact. Output:',dest/PAGE)
    return summary


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--day',type=Path,required=True)
    cli.add_argument('--night',type=Path)
    cli.add_argument('--views',type=Path,help='AllViews.json. If omitted, use the measured crop stored in each GLB.')
    cli.add_argument('--index',type=Path,help='Pocket index.json, geometry labels.jsonl or scene.json')
    cli.add_argument('--thumbs',type=Path,help='Directory with inspection/ and sweep/ records created from both signed GLBs')
    cli.add_argument('--fallback-day',type=Path)
    cli.add_argument('--fallback-night',type=Path)
    cli.add_argument('--out',type=Path,default=HERE/'stage')
    cli.add_argument('--report',type=Path)
    cli.add_argument('--study',action='store_true',help='Allow incomplete calibration trials. Explicitly labelled in the UI.')
    run(cli.parse_args())


if __name__=='__main__':main()
