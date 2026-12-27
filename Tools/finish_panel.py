"""游戏开发部 · GDD_Finish 局部工具，Blender 4.5 LTS。

打开本工程，在文本编辑器中手动运行一次。3D 视图按 N，打开「开发部」。
不安装插件，不在工程中增加属性，不建立后台回调。文末提供卸载函数。
"""
import math

try:
    import bpy
except ModuleNotFoundError:
    bpy = None  # 允许在普通 Python 中直接测试下面的逻辑。


SCENES = {'01': '01   /   游戏开发部   ·   午后', '02': '02   /   游戏开发部   ·   深夜'}
MARK = {'01': '日', '02': '夜'}
OLD_BOOK = '89   /   取景     Cameras'
NEW_BOOK = '98   /   细节摄影     Lenses'
ORIGINAL = tuple('ABCDEFGHIJKLMNOPQRSTUVW')
CLOSE = tuple(block + letter for block in 'XY' for letter in 'ABCDEFGHIJKLMNOPQRSTUVWYZ')
REVERSE = tuple('Z' + letter for letter in 'ABCDEFGHIJKL')
BASE_KEYS = ORIGINAL + CLOSE
KEYS = BASE_KEYS + REVERSE  # 支持的全部编号。当前工程实际提供的机位见 Session.codes。
SEAL = 'GDD_Finish/49/manual'
_session = None


class Guard(ValueError):
    """可直接显示给操作者的保护提示。"""


def uid(item):
    # ID.session_uid 在撤销后仍能标记同一个 ID。只保存数值，避免持有失效的 RNA 引用。
    return getattr(item, 'session_uid', 0) or item.as_pointer()


def local(item):
    return (item is not None and not item.library and not item.override_library
            and getattr(item, 'is_editable', True))


def split_lamp(name, phase):
    """保留同名主题的不同来源，例如「日 · 绒熊」和「光研 · 日 · 绒熊」。"""
    parts = [s.strip() for s in name.split('·')]
    mark = MARK[phase]
    if len(parts) >= 3 and parts[:2] == ['光研', mark]:
        end = 3
    elif len(parts) >= 2 and parts[0] == mark:
        end = 2
    else:
        end = 1
    return ' · '.join(parts[:end]), ' · '.join(parts[end:]) or parts[end - 1]


def watts(light):
    value = light.energy
    if light.type == 'SUN':
        return f'{value:.4g} W/m²'
    if 0 < abs(value) < .001:
        return f'{value * 1e6:.4g} μW'
    if 0 < abs(value) < 1:
        return f'{value * 1e3:.4g} mW'
    return f'{value:.4g} W'


def camera_label(obj):
    return obj.get('机位') or obj.name.partition('·')[2].strip()


def reverse_role(code):
    if code in REVERSE[:2]:
        return '剧情参考'
    return '补充取景' if code in REVERSE else ''


def read_cameras(scene):
    result = {}
    for key, ids, plate in ((OLD_BOOK, ORIGINAL, '64:45'),
                            (NEW_BOOK, CLOSE + REVERSE, '36 × 25.3125 mm')):
        collection = scene.collection.children.get(key)
        if not collection or not local(collection):
            raise Guard('没有找到本地取景集合，请打开完整的 GDD_Finish 工程')
        for obj in collection.objects:
            code = obj.name.split(' ', 1)[0]
            if obj.type != 'CAMERA' or code not in ids:
                continue
            expected = '2:1' if code == 'P' else plate
            if code in REVERSE:
                # Z 组和微距组拥有相同的胶片尺寸。保留原有光轴偏移。
                if obj.get('画幅') not in (expected, '64:45'):
                    raise Guard(f'{code} 的画幅标识已改变，请确认使用完整的反向机位组')
            elif obj.get('画幅') != expected:
                continue
            if code in result or not local(obj) or not local(obj.data):
                raise Guard(f'{code} 镜头重复或来自外部链接，请检查取景集合')
            if obj.data.type != ('PANO' if code == 'P' else 'PERSP'):
                raise Guard(f'{code} 的镜头类型已改变')
            result[code] = (obj.name, uid(obj), uid(obj.data))
    if not all(code in result for code in BASE_KEYS):
        raise Guard('本工具需要原取景集合及 X、Y 两组共 73 台相机')
    missing = [k for k in REVERSE if k not in result]
    if 0 < len(missing) < len(REVERSE):
        raise Guard('Z 组应完整包含 ZA 至 ZL，缺少 ' + '、'.join(missing))
    return result


