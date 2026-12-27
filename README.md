# 蔚蓝档案 · 游戏开发部

一间能走进去、也能在 Blender 里重新布置的部室。站在入口可以看到棋盘格地砖、游戏机和粉色窗帘。绕到窗边回头看，蓝色储物柜、沙发和门墙在同一套三维空间里。

**[下载可编辑模型 GDD.blend](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/GDD.blend)**　·　**[下载离线漫游](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/GDD_Walk.zip)**　·　[所有模型和源码](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/tag/v1.0.0)

| 午后 | 深夜 |
| --- | --- |
| ![从游戏机旁望向窗帘](docs/Day.jpg) | ![夜间屏幕照亮地毯和座椅](docs/Night.jpg) |

## 走进房间

下载并解压 **GDD_Walk.zip**，用支持 WebGL 2 的浏览器打开 **GDD_Walk.html**。也可以下载整个仓库并打开根目录的同名文件。请把 WalkData 文件夹留在网页旁边。无需起服务器，离线也能用。

| 操作 | 效果 |
| --- | --- |
| G | 从门口进入，拖动鼠标环顾 |
| W A S D · Q E | 平移和升降，按住 Shift 加速 |
| 单击 · 靠近 · 隐去 | 选取部件、观察近处或移开遮挡 |
| M | 在光照材质、白模和三角网格之间切换 |
| 1 · 2 | 原地切换午后与深夜 |
| R · Shift + R | 还原当前机位或回到主视角 |
| H · F | 收起界面或全屏 |

浏览器有 84 个透视机位。选 **ZA** 看沙发，选 **V** 看接线，选 **YJ** 看蓝椅缝线。可以穿过家具检查内部。实时显示用精简网格，阴影和反射已预先计算。选中遮挡菜单中的透明表面选项可检查玻璃。

## 在 Blender 里编辑

用 Blender 4.5.4 LTS 打开 **GDD.blend**。155 张图像已经打包，可单独复制工程。右上角选择午后或深夜，小键盘 0 切换相机视图。工程另有一台全景相机。正常编辑不需要运行脚本。需要快速切机位、调整景深和成组灯光时，可选用[开发部面板](Tools/README.md)。

房间按 3.60 米开间、6.40 米进深、3.00 米净高重建，地砖节距为 480 毫米。尺寸依照多幅画面的共同参照估计，背面与遮挡部分做了补全。机位 V 的近裁切从 6 毫米改到 52 毫米，让镜头避开身前的掌机外壳。上传副本只改写了本机路径，网格、UV、物件变换、灯光和嵌入图像均已与本地工作副本核对。

## 下载与选用

| 文件 | 用途 |
| --- | --- |
| [GDD_Finish.glb](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/GDD_Finish.glb) | 完整材质模型，13,911,248 个三角面，可导入其他三维软件 |
| [GDD_Day.glb](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/GDD_Day.glb) · [GDD_Night.glb](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/GDD_Night.glb) | 两个自带光照的独立模型，各 3,262,418 个三角面 |
| [GDD_Afterclass.blend](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/GDD_Afterclass.blend) | 另一组剧情摆位，含围坐和窗格两个场景 |
| [GDD_Props.blend](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/GDD_Props.blend) · [独立道具 GLB](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/GDD_Props_GLB.zip) | 单独使用道具。早期资产的个别细节与最终布景有差别 |
| [GDD_Source.zip](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/GDD_Source.zip) · [便携几何工具](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/GDD_Pocket_Geometry_Source.zip) | 建模、印花、相机标定和照明计算源码。部分复核脚本针对原始构建文件的校验值 |
| [SHA256SUMS.txt](https://github.com/tendouarisu520/blue-archive-game-development-department/releases/download/v1.0.0/SHA256SUMS.txt) | 下载后的完整性校验表 |

仓库包含[漫游程序源码](src/pocket_walk)、[相机数据](Measurements/WorkingViews.json)和[预光照模型检查结果](Measurements/Files.csv)。可在仓库根目录运行 `node src/pocket_walk/verify.cjs . Measurements/WorkingViews.json` 核对模型数据包和相机投影。

## 设计依据

这是非官方三维布景重建。资料整理保留了 147 条公开链接和 21 组游戏内线索。下载仓库后可打开 **GDD_Sources.html** 按物件和画面查找，也可在线查看[来源与用途表](ReferenceLinks.csv)。主要依据包括[国服剧情](https://bluearchive-cn.com/news/224)、[日服主题家具与模型房](https://bluearchive.jp/news/newsJump/315)和[国服家具互动说明](https://www.bilibili.com/opus/1024813558713548836)。原作名称、美术和各参考资料的权利归相应权利人所有。
