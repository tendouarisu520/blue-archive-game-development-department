"""Install an immediately interactive project entry using the verified portable model."""
from pathlib import Path
import argparse,html,hashlib,json

def entry(root):
    base='Front/Finish/Pocket/'
    source=root/base/'GDD_Walk.html'
    slots=[
        ('Front/Finish/GDD_Room.html','量尺寸与拆看构件'),
        ('Front/Finish/GDD_Plan.html','查看布景图纸'),
        ('Front/Finish/GDD_Harness.html','追踪插头与连线'),
        ('GDD_Sources.html','核对参考资料')]
    assert (root/'GDD.blend').is_file()
    assert all((root/t).is_file()for t,_ in slots)
    original=source.read_text('utf-8-sig')
    def replace_one(s,k,v):
        assert s.count(k)==1,k
        return s.replace(k,v)
    label='<button id="help2" class="option" data-icon="help">操作说明</button>'
    nav='<div class="extras"><strong>可编辑模型</strong><code>GDD.blend</code><p>用 Blender 打开根目录的工程，即可编辑完整网格、材质与灯光。</p>'
    for url,name in slots:
        nav+=f'<a target="_blank" rel="noopener" href="{html.escape(url)}">{html.escape(name)}<span aria-hidden="true">↗</span></a>'
    nav+='</div>'
    css="""
.extras{border-top:1px solid var(--line);padding-top:14px;margin-top:10px;font-size:13px}
.extras code{margin-left:12px;color:var(--blue);font:13px var(--mono)}
.extras a{color:var(--ink);text-decoration:none;padding:9px 6px;display:flex;justify-content:space-between;align-items:center;border-radius:6px}
.extras a:hover{background:var(--tint);color:var(--blue)}
.extras p{margin-bottom:5px}
"""
    out=replace_one(original,"script.src='WalkData/'","script.src='"+base+"WalkData/'")
    out=replace_one(out,'请将 WalkData 文件夹放回网页旁边，然后重试。','请保留 Front/Finish/Pocket/WalkData 的相对位置。')
    out=replace_one(out,label,label+nav)
    out=replace_one(out,'</style>',css+'</style>')
    start='<script id="manifest" type="application/json">'
    payload=lambda s:s.split(start,1)[1].split('</script>',1)[0]
    assert payload(original)==payload(out)
    c=json.loads(payload(out))
    assert len(c['cameras'])==len(c['previews'])==84 and len(c['frames'])==2
    assert len(list((root/base/'WalkData').glob('*.js')))>200
    dest=root/'index.html'
    raw=out.encode('utf-8')
    if dest.is_file() and dest.read_bytes()!=raw:raise FileExistsError(dest)
    if not dest.is_file():
        temp=dest.with_name('index.html.partial')
        with temp.open('xb')as f:f.write(raw)
        temp.rename(dest)
    assert dest.read_bytes()==raw
    print('ROOM',len(raw),hashlib.sha256(raw).hexdigest())

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('output',type=Path)
    entry(p.parse_args().output.resolve(strict=True))