class Lamps:
    """搜索项在整段会话中保持引用，供 Blender 枚举搜索使用。"""

    def __init__(self, scene, phase):
        self.phase = phase
        self.rows = {}
        self.groups = {}
        self.current = ''
        self.names = {}
        self.titles = {}
        self.lamp_items = []
        self.group_items = []
        objects = sorted((o for o in scene.objects if o.type == 'LIGHT' and not o.hide_render),
                         key=lambda o: o.name)
        for obj in objects:
            name = obj.name
            group, short = split_lamp(name, phase)
            self.rows[name] = (uid(obj), uid(obj.data), group, short, obj.data.type)
            self.groups.setdefault(group, []).append(name)
            key = f'L{phase}_{len(self.names)}'
            self.names[key] = name
            self.lamp_items.append((key, name, '在本时段单选此灯，并显示所在灯组'))
        for title, names in sorted(self.groups.items(), key=lambda pair: (-len(pair[1]), pair[0])):
            key = f'G{phase}_{len(self.titles)}'
            self.titles[key] = title
            self.group_items.append((key, f'{title}   ·   {len(names)} 盏', '查看分组，暂不改变功率'))

    def get(self, scene, name):
        record = self.rows.get(name)
        if record:
            obj = scene.objects.get(name)
            if (obj and obj.type == 'LIGHT' and uid(obj) == record[0] and obj.data
                    and uid(obj.data) == record[1] and obj.data.type == record[4]):
                return obj
        return None

    def writable(self, scene, name):
        obj = self.get(scene, name)
        if not obj or obj.hide_render or not local(obj) or not local(obj.data):
            return None
        data = obj.data
        if (data.users != 1 or data.animation_data or data.is_property_readonly('energy')
                or len(obj.users_scene) != 1 or not math.isfinite(data.energy)):
            return None
        return data


# 只接管画幅所需的字段。用户设置的宽度、百分比、裁切坐标和采样保持原样。
FRAME_KEYS = ('resolution_y', 'pixel_aspect_x', 'pixel_aspect_y', 'use_border', 'use_crop_to_border')


def frame(render):
    return (render.resolution_x,) + tuple(getattr(render, key) for key in FRAME_KEYS)


def fit_frame(render, code):
    if code not in KEYS:
        raise Guard('这个镜头不属于原工程的取景集合')
    width = render.resolution_x
    height = round(width * (.5 if code == 'P' else 45 / 64))
    if height < 4:
        raise Guard('当前画幅太小，请先提高渲染宽度')
    return (width, height, 1., 1., False, False)


def set_frame(render, wanted):
    if render.resolution_x != wanted[0]:
        raise Guard('宽度在操作期间已改变')
    for key, value in zip(FRAME_KEYS, wanted[1:]):
        if getattr(render, key) != value:
            setattr(render, key, value)


def save_baseline(records, key, previous, result):
    """外部改过的值成为下一轮调节的起点。相同的数字按实际 RNA 浮点回读比较。"""
    if previous == result:
        return
    baseline, last = records.get(key, (previous, previous))
    if previous != last:
        baseline = previous
    if baseline == result:
        records.pop(key, None)
    else:
        records[key] = (baseline, result)


