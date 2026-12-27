# 部室漫游

GDD_Walk 是配套便携光照模型的本地观察页。用户只需要同一目录里的 GDD_Walk.html 与 WalkData/，没有服务端、网络下载或外部字体。使用支持 WebGL 2 的桌面浏览器双击打开。两种光照在模型制作时分别烘焙，视角变动不重新计算光影、景深或反射。

- 双击网页默认看午后。链接尾部的 #D 指午后，#N 指深夜。链接还可直接指定取景位置，例如 #D-V 查看接线口，#D-YJ 查看蓝椅明线，#N-ZA 查看夜间沙发和门。移动后复制网址会回到对应的原机位。
- 列表中的缩略图来自这两个实际 GLB 的 168 张透视图。用取景位置标题旁的方格按钮可切成纯文字列表。
- 机位列表包含所有透视镜头。原画幅保留镜头移轴，部分机位的主点在成片之外。选择延展至窗口可从同一投影中心看到画幅外的区域。
- 按 **G** 从门边进入，左键拖动环顾。按住 **W A S D** 沿水平面移动，**Q E** 升降，按住 Shift 加速。移动范围限制在室内，可穿过家具观察内部。按 **R** 回到当前机位，Shift + R 回到正面。
- 按 **M** 或用上方的模型按钮循环切换光照材质、白模和三角网格。触屏用户打开右上角设置也能选择。白模按几何平面法线着色。网格直接读取便携模型的三角面索引，透明层不叠线，移动时暂隐。原始编辑拓扑请看 Blender 工程。
- 拖动环绕焦点，环顾可原地改变朝向。右键拖动平移，滚轮推拉。触屏可用双指平移和捏合。
- 点选物品后可继续靠近或将其隐去。遮挡菜单还可裁去近处前景、选中透明表面，或恢复隐去的部件。裁剪比例以当前对焦深度为准，不会改动几何。
- 设备没有 WebGL 2、分片缺失或主动选择静帧时，使用可缩放的内嵌 A 机位图。切换时间可对比两张成片。收藏、隐藏和视角记录只在本次页面中保留。

## 重建网页

构建工具只依赖 Python 3.11 及以上的标准库，运行时使用原生 WebGL 2。输入是本项目 pack.py 的静态单材质分批 GLB。顶点按世界米制坐标排列，所有材质使用 KHR_materials_unlit。以下示例从本目录运行，替换各输入路径即可。

~~~powershell
& $Python -B build.py --day $Day --night $Night --index $Index --views $Views --fallback-day $DayStill --fallback-night $NightStill --out stage --report tmp/build.json
~~~

- Day 和 Night 分别指 GDD_Day.glb 和 GDD_Night.glb。
- 要重建缩略图，按总源码 work/pocket_review/LIGHTING.md 的全机位检查生成 sweep/ 与 inspection/，然后增加 --thumbs 指向这两个文件夹所在的共同目录。此步骤需要 Pillow。省略时保留文字列表。
- Index 选填。支持本项目的 index.json、labels.jsonl 或 scene.json。未提供时，点选提示保留部件编号。
- Views 使用便携版附带的 WorkingViews.json。V 保持原投影，近裁切距离改为 52 毫米，避免管体遮满镜头。提供时逐台对照相机矩阵、焦距、主点和裁幅。省略时用每台 GLB 相机附带的完整移轴窗口与裁幅反推。
- DayStill 和 NightStill 选填。正式包建议提供 A 机位日夜 JPEG 或 PNG。原文件嵌入 HTML 以便在缺少 WalkData 时仍能查看。
- 建议向新目录构建。脚本只写入目标目录和指定的报告文件，不清理无关旧内容。Windows 可通过 guard.py 设置单核和提交量上限，参数为 MiB。此辅助脚本将子进程工作目录切换到本目录，临时文件留在 tmp/。

项目根目录的 index.html 加载 Front/Finish/Pocket/WalkData。完整工程发布后从源码目录运行 python -B work/pocket_walk/entry.py outputs 即可在空缺位置创建此入口。独立浏览时仍只需 GDD_Walk.html 和 WalkData。

## 数据与显示

每个原始 bufferView 按用途与 SHA-256 去重。相同的日夜网格、索引、UV、顶点色或纹理只存一份。每个本地 JS 分片承载不超过 896 KiB 二进制数据。生成后逐片反解、核对长度与 CRC，再按原视图恢复并比较 SHA-256。原始 PNG、归一化 16 位颜色、浮点和定点 UV、索引内容不改动。切换时段时保留相同的显存资源，仅替换有差异的部分。

渲染按 sRGB 采样 PNG，在线性空间乘顶点色与材质系数，使用 sRGB 渲染目标合成，最后按 sRGB 传递函数送往屏幕。没有额外曝光、灯光、雾化、对比曲线或滤色。透明层按各源部件包围盒中心的视深排序，双面透明壳先背后正。相交薄层处可能与逐采样排序的软件验片不同。使用归一化相机轴向深度的单调函数提高微小贴片的遮挡精度，不改变投影比例。

自动模式结合设备与纹理总量控制显存。支持时启用多重采样、三线性缩小与各向异性过滤。低显存模式只在上传时降低最大图版的分辨率。原片始终完整保存在本地分片中。精细模式优先使用原图，受显卡的最大尺寸限制。交互中暂时降低光栅尺寸，停下后重绘静态高质量画面。缺少可用图形上下文时回到静帧。

按 GLB 中每批的源节点面区间生成可选择范围。点击时先以保守包围框过滤，再用独立单像素整数颜色缓冲器按原三角形深度取最近节点与深度。左栏小图从模型离地 0.255、0.786 米的两道水平截线取得，用于指示相机位置与视线方向。未用于比例读数。

## 验证

verify.cjs 使用 Node.js 18+ 对生成包做静态复核，涵盖分片、顶点格式、索引长度、相机投影、单像素拾取窗口、焦点旋转与滚轮锚点。可选的第三个参数是原始标定表。

~~~powershell
node verify.cjs stage $Views
~~~

probe.py 可在 tmp/fixture 生成 10 面测试件。各色块是数值校验输入，分别覆盖纹理 UV 方向、线性顶点色、透明混合与 0.05 毫米薄层。用 --study 可构建有明显校样标记的测试页。两个真实校样即使都为午后，也只显示为甲和乙。

~~~powershell
& $Python -B probe.py --views $Views
& $Python -B build.py --day tmp/fixture/day.glb --night tmp/fixture/night.glb --views $Views --fallback-day tmp/fixture/day.png --fallback-night tmp/fixture/night.png --out tmp/probe --study
node verify.cjs tmp/probe $Views
~~~

可选的 edge_test.cjs 仅供制作阶段验收，需另有本地 Playwright Core 和 Microsoft Edge。使用临时配置目录、离线上下文和软件渲染，验证桌面、触摸、无图形上下文或缺少分片的不同情形。probe.py --check 可使用 Pillow 复查保存图中的像素。正式网页不包含或依赖此测试环境。
