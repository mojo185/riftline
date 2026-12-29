"""Bomen (billboards), rotsen, texturen en luchten uit Poly Haven (CC0) klaarmaken voor de browser.
Gebruik: python tools/nature.py <bronmap> <uitvoermap>"""
import bpy, sys, math, os, numpy as np
from mathutils import Vector, Matrix
from PIL import Image, ImageFilter
SRC, OUT = sys.argv[1], sys.argv[2]
def load(n):
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{SRC}/{n}/{n}.gltf')
    r = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
    for o in r: mw = o.matrix_world.copy(); o.parent = None; o.data.transform(mw); o.matrix_world = Matrix()
    return r
bpy.ops.wm.read_factory_settings(use_empty=True); S = bpy.context.scene
S.render.engine = 'CYCLES'; S.cycles.samples = 24; S.cycles.use_denoising = False; S.render.film_transparent = True; S.view_settings.view_transform = 'Standard'
w = bpy.data.worlds.new('w'); S.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.95, 1, 1.05, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 1.1
l = bpy.data.lights.new('s', 'SUN'); l.energy = 2.2; l.angle = .4; lo = bpy.data.objects.new('s', l); lo.rotation_euler = (.5, .35, 0); S.collection.objects.link(lo)
cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); cam.data.type = 'ORTHO'; S.collection.objects.link(cam); S.camera = cam; cam.rotation_euler = (math.pi / 2, 0, 0)
al_ = load('fir_tree_01') + load('fir_sapling_medium')
for o in al_: o.hide_render = True
trees = [o for o in al_ if not o.name.startswith('fir_tree_01_b')][:4]
atlas = Image.new('RGBA', (2048, 1024)); S.render.resolution_x = 512; S.render.resolution_y = 1024
for o in trees: o.hide_render = True
for k, o in enumerate(trees):
    n = len(o.data.vertices); q = np.empty(n * 3, np.float32); o.data.vertices.foreach_get('co', q); q = q.reshape(-1, 3); mn, mx = q.min(0), q.max(0); H = mx[2]
    W = max(mx[0] - mn[0], H / 2); cam.data.ortho_scale = max(H, 2 * W) * 1.01; o.hide_render = False
    cam.location = ((mn[0] + mx[0]) / 2, mn[1] - 20, cam.data.ortho_scale / 2); S.render.filepath = '/tmp/tree.png'; bpy.ops.render.render(write_still=True); o.hide_render = True
    im = Image.open('/tmp/tree.png').convert('RGBA'); atlas.paste(im, (512 * k, 0)); print(o.name, 'schaal', cam.data.ortho_scale)
a = np.asarray(atlas).astype(np.float32)  # kleur laten uitvloeien onder alpha, tegen witte randen
rgb = a[..., :3] * (a[..., 3:] / 255); al = a[..., 3] / 255
for r in (2, 6, 20, 60):
    b = np.stack([np.asarray(Image.fromarray(np.uint8(np.clip(rgb[..., i], 0, 255))).filter(ImageFilter.GaussianBlur(r))) for i in range(3)], -1).astype(np.float32); c = np.asarray(Image.fromarray(np.uint8(al * 255)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32) / 255
    if r == 2: fill = np.where(c[..., None] > .02, b / np.maximum(c[..., None], .02), 0); have = c > .02
    else: f2 = b / np.maximum(c[..., None], .004); fill = np.where(have[..., None], fill, f2); have |= c > .004
out = np.where(al[..., None] > .6, a[..., :3], fill); Image.fromarray(np.uint8(np.clip(np.dstack([out, a[..., 3]]), 0, 255))).save(f'{OUT}/trees.webp', quality=82, method=6, exact=True)
for o in list(bpy.data.objects): bpy.data.objects.remove(o)
keep = []
for n, f in (('namaqualand_boulder_02', 420), ('namaqualand_boulder_04', 420), ('namaqualand_cliff_02', 1500)):
    for o in load(n):
        me = o.data; q = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', q); q = q.reshape(-1, 3); c = (q.min(0) + q.max(0)) / 2; me.transform(Matrix.Translation((-float(c[0]), -float(c[1]), 0)))
        d = o.modifiers.new('d', 'DECIMATE'); d.ratio = f / len(me.polygons); bpy.context.view_layer.objects.active = o; bpy.ops.object.modifier_apply(modifier='d'); o.name = o.data.name = n
        for m in me.materials:
            for x in list(m.node_tree.nodes):
                if x.type == 'TEX_IMAGE': x.image.scale(512, 512)
        keep.append(o)
bpy.ops.object.select_all(action='DESELECT'); [o.select_set(True) for o in keep]
bpy.ops.export_scene.gltf(filepath=f'{OUT}/rocks.glb', export_format='GLB', use_selection=True, export_image_format='WEBP', export_image_quality=78, export_animations=False)
for n, o in (('forest_ground_04', 'ground'), ('rocky_trail', 'road'), ('rock_face_03', 'rock'), ('concrete_wall_008', 'concrete')):
    Image.open(f'{SRC}/{n}/diff.jpg').convert('RGB').resize((1024, 1024), 3).save(f'{OUT}/{o}.webp', quality=74, method=6); Image.open(f'{SRC}/{n}/nor.jpg').convert('RGB').resize((512, 512), 3).save(f'{OUT}/{o}_n.webp', quality=80, method=6)
for n, o, e in (('table_mountain_2_puresky', 'sky_present', None), ('qwantani_dusk_2_puresky', 'sky_future', None)):
    im = bpy.data.images.load(f'{SRC}/{n}/{n}.hdr'); W, H = im.size; p = np.empty(W * H * 4, np.float32); im.pixels.foreach_get(p); p = p.reshape(H, W, 4)[::-1, :, :3]
    k = .62 / np.percentile(p[:H // 2].mean(-1), 80); p = p * k; p = np.where(p > .7, .7 + .3 * (1 - np.exp(-(p - .7) / .3 * .5)), p); g = np.where(p < .0031308, p * 12.92, 1.055 * np.maximum(p, 1e-6) ** (1 / 2.4) - .055)
    Image.fromarray(np.uint8(np.clip(g, 0, 1) * 255)).resize((2048, 1024), 3).save(f'{OUT}/{o}.webp', quality=86, method=6)