class Session:
    def __init__(self, scenes, filename=''):
        if len(scenes) != 2:
            raise Guard('请只在双时段 GDD_Finish 工程中运行')
        self.filename = filename
        self.identity = {}
        self.frames = {}
        self.powers = {}
        self.books = {}
        for phase, name in SCENES.items():
            scene = scenes.get(name)
            if not local(scene) or scene.get('标定画幅') != '1280 × 900':
                raise Guard('未识别到游戏开发部的午后和深夜场景')
            base = scene.get('光照基底', '')
            if not isinstance(base, str) or len(base) != 64:
                raise Guard('未找到精修版的布光标识，请确认打开的是 GDD_Finish')
            cameras = read_cameras(scene)
            if phase == '01':
                self.base = base
                self.cameras = cameras
            elif self.base != base or self.cameras != cameras:
                raise Guard('两套取景集合或布光基底不一致，已停止操作')
            self.identity[phase] = uid(scene)
            self.books[phase] = Lamps(scene, phase)
        self.codes = tuple(k for k in KEYS if k in self.cameras)
        self.has_reverse = REVERSE[0] in self.cameras
        self.camera_items = []
        self.labels = {}
        for code in self.codes:
            name = self.cameras[code][0]
            camera = scene.objects[name]
            self.labels[code] = (camera_label(camera), camera.get('建议时段', ''))
            role = reverse_role(code)
            self.camera_items.append((code, name, (role + ' · ' if role else '') +
                                      '跳转并匹配画幅，保持当前时段'))

    def match(self, scene):
        if scene is None:
            return False
        phase = scene.name[:2]
        return (scene.name == SCENES.get(phase) and uid(scene) == self.identity[phase]
                and scene.get('光照基底') == self.base and local(scene))

    def target(self, scenes, phase):
        scene = scenes.get(SCENES.get(phase, ''))
        if not self.match(scene) or len(scenes) != 2:
            raise Guard('当前文件或工程结构已变，请在正确的工程中重新运行脚本')
        return scene

    def camera(self, scene, code):
        row = self.cameras.get(code)
        if row:
            obj = scene.objects.get(row[0])
            if (obj and obj.type == 'CAMERA' and uid(obj) == row[1] and obj.data
                    and uid(obj.data) == row[2] and local(obj) and local(obj.data)
                    and obj.data.type == ('PANO' if code == 'P' else 'PERSP')):
                if code == 'P' and getattr(obj.data, 'panorama_type', '') != 'EQUIRECTANGULAR':
                    raise Guard('P 机位的全景类型已改动，保留现有画幅')
                return obj
        raise Guard(f'{code} 机位已被替换、改名或移出本场景')

    def code(self, scene):
        camera = scene.camera
        if camera:
            key = camera.name.split(' ', 1)[0]
            ref = self.cameras.get(key)
            if ref and ref[1] == uid(camera):
                return key
        return ''

    def jump(self, context, code='', phase=''):
        source = context.scene
        if not self.match(source):
            raise Guard('当前场景已改变')
        code = code or self.code(source)
        if not code:
            raise Guard('请先选用本工程中的机位')
        phase = phase or source.name[:2]
        dest = self.target(context.blend_data.scenes, phase)
        cam = self.camera(dest, code)
        old_cam, old_frame = dest.camera, frame(dest.render)
        new_frame = fit_frame(dest.render, code)
        space = context.space_data
        if space and space.type == 'VIEW_3D':
            if space.use_local_camera or space.local_view or space.region_quadviews:
                raise Guard('请先退出局部相机、局部视图或四视图')
        else:
            space = None
        try:
            if source != dest:
                context.window.scene = dest
            if context.window.scene != dest:
                raise Guard('当前窗口无法切换场景')
            dest.camera = cam
            set_frame(dest.render, new_frame)
            if frame(dest.render) != new_frame or dest.camera != cam:
                raise Guard('画幅或镜头受到限制，已取消切换')
            if space and space.region_3d:
                space.camera = cam
                space.region_3d.view_perspective = 'CAMERA'
        except Exception:
            dest.camera = old_cam
            set_frame(dest.render, old_frame)
            if context.window.scene != source:
                context.window.scene = source
            raise
        save_baseline(self.frames, phase, old_frame, new_frame)

    def restore_frames(self, scenes):
        changed = []
        for phase, (base, last) in self.frames.items():
            render = self.target(scenes, phase).render
            if frame(render) == last:
                changed.append((render, base, last))
        try:
            for render, base, last in changed:
                set_frame(render, base)
                if frame(render) != base:
                    raise Guard('画幅受限，未还原')
        except Exception:
            for render, base, last in changed:
                set_frame(render, last)
            raise
        skipped = len(self.frames) - len(changed)
        self.frames.clear()
        return len(changed), skipped

    def change(self, scenes, phase, group, ev):
        scene = self.target(scenes, phase)
        book = self.books[phase]
        if not group or group != book.current or group not in book.groups:
            raise Guard('请先确认当前灯组')
        if not math.isfinite(ev) or not 0 < abs(ev) <= 3:
            raise Guard('请选择非零的调整量，每次不超过 3 EV')
        jobs = []
        for name in book.groups[group]:
            data = book.writable(scene, name)
            if data and data.energy != 0.:
                jobs.append(((phase, name), data, data.energy, data.energy * 2.**ev))
        writes = write_energy(jobs)
        for key, before, after in writes:
            save_baseline(self.powers, key, before, after)
        return len(writes), len(book.groups[group]) - len(writes)

    def restore_powers(self, scenes, phase=None, group=None):
        jobs, keys = [], []
        for key, (base, last) in self.powers.items():
            side, name = key
            book = self.books[side]
            if phase is not None and (phase != side or book.rows[name][2] != group):
                continue
            keys.append(key)
            data = book.writable(self.target(scenes, side), name)
            if data and data.energy == last:
                jobs.append((key, data, last, base))
        writes = write_energy(jobs)
        for key in keys:
            self.powers.pop(key)
        return len(writes), len(keys) - len(writes)


def write_energy(jobs):
    """整批写入成功后才更新还原记录。保留 Blender 实际存储的单精度值。"""
    done = []
    try:
        for key, light, old, target in jobs:
            if light.energy != old or not math.isfinite(target):
                raise Guard('灯具状态已变化，未执行本次调整')
            light.energy = target
            done.append((key, old, light.energy))
            if not math.isclose(light.energy, target, rel_tol=2.e-6):
                raise Guard('功率超出可用范围，已取消本轮调整')
    except Exception:
        for i, (_, original, _) in enumerate(done):
            jobs[i][1].energy = original
        raise
    return [edit for edit in done if edit[1] != edit[2]]


def select_lamp(context, obj):
    if obj is None:
        raise Guard('此灯已被替换、改名或移走')
    layer = context.view_layer
    space = context.space_data
    viewport = space if space and space.type == 'VIEW_3D' else None
    if (obj.hide_select or any(c.hide_select for c in obj.users_collection)
            or not obj.visible_get(view_layer=layer, **({'viewport': viewport} if viewport else {}))):
        raise Guard('此灯被隐藏、隔离或锁定，已保留原选择')
    if viewport and obj not in context.selectable_objects:
        raise Guard('当前视图不能选择此灯')
    old = layer.objects.active
    earlier = tuple(context.selected_objects or ())
    try:
        obj.select_set(True, view_layer=layer)
        if not obj.select_get(view_layer=layer):
            raise Guard('当前视图无法选择此灯')
        layer.objects.active = obj
        for other in earlier:
            if other != obj:
                other.select_set(False, view_layer=layer)
    except Exception:
        if obj not in earlier:
            obj.select_set(False, view_layer=layer)
        for other in earlier:
            other.select_set(True, view_layer=layer)
        layer.objects.active = old
        raise


def focus_lamp(space, obj):
    if not space or space.type != 'VIEW_3D' or not space.region_3d:
        raise Guard('请在 3D 视图中定位')
    if (space.region_quadviews or space.local_view or space.lock_camera
            or space.lock_object or space.lock_cursor):
        raise Guard('视图已锁定或隔离，未移动视角')
    size = obj.data.size if obj.data.type == 'AREA' else .36
    if obj.data.type == 'AREA' and obj.data.shape in {'RECTANGLE', 'ELLIPSE'}:
        size = max(size, obj.data.size_y)
    region = space.region_3d
    region.view_perspective = 'PERSP'
    region.view_location = obj.matrix_world.translation
    region.view_distance = max(.45, min(4., 2.6 * size))


def active(context):
    if not (_session and context and context.window and context.mode == 'OBJECT'):
        return False
    scenes = context.blend_data.scenes
    return (context.blend_data.filepath == _session.filename and len(scenes) == 2
            and _session.match(context.scene)
            and all(_session.match(scenes.get(n)) for n in SCENES.values()))


def book_of(context):
    return _session.books[context.scene.name[:2]]


def camera_items(self, context):
    return _session.camera_items if _session else []


def group_items(self, context):
    return book_of(context).group_items if active(context) else []


def lamp_items(self, context):
    return book_of(context).lamp_items if active(context) else []


class Action:
    @classmethod
    def poll(cls, context):
        return active(context) and not getattr(context.window_manager, 'is_interface_locked', False)

    def search(self, context):
        context.window_manager.invoke_search_popup(self)
        return {'RUNNING_MODAL'}

    def execute(self, context):
        try:
            done = self.apply(context)
        except (ValueError, KeyError, ReferenceError, RuntimeError, TypeError, OverflowError) as err:
            self.report({'WARNING'}, str(err))
            return {'CANCELLED'}
        if context.area:
            context.area.tag_redraw()
        return {'FINISHED'} if done is not False else {'CANCELLED'}

    def count(self, title, pair):
        changed, skipped = pair
        text = f'{title} {changed} 项'
        if skipped:
            text += f'，保留 {skipped} 项已修改、已锁定或无变化的值'
        self.report({'INFO'} if changed else {'WARNING'}, text)
        return bool(changed)


if bpy:
    from bpy.props import StringProperty, EnumProperty, BoolProperty, FloatProperty

    class GDD49_OT_camera(Action, bpy.types.Operator):
        bl_idname = 'gdd49.camera'
        bl_label = '切换机位或时段'
        bl_description = '保留当前渲染宽度和百分比，匹配画幅。建议时段不自动切换'
        bl_options = {'UNDO'}
        bl_property = 'choice'
        choice: EnumProperty(name='查找机位', items=camera_items, options={'SKIP_SAVE'})
        code: StringProperty(options={'SKIP_SAVE'})
        phase: StringProperty(options={'SKIP_SAVE'})

        def invoke(self, context, event):
            if self.code or self.phase:
                return self.execute(context)
            return self.search(context)

        def apply(self, context):
            _session.jump(context, self.code or ('' if self.phase else self.choice), self.phase)


    class GDD49_OT_restore_frame(Action, bpy.types.Operator):
        bl_idname = 'gdd49.restore_frame'
        bl_label = '还原原画幅'
        bl_description = '恢复两景中由面板改过的画幅，保持当前镜头。跳过之后手动改过画幅的场景'
        bl_options = {'UNDO'}

        def apply(self, context):
            return self.count('已还原画幅', _session.restore_frames(context.blend_data.scenes))


    class GDD49_OT_group(Action, bpy.types.Operator):
        bl_idname = 'gdd49.group'
        bl_label = '浏览灯组'
        bl_description = '按真实灯名前缀搜索灯组，仅显示该组的灯具和调整按钮'
        bl_property = 'choice'
        choice: EnumProperty(name='灯组', items=group_items, options={'SKIP_SAVE'})
        title: StringProperty(options={'SKIP_SAVE'})

        def invoke(self, context, event):
            return self.execute(context) if self.title else self.search(context)

        def apply(self, context):
            book = book_of(context)
            title = self.title or book.titles.get(self.choice)
            if title not in book.groups:
                raise Guard('请在当前时段重新选择灯组')
            book.current = title


    class GDD49_OT_lamp(Action, bpy.types.Operator):
        bl_idname = 'gdd49.lamp'
        bl_label = '单独选择灯具'
        bl_description = '仅选中这一盏，设为活动物体。镜头和灯光参数保持不变'
        bl_options = {'UNDO'}
        bl_property = 'choice'
        choice: EnumProperty(name='灯名', items=lamp_items, options={'SKIP_SAVE'})
        lamp: StringProperty(options={'SKIP_SAVE'})

        def invoke(self, context, event):
            return self.execute(context) if self.lamp else self.search(context)

        def apply(self, context):
            book = book_of(context)
            name = self.lamp or book.names.get(self.choice)
            obj = book.get(context.scene, name)
            select_lamp(context, obj)
            book.current = book.rows[name][2]


    class GDD49_OT_locate(Action, bpy.types.Operator):
        bl_idname = 'gdd49.locate'
        bl_label = '定位活动灯'
        bl_description = '显示活动灯所在的分组。聚焦时退出相机视图，只移动观察视点'
        focus: BoolProperty(options={'SKIP_SAVE'})

        def apply(self, context):
            book = book_of(context)
            obj = context.view_layer.objects.active
            if not obj or book.get(context.scene, obj.name) != obj:
                raise Guard('请先选择本时段的一盏灯')
            if self.focus:
                focus_lamp(context.space_data, obj)
            book.current = book.rows[obj.name][2]


    class GDD49_OT_exposure(Action, bpy.types.Operator):
        bl_idname = 'gdd49.exposure'
        bl_label = '调整整组灯具功率'
        bl_description = '只改变指定灯组的功率。+1 EV 为两倍，−1 EV 为一半'
        bl_options = {'UNDO'}
        group: StringProperty(options={'SKIP_SAVE'})
        phase: StringProperty(options={'SKIP_SAVE'})
        ask: BoolProperty(options={'SKIP_SAVE'}, default=True)
        ev: FloatProperty(name='增减 EV', default=.5, min=-3, max=3, precision=3, step=10,
                          options={'SKIP_SAVE'})

        def invoke(self, context, event):
            if not self.ask:
                return self.execute(context)
            return context.window_manager.invoke_props_dialog(self, width=310)

        def draw(self, context):
            self.layout.label(text=self.group, icon='LIGHT_DATA')
            self.layout.prop(self, 'ev')
            self.layout.label(text=f'确认后将整组功率乘以 {2.**self.ev:.4g}')

        def apply(self, context):
            if self.phase != context.scene.name[:2]:
                raise Guard('时段已经改变，请重新确认')
            result = _session.change(context.blend_data.scenes, self.phase, self.group, self.ev)
            return self.count(f'调光 {self.ev:+.3f} EV', result)


    class GDD49_OT_restore_power(Action, bpy.types.Operator):
        bl_idname = 'gdd49.restore_power'
        bl_label = '还原本轮功率'
        bl_description = '只还原仍为面板最后写入值的灯。跳过后来手动改动、共享、动画或替换的灯'
        bl_options = {'UNDO'}
        group: StringProperty(options={'SKIP_SAVE'})
        both: BoolProperty(options={'SKIP_SAVE'})

        def apply(self, context):
            book = book_of(context)
            if not self.both and (not self.group or self.group != book.current):
                raise Guard('灯组已经改变，请重新确认')
            result = _session.restore_powers(context.blend_data.scenes,
                                              None if self.both else book.phase, self.group)
            return self.count('已还原功率', result)



    class CameraMenu:
        def draw(self, context):
            if not active(context):
                return
            layout = self.layout
            layout.operator_context = 'EXEC_DEFAULT'
            now = _session.code(context.scene)
            for key in self.lens_ids:
                if key not in _session.labels:
                    continue
                if key in ('ZA', 'ZC'):
                    layout.label(text=reverse_role(key))
                label, suggested = _session.labels[key]
                icon = ('CHECKMARK' if key == now else 'WORLD' if suggested == '深夜'
                        else 'LIGHT_SUN' if suggested == '午后' else 'CAMERA_DATA')
                layout.operator('gdd49.camera', text=f'{key}   {label}', icon=icon).code = key


    class GDD49_MT_classic(CameraMenu, bpy.types.Menu):
        bl_label = '原始机位 · A 至 W'
        lens_ids = ORIGINAL


    class GDD49_MT_close_x(CameraMenu, bpy.types.Menu):
        bl_label = '细节摄影 · X'
        lens_ids = CLOSE[:25]


    class GDD49_MT_close_y(CameraMenu, bpy.types.Menu):
        bl_label = '细节摄影 · Y'
        lens_ids = CLOSE[25:]


    class GDD49_MT_reverse(CameraMenu, bpy.types.Menu):
        bl_label = '反向机位 · ZA 至 ZL'
        lens_ids = REVERSE


    class Shelf:
        bl_space_type = 'VIEW_3D'
        bl_region_type = 'UI'
        bl_category = '开发部'

        @classmethod
        def poll(cls, context):
            return active(context)


    class GDD49_PT_camera(Shelf, bpy.types.Panel):
        bl_label = '时段与机位'
        _finish_token = SEAL

        @staticmethod
        def stop():
            unregister()

        def draw(self, context):
            layout = self.layout
            layout.operator_context = 'INVOKE_DEFAULT'
            scene = context.scene
            current = _session.code(scene)
            row = layout.row(align=True)
            row.enabled = bool(current)
            for phase, title, icon in [('01', '午后', 'LIGHT_SUN'), ('02', '深夜', 'WORLD')]:
                op = row.operator('gdd49.camera', text=title, icon=icon,
                                  depress=scene.name.startswith(phase))
                op.phase = phase

            box = layout.box()
            if current:
                label, phase = _session.labels[current]
                box.label(text=f'{current}   {label}', icon='CAMERA_DATA')
                if current != 'P':
                    data = scene.camera.data
                    caption = f'{data.lens:.3g} mm'
                    if data.dof.use_dof:
                        caption += f'   f/{data.dof.aperture_fstop:.3g}'
                    if phase:
                        caption += '   ·   建议' + phase
                    box.label(text=caption)
            else:
                box.label(text='请先选用下方机位', icon='INFO')
            render = scene.render
            box.label(text=f'{render.resolution_x} × {render.resolution_y}   ·   {render.resolution_percentage}%')
            row = box.row(align=True)
            col = row.column(align=True)
            col.enabled = bool(current)
            col.operator('gdd49.camera', text='匹配 2:1' if current == 'P' else '匹配 64:45').code = current
            col = row.column(align=True)
            col.enabled = bool(_session.frames)
            col.operator('gdd49.restore_frame', text='还原画幅', icon='LOOP_BACK')

            row = layout.row(align=True)
            for key, title in [('A', 'A 主视角'), ('P', 'P 全景')]:
                row.operator('gdd49.camera', text=title, depress=key == current).code = key
            row.operator('gdd49.camera', text='搜索', icon='VIEWZOOM')
            row = layout.row(align=True)
            row.menu('GDD49_MT_classic', text='A–W')
            if _session.has_reverse:
                row.menu('GDD49_MT_reverse', text='反向 Z')
                row = layout.row(align=True)
            row.menu('GDD49_MT_close_x', text='细节 X')
            row.menu('GDD49_MT_close_y', text='细节 Y')


    class GDD49_PT_lights(Shelf, bpy.types.Panel):
        bl_label = '灯具与调光'

        def draw(self, context):
            layout = self.layout
            layout.operator_context = 'INVOKE_DEFAULT'
            scene, book = context.scene, book_of(context)
            row = layout.row(align=True)
            row.label(text=f'{len(book.rows)} 盏灯   ·   {len(book.groups)} 组')
            row = layout.row(align=True)
            row.operator('gdd49.group', text='查灯组', icon='VIEWZOOM')
            row.operator('gdd49.lamp', text='查单灯', icon='LIGHT_DATA')
            active_obj = context.view_layer.objects.active
            if active_obj and book.get(scene, active_obj.name) == active_obj:
                box = layout.box()
                box.label(text=active_obj.name, icon='LIGHT_DATA')
                xyz = active_obj.matrix_world.translation
                box.label(text='位置 ' + '  '.join(f'{x:.3f}' for x in xyz) + ' m')
                row = box.row(align=True)
                row.operator('gdd49.locate', text='所在组').focus = False
                row.operator('gdd49.locate', text='聚焦灯位', icon='HIDE_OFF').focus = True
                overlay = context.space_data.overlay
                if not overlay.show_overlays or not overlay.show_extras:
                    box.label(text='灯位线框需开启叠加层和额外物体', icon='INFO')

            primary = '日光' if book.phase == '01' else '月色'
            prefix = '光研 · ' + MARK[book.phase] + ' · '
            shortcuts = [primary, prefix + '主屏', prefix + '红机', prefix + '绒熊']
            for i in (0, 2):
                row = layout.row(align=True)
                for title in shortcuts[i:i+2]:
                    if title in book.groups:
                        short = title.split(' · ')[-1]
                        text = f'{short}   {len(book.groups[title])}'
                        row.operator('gdd49.group', text=text, depress=title == book.current).title = title

            if _session.powers:
                text = f'还原日夜本轮功率   ·   {len(_session.powers)}'
                layout.operator('gdd49.restore_power', text=text, icon='LOOP_BACK').both = True
            if not book.current:
                layout.label(text='先选灯组，再调整该组功率', icon='INFO')
                return

            group = book.current
            names = book.groups[group]
            box = layout.box()
            box.label(text=f'{group}   ·   {len(names)} 盏')
            row = box.row(align=True)
            for label, delta in [('−1/3 EV', -1/3), ('+1/3 EV', 1/3), ('自定…', None)]:
                op = row.operator('gdd49.exposure', text=label)
                op.phase = book.phase
                op.group = group
                op.ask = delta is None
                if delta is not None:
                    op.ev = delta
            touched = sum((book.phase, name) in _session.powers for name in names)
            if touched:
                op = box.operator('gdd49.restore_power', text=f'还原本组功率   ·   {touched}')
                op.group = group

            col = layout.column(align=True)
            for name in names:
                obj = book.get(scene, name)
                part = book.rows[name][3]
                if not obj:
                    col.label(text=part + ' · 已变更', icon='INFO')
                    continue
                line = col.split(factor=.66, align=True)
                op = line.operator('gdd49.lamp', text=part, depress=obj == active_obj,
                                   icon='LIGHT_' + obj.data.type)
                op.lamp = name
                line.label(text=watts(obj.data))


    CLASSES = (GDD49_OT_camera, GDD49_OT_restore_frame, GDD49_OT_group, GDD49_OT_lamp,
               GDD49_OT_locate, GDD49_OT_exposure, GDD49_OT_restore_power,
               GDD49_MT_classic, GDD49_MT_close_x, GDD49_MT_close_y, GDD49_MT_reverse,
               GDD49_PT_camera, GDD49_PT_lights)


def register():
    global _session
    if bpy is None:
        raise Guard('请在 Blender 的文本编辑器中运行')
    existing = getattr(bpy.types, 'GDD49_PT_camera', None)
    if existing:
        if getattr(existing, '_finish_token', None) != SEAL:
            raise Guard('同名面板已被其他工具使用，未注册')
        saved = existing._finish_session
        if saved.filename == bpy.data.filepath and saved.match(bpy.context.scene):
            # 重按「运行脚本」时保留本轮所有原始值。
            _session = saved
            return saved
    fresh = Session(bpy.data.scenes, bpy.data.filepath)
    if existing:
        unregister()
    done = []
    _session = fresh
    GDD49_PT_camera._finish_session = fresh
    GDD49_PT_camera._finish_classes = CLASSES
    try:
        for cls in CLASSES:
            bpy.utils.register_class(cls)
            done.append(cls)
    except Exception:
        for cls in reversed(done):
            bpy.utils.unregister_class(cls)
        _session = None
        raise
    print('开发部面板已就绪，3D 视图按 N → 开发部')
    return fresh


def unregister():
    global _session
    owned = getattr(bpy.types, 'GDD49_PT_camera', None)
    if owned and getattr(owned, '_finish_token', None) == SEAL:
        for cls in reversed(owned._finish_classes):
            bpy.utils.unregister_class(cls)
    _session = None


if __name__ == '__main__':
    register()
