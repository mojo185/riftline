"""Eigen RIFTLINE-voertuigen, volledig procedureel (Blender/bpy). Neus wijst naar -Y (glTF: +Z).
Gebruik: python tools/vehicles.py <uitvoermap> [preview.png]"""
import bpy, math, sys, os
from mathutils import Vector, Matrix
OUT = sys.argv[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
SC = bpy.context.scene

def mat(name, col, rough=.5, metal=0., emit=0.):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*col, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if emit: b.inputs['Emission Color'].default_value = (*col, 1); b.inputs['Emission Strength'].default_value = emit
    return m
M = dict(paint=mat('paint', (.55, .09, .02), .32, .25), trim=mat('trim', (.5, .5, .48), .4, .1), dark=mat('dark', (.022, .023, .026), .6, .2),
         metal=mat('metal', (.42, .43, .45), .38, .9), glass=mat('glass', (.01, .013, .016), .06, .0), light=mat('light', (1, .92, .8), .3, 0, 6),
         tail=mat('tail', (1, .04, .02), .3, 0, 3), rubber=mat('rubber', (.02, .02, .02), .88), spring=mat('spring', (.75, .3, .03), .45, .2),
         suit=mat('suit', (.05, .06, .08), .8), rift=mat('rift', (.1, .75, 1), .3, 0, 4))

class Car:
    def __init__(s, name): s.name = name; s.parts = []; s.wheels = []
    def add(s, me, m, loc=(0, 0, 0), rot=(0, 0, 0), bev=0, seg=1, smooth=False, sc=None):
        o = bpy.data.objects.new('p', me); SC.collection.objects.link(o); o.location = loc; o.rotation_euler = rot
        if sc: o.scale = sc
        me.materials.clear(); me.materials.append(M[m])
        if smooth: me.shade_smooth()
        if bev: b = o.modifiers.new('b', 'BEVEL'); b.width = bev; b.segments = seg; b.limit_method = 'ANGLE'; b.angle_limit = .4
        s.parts.append(o); return o
    def mesh(s, vs, fs, m, **k):
        me = bpy.data.meshes.new('m'); me.from_pydata(vs, [], fs); me.update(); return s.add(me, m, **k)
    def box(s, size, loc, m, rot=(0, 0, 0), bev=.012, seg=1):
        x, y, z = [q / 2 for q in size]; vs = [(a * x, b * y, c * z) for a in (-1, 1) for b in (-1, 1) for c in (-1, 1)]
        return s.mesh(vs, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], m, loc=loc, rot=rot, bev=bev, seg=seg)
    def tube(s, pts, r, m, sides=7, close=False):
        pts = [Vector(p) for p in pts]; vs = []; fs = []; n = len(pts); up = None
        for i, p in enumerate(pts):
            d = (pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized()
            if up is None: up = d.orthogonal().normalized()
            a = (up - d * up.dot(d)).normalized(); b = d.cross(a); up = a
            k = 1.0
            if 0 < i < n - 1: k = 1 / max(.5, (pts[i] - pts[i - 1]).normalized().dot(d))
            for j in range(sides): t = 2 * math.pi * j / sides; vs.append(p + (a * math.cos(t) + b * math.sin(t)) * r * k)
        for i in range(n - 1):
            for j in range(sides): q = (j + 1) % sides; fs.append((i * sides + j, i * sides + q, (i + 1) * sides + q, (i + 1) * sides + j))
        fs += [tuple(range(sides))[::-1], tuple(range((n - 1) * sides, n * sides))]
        return s.mesh(vs, fs, m, smooth=True)
    def prim(s, op, m, smooth=True, **k):
        getattr(bpy.ops.mesh, op)(**k); o = bpy.context.object; o.data.materials.append(M[m])
        if smooth: o.data.shade_smooth()
        s.parts.append(o); return o
    def lamp(s, p, r, yaw=0):
        s.prim('primitive_cylinder_add', 'dark', False, vertices=16, radius=r, depth=.09, location=p, rotation=(math.pi / 2, 0, yaw))
        s.prim('primitive_cylinder_add', 'light', False, vertices=16, radius=r * .84, depth=.012, location=(p[0], p[1] - .046, p[2]), rotation=(math.pi / 2, 0, yaw))
    def spring(s, a, b, r):
        a, b = Vector(a), Vector(b); d = b - a; q = d.to_track_quat('Z', 'Y'); n = 7 * 9
        s.tube([a + q @ Vector((r * math.cos(i / 9 * 6.283), r * math.sin(i / 9 * 6.283), d.length * (.25 + .7 * i / n))) for i in range(n + 1)], .011, 'spring', 4)
        s.tube([a, b], r * .45, 'metal', 6)
    def loft(s, secs, m, bev=.02, cap=True):
        """secs: [(y, [(x,z), ...halve doorsnede van onder naar boven])]"""
        vs = []; fs = []; n = len(secs[0][1]); w = 2 * n
        for y, pr in secs:
            vs += [(x, y, z) for x, z in pr] + [(-x, y, z) for x, z in reversed(pr)]
        for i in range(len(secs) - 1):
            for j in range(w): q = (j + 1) % w; fs.append((i * w + j, i * w + q, (i + 1) * w + q, (i + 1) * w + j))
        if cap: fs += [tuple(range(w))[::-1], tuple(range((len(secs) - 1) * w, len(secs) * w))]
        o = s.mesh(vs, fs, m, bev=bev, seg=2)
        bpy.context.view_layer.objects.active = o; bpy.ops.object.select_all(action='DESELECT'); o.select_set(True)
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')
        return o
    def cut(s, o, loc, r, w):
        bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=r, depth=w, location=loc, rotation=(0, math.pi / 2, 0)); c = bpy.context.object
        md = o.modifiers.new('c', 'BOOLEAN'); md.object = c; md.operation = 'DIFFERENCE'; md.solver = 'EXACT'
        bpy.context.view_layer.objects.active = o
        while o.modifiers[0].name != 'c': bpy.ops.object.modifier_move_up(modifier='c')
        bpy.ops.object.modifier_apply(modifier='c'); bpy.data.objects.remove(c)
    def text(s, t, loc, size, rot, m='trim'):
        cu = bpy.data.curves.new('t', 'FONT'); cu.body = t; cu.size = size; cu.align_x = 'CENTER'; cu.align_y = 'CENTER'; cu.resolution_u = 2; cu.extrude = .003
        f = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
        if os.path.exists(f): cu.font = bpy.data.fonts.load(f, check_existing=True)
        cu.materials.append(M[m]); o = bpy.data.objects.new('t', cu); SC.collection.objects.link(o); o.location = loc; o.rotation_euler = rot; s.parts.append(o)

def wheel(name, R, W, rim, nb=22, style=0):
    c = Car(name); w = W / 2; t = R - .03
    def lathe(prof, m, seg):
        n = len(prof); vs = [(x, r * math.cos(6.28318 * i / seg), r * math.sin(6.28318 * i / seg)) for i in range(seg) for x, r in prof]
        o = c.mesh(vs, [(i * n + j, i * n + j + 1, ((i + 1) % seg) * n + j + 1, ((i + 1) % seg) * n + j) for i in range(seg) for j in range(n - 1)], m)
        o.data.shade_smooth()
        for e in o.data.edges: pass
        return o
    for sg in (1, -1): lathe([(sg * a, b) for a, b in [(w * .55, rim), (w * .95, rim + .03), (w * 1.03, (rim + t) / 2), (w * .95, t - .04), (w * .78, t), (0, t)]][::sg], 'rubber', 36)
    lathe([(w * .94, rim + .02), (w * .98, rim - .012), (w * .7, rim - .03), (w * .3, rim - .045), (-w * .9, rim - .045), (-w * .92, rim + .02)], 'metal', 28)
    lathe([(w * .3, 0), (w * .66, .0), (w * .62, .06), (w * .3, .08)], 'dark', 12)
    ns = [6, 5, 8][style]
    for i in range(ns):
        a = 6.28318 * i / ns; ca, sa = math.cos(a), math.sin(a); d = .13 if style != 1 else .19
        for da in (-d, d): c.tube([(w * .55, .05 * ca, .05 * sa), (w * .46, (rim - .04) * math.cos(a + da), (rim - .04) * math.sin(a + da))], .019 if style != 2 else .028, 'metal', 5)
    vs = []; fs = []
    def blk(a, x, la, lx, h, sk, r0=t - .012):
        k = len(vs)
        for z in (0, 1):
            for u, v in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                f = 1 - .14 * z; aa = a + (v * la / 2 * f + sk * u * lx / 2) / R; rr = r0 + h * z; vs.append((x + u * lx / 2 * f, rr * math.cos(aa), rr * math.sin(aa)))
        fs.extend([tuple(k + q for q in f) for f in ((4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))])
    for i in range(nb):
        a = 6.28318 * i / nb; q = 6.28318 / nb
        blk(a, -w * .25, .5 * q * R, w * .46, .042, .35); blk(a + q / 2, w * .25, .5 * q * R, w * .46, .042, -.35)
        for sg in (-1, 1): blk(a + (q / 2 if sg > 0 else 0), sg * w * .78, .55 * q * R, w * .42, .038, .12 * sg)
    c.mesh(vs, fs, 'rubber'); return c

def rally():
    c = Car('rally')
    def sec(y, zb, wb, wm, zm, ws, zs, wt, zt): return (y, [(0.001, zb), (wb, zb), (wm, zm), (ws, zs), (wt, zt), (0.001, zt + .035)])
    b = c.loft([sec(-2.12, .50, .50, .66, .56, .70, .66, .52, .72), sec(-1.86, .40, .74, .88, .54, .92, .74, .60, .84), sec(-1.34, .36, .80, .95, .56, .99, .87, .66, .94), sec(-.74, .34, .80, .89, .54, .93, .92, .70, 1.01),
                sec(.30, .34, .80, .88, .54, .94, .97, .74, 1.05), sec(1.05, .36, .80, .94, .56, 1.01, 1.00, .74, 1.08), sec(1.62, .42, .78, .96, .58, 1.0, 1.02, .74, 1.08), sec(2.02, .58, .66, .84, .66, .88, .96, .70, 1.03)], 'paint', .028)
    for y in (-1.34, 1.34): c.cut(b, (0, y, .47), .475, 3)
    c.box((1.5, 3.5, .1), (0, 0, .42), 'dark'); c.box((1.36, 1.0, .5), (0, -1.34, .62), 'dark'); c.box((1.36, 1.0, .5), (0, 1.34, .66), 'dark')
    # kajuit: glas met gelakte stijlen en dakplaat
    pr = [(-.86, 1.01, .66), (-.16, 1.43, .54), (.66, 1.45, .54), (1.62, 1.08, .60)]
    vs = [(s * w, y, z) for y, z, w in pr for s in (-1, 1)] + [(s * .70, y, 1.0) for y in (-.86, 1.62) for s in (-1, 1)]
    c.mesh(vs, [(0, 1, 3, 2), (2, 3, 5, 4), (4, 5, 7, 6), (0, 2, 4, 6, 10, 8), (1, 9, 11, 7, 5, 3)], 'glass', bev=.02)
    for s in (-1, 1):
        c.tube([(s * .67, -.88, 1.02), (s * .55, -.16, 1.44), (s * .55, .68, 1.46), (s * .64, 1.72, 1.07)], .033, 'paint', 6)
        c.tube([(s * .72, .28, 1.03), (s * .55, .30, 1.45)], .03, 'dark', 5)
        c.mesh([(s * .56, .62, 1.45), (s * .66, 1.70, 1.08), (s * .72, 1.70, 1.06), (s * .74, .95, 1.06)], [(0, 1, 2, 3) if s > 0 else (3, 2, 1, 0)], 'paint')
        # brede spatborden, spatlappen, treeplank
        for y in (-1.34, 1.34):
            a = [math.radians(q) for q in range(8, 173, 15)]
            c.tube([(s * .985, y + .50 * math.cos(q), .47 + .50 * math.sin(q)) for q in a], .038, 'dark', 6)
            c.box((.26, .015, .3), (s * .87, y + .56, .36), 'dark', (.12, 0, 0), .0)
        c.tube([(s * .90, -.78, .40), (s * .90, .78, .40)], .045, 'dark')
        c.box((.13, .10, .11), (s * .92, -.66, 1.13), 'paint', bev=.03); c.tube([(s * .7, -.62, 1.03), (s * .9, -.64, 1.10)], .014, 'dark', 5)
        # lampen: dunne schuine lijn plus rift-lijn op de flank
        c.box((.36, .03, .038), (s * .52, -2.085, .765), 'light', (0, 0, s * .42), 0)
        c.box((.012, 1.25, .018), (s * .945, .02, .86), 'rift', bev=0)
        c.box((.42, .02, .05), (s * .52, 2.045, .93), 'tail', bev=0)
        c.box((.024, .34, .52), (s * .60, 1.86, 1.28), 'dark', (-.10, 0, 0)); c.tube([(s * .45, 2.0, .46), (s * .45, 2.12, .47)], .05, 'metal', 10)
        c.text('07', (s * .947, .1, .72), .27, (math.pi / 2, 0, s * math.pi / 2))
    c.box((1.12, .92, .03), (0, .25, 1.462), 'paint', bev=.012); c.box((.34, .42, .1), (0, -.02, 1.51), 'dark', (-.08, 0, 0), .03)
    c.box((1.52, .36, .035), (0, 1.90, 1.52), 'dark', (-.16, 0, 0)); c.box((1.4, .05, .10), (0, 1.62, 1.12), 'paint')
    c.box((1.02, .5, .025), (0, -1.98, .47), 'metal', (.38, 0, 0), .004); c.box((.92, .03, .13), (0, -2.10, .60), 'dark')
    for x in (-.33, -.11, .11, .33): c.lamp((x, -2.02, .90), .088)
    c.box((.9, .1, .05), (0, -1.96, .82), 'dark'); c.box((.44, .5, .03), (0, -1.12, .985), 'dark', (.09, 0, 0)); c.tube([(.4, .9, 1.42), (.44, 1.05, 1.95)], .006, 'dark', 4)
    for s in (-1, 1):
        for y in (-1.34, 1.34): c.tube([(s * .4, y, .44), (s * .84, y, .42)], .035, 'metal', 6); c.spring((s * .72, y, .44), (s * .6, y, .9), .055)
    c.wheels = [('w_rally', x, y, .42) for y in (-1.34, 1.34) for x in (-.88, .88)]
    return c

def buggy():
    c = Car('buggy'); r = .026; T = lambda p, q=r, m='dark', n=6: c.tube(p, q, m, n)
    for s in (-1, 1):
        T([(s * .28, -1.62, .60), (s * .62, -.75, .52), (s * .70, .55, .52), (s * .46, 1.55, .68)]); T([(s * .26, -1.62, .86), (s * .57, -.72, .99), (s * .74, -.1, 1.02), (s * .74, .62, 1.06), (s * .42, 1.62, 1.0)])
        T([(s * .57, -.72, .99), (s * .49, -.18, 1.66), (s * .49, .50, 1.71), (s * .42, 1.62, 1.0)], .03)
        for p in [((s * .70, .55, .52), (s * .74, .62, 1.06), (s * .49, .50, 1.71)), ((s * .62, -.75, .52), (s * .57, -.72, .99)), ((s * .66, -.4, .52), (s * .74, .62, 1.06)), ((s * .57, -.72, .96), (s * .28, -1.62, .60)), ((s * .74, .62, 1.06), (s * .46, 1.55, .68)), ((s * .46, 1.55, .68), (s * .42, 1.62, 1.0))]: T(p)
    for y, z, w in [(-1.62, .60, .28), (-1.62, .86, .26), (-.72, .99, .57), (-.18, 1.66, .49), (.50, 1.71, .49), (1.62, 1.0, .42), (1.55, .68, .46), (.55, .52, .70)]: T([(-w, y, z), (w, y, z)])
    T([(-.49, .5, 1.71), (.70, .55, .52)], .022); T([(.49, .5, 1.71), (-.70, .55, .52)], .022)
    # wespenneus: gevouwen plaatwerk met kiel
    c.mesh([(-.24, -1.86, .66), (0, -1.98, .68), (.24, -1.86, .66), (-.34, -1.62, .92), (0, -1.70, 1.0), (.34, -1.62, .92), (-.64, -.70, 1.04), (0, -.74, 1.17), (.64, -.70, 1.04), (-.64, -.74, .74), (.64, -.74, .74)], [(0, 1, 4, 3), (1, 2, 5, 4), (3, 4, 7, 6), (4, 5, 8, 7), (0, 3, 6, 9), (5, 2, 10, 8)], 'paint', bev=.015)
    for s in (-1, 1):
        f = lambda q: q if s > 0 else q[::-1]
        c.mesh([(s * .66, -.70, .56), (s * .74, .55, .56), (s * .79, .62, 1.03), (s * .79, -.1, .99), (s * .64, -.68, .95)], [f((0, 1, 2, 3, 4))], 'paint')
        c.mesh([(s * .79, .64, 1.04), (s * .86, 1.10, 1.16), (s * .60, 1.75, 1.08), (s * .56, 1.62, .72), (s * .76, .66, .60)], [f((0, 1, 2, 3, 4))], 'paint')
        c.mesh([(s * .86, 1.10, 1.16), (s * .60, 1.75, 1.08), (s * .56, 1.70, 1.30), (s * .66, 1.05, 1.34)], [f((0, 1, 2, 3))], 'trim')
        a = [math.radians(q) for q in range(35, 151, 19)]; vs = []
        for q in a:
            for x in (.80, 1.14): vs.append((s * x, -1.36 + .58 * math.cos(q), .50 + .60 * math.sin(q)))
        c.mesh(vs, [f((2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1)) for i in range(len(a) - 1)], 'paint', bev=0)
        for y in (-1.62, -1.12): T([(s * .28, -1.35, .9), (s * .97, y, 1.04)], .013)
        c.box((.44, .44, .12), (s * .30, .12, .66), 'dark', (-.12, 0, 0), .04); c.box((.44, .11, .72), (s * .30, .40, 1.0), 'dark', (-.22, 0, 0), .04)
        T([(s * .2, 1.3, 1.0), (s * .3, 1.55, 1.12), (s * .24, 1.8, 1.14), (s * .24, 1.98, 1.26)], .042, 'metal', 8)
        c.lamp((s * .155, -1.90, .84), .07); c.box((.03, .35, .02), (s * .80, .28, .80), 'rift', bev=0); c.box((.14, .02, .05), (s * .36, 1.67, 1.08), 'tail', bev=0)
        c.text('24', (s * .782, .12, .80), .26, (math.pi / 2, 0, s * math.pi / 2)); c.lamp((s * .11, -.25, 1.80), .088); c.lamp((s * .33, -.25, 1.80), .088)
        zf, zr = .45, .50
        T([(s * .26, -1.64, .58), (s * .84, -1.36, zf - .07), (s * .36, -1.05, .56)], .022, 'metal'); T([(s * .26, -1.55, .78), (s * .84, -1.36, zf + .12), (s * .36, -1.15, .78)], .017, 'metal')
        c.spring((s * .74, -1.34, zf), (s * .42, -1.1, 1.12), .055); T([(s * .68, .35, .54), (s * .88, 1.28, zr - .02), (s * .4, 1.5, .60)], .036, 'metal'); c.spring((s * .80, 1.1, zr + .05), (s * .52, .74, 1.36), .062); T([(0, 1.3, .66), (s * .9, 1.3, zr)], .02)
    c.mesh([(-.53, -.24, 1.70), (.53, -.24, 1.70), (.56, .62, 1.75), (-.56, .62, 1.75), (0, -.42, 1.68)], [(4, 1, 2, 3, 0)], 'paint')
    c.box((1.25, 2.6, .03), (0, -.1, .52), 'metal'); c.box((1.0, .22, .2), (0, -.6, .96), 'dark', (.3, 0, 0), .03); c.box((.55, .6, .42), (0, 1.12, .80), 'metal', bev=.03)
    for i in range(5): c.box((.62, .035, .3), (0, .9 + i * .11, .92), 'dark', bev=0)
    c.box((.62, .6, .02), (0, -1.66, .54), 'metal', (.35, 0, 0), 0); T([(.42, 1.5, 1.05), (.46, 1.62, 2.3)], .006, 'dark', 4)
    for x, h in ((-.30, 'trim'), (.30, 'paint')):
        for p, rad, sc, m in (((x, .22, 1.0), .19, (1, .72, 1.5), 'suit'), ((x, .12, 1.42), .145, (1, 1.12, 1.05), h), ((x, .085, 1.425), .132, (.93, 1.12, .45), 'glass')): o = c.prim('primitive_uv_sphere_add', m, segments=14, ring_count=9, radius=rad, location=p); o.scale = sc
        for s in (-1, 1): T([(x + s * .18, .2, 1.16), (x + s * .23, -.08, .96), (x + s * .12, -.36, 1.03)], .05, 'suit')
    c.wheels = [('w_buggy_f', x, -1.36, .45) for x in (-.96, .96)] + [('w_buggy_r', x, 1.30, .50) for x in (-.98, .98)]
    return c

def truck():
    c = Car('truck')
    def prism(prof, hw, m, bev=.05, tw=lambda z: 1):
        n = len(prof); vs = [(-hw * tw(z), y, z) for y, z in prof] + [(hw * tw(z), y, z) for y, z in prof]
        return c.mesh(vs, [tuple(range(n))[::-1], tuple(range(n, 2 * n))] + [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)], m, bev=bev, seg=2)
    tw = lambda z: 1 - .11 * max(0, z - 1.75)
    # stompe bizonkop: zware onderkaak, terugvallend voorhoofd
    prism([(-2.55, .92), (-2.72, 1.42), (-2.62, 1.72), (-2.22, 2.52), (-2.0, 2.62), (-1.02, 2.62), (-.86, 2.46), (-.86, .92)], 1.14, 'paint', .06, tw)
    prism([(-2.625, 1.76), (-2.30, 2.42), (-2.2, 2.42), (-2.4, 1.76)], .97, 'glass', .015, tw)
    for s in (-1, 1):
        c.mesh([(s * 1.145, -2.28, 1.76), (s * 1.145, -1.18, 1.76), (s * 1.07, -1.18, 2.38), (s * 1.07, -1.98, 2.38)], [(0, 1, 2, 3) if s > 0 else (3, 2, 1, 0)], 'glass')
        c.box((.16, .09, .34), (s * 1.34, -2.36, 2.02), 'dark', bev=.02); c.tube([(s * 1.05, -2.3, 2.15), (s * 1.34, -2.36, 2.15)], .016, 'dark', 5)
        c.tube([(s * 1.06, -.74, 1.0), (s * 1.02, -.74, 2.78), (s * 1.02, -.52, 2.80), (s * 1.06, 2.35, 1.95), (s * 1.06, 2.4, 1.1)], .048, 'metal')
        c.box((.42, .95, .42), (s * .92, -.30, .86), 'metal', bev=.05); c.box((.02, .95, .16), (s * 1.15, -1.62, 1.18), 'rift', bev=0) if 0 else None
        c.box((.012, 1.35, .022), (s * 1.143, -1.75, 1.56), 'rift', bev=0); c.box((.34, .03, .08), (s * .8, 2.44, 1.16), 'tail', bev=0)
        c.text('88', (s * 1.166, 1.62, 1.72), .42, (math.pi / 2, 0, s * math.pi / 2)); c.text('RIFTLINE', (s * 1.166, .30, 1.78), .27, (math.pi / 2, 0, s * math.pi / 2), 'dark')
        for y in (-1.72, 1.55):
            a = [math.radians(q) for q in range(8, 173, 15)]; c.tube([(s * 1.15, y + .74 * math.cos(q), .66 + .70 * math.sin(q)) for q in a], .06, 'dark', 6)
            c.spring((s * .70, y + .15, .62), (s * .62, y + .2, 1.35), .09)
        for x in (.60, .84): c.lamp((s * x, -2.86, .92), .10)
        c.box((.34, .02, .4), (s * 1.0, 2.42, .62), 'dark', bev=0)
        for y in (-.5, .1, .7, 1.3, 1.9): c.box((.03, .05, .9), (s * 1.145, y, 1.52), 'dark')
    c.box((1.75, .05, .34), (0, -2.70, 1.22), 'dark', (-.33, 0, 0))
    for i in range(4): c.box((1.62, .03, .03), (0, -2.71 - i * .018, 1.10 + i * .075), 'metal', bev=0)
    c.box((2.24, .28, .34), (0, -2.70, .88), 'dark', (.15, 0, 0), .05); c.box((1.6, .6, .03), (0, -2.55, .62), 'metal', (.6, 0, 0), 0)
    c.box((1.7, .1, .13), (0, -2.12, 2.74), 'dark')
    for x in (-.70, -.42, -.14, .14, .42, .70): c.lamp((x, -2.18, 2.75), .115)
    prism([(-.62, 1.05), (-.62, 2.28), (.35, 2.28), (2.42, 1.86), (2.42, 1.05)], 1.12, 'trim', .04)
    c.box((.9, 5.0, .26), (0, -.1, .92), 'dark'); c.tube([(-.2, 0.3, 2.3), (-.2, .3, 2.5), (-.2, .55, 2.62)], .07, 'metal', 8)
    for y in (-1.72, 1.55): c.tube([(-.9, y, .62), (.9, y, .62)], .10, 'dark', 8)
    c.wheels = [('w_truck', x, y, .62) for y in (-1.72, 1.55) for x in (-1.02, 1.02)]
    return c

def finish(c, name):
    """Alles samenvoegen tot één mesh met materiaalgroepen."""
    bpy.ops.object.select_all(action='DESELECT')
    for o in c.parts: o.select_set(True)
    bpy.context.view_layer.objects.active = c.parts[0]; bpy.ops.object.convert(target='MESH'); bpy.ops.object.transform_apply(location=True, rotation=True, scale=True); bpy.ops.object.join()
    o = bpy.context.object; o.name = o.data.name = name; bpy.ops.object.material_slot_remove_unused()
    # dubbele materiaalslots samenvoegen
    names = []; mp = {}
    for i, s in enumerate(o.material_slots):
        n = s.material.name
        if n not in names: names.append(n)
        mp[i] = names.index(n)
    idx = [mp[p.material_index] for p in o.data.polygons]; o.data.materials.clear()
    for n in names: o.data.materials.append(bpy.data.materials[n])
    for p, i in zip(o.data.polygons, idx): p.material_index = i
    if hasattr(bpy.ops.object, 'shade_auto_smooth') and not name.startswith('w_'): pass
    return o
W = {'w_rally': finish(wheel('w', .42, .27, .24, 22, 1), 'w_rally'), 'w_buggy_f': finish(wheel('w', .45, .26, .21, 20, 0), 'w_buggy_f'), 'w_buggy_r': finish(wheel('w', .50, .36, .22, 20, 0), 'w_buggy_r'), 'w_truck': finish(wheel('w', .62, .40, .29, 22, 2), 'w_truck')}
CARS = {}
for f in (buggy, rally, truck):
    c = f(); o = finish(c, c.name); CARS[c.name] = (o, c.wheels); print(c.name, len(o.data.polygons), [m.name for m in o.data.materials])
for k, o in W.items(): print(k, len(o.data.polygons))
bpy.ops.object.select_all(action='DESELECT')
for o in list(W.values()) + [v[0] for v in CARS.values()]: o.select_set(True)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'vehicles.glb'), export_format='GLB', use_selection=True, export_apply=True, export_texcoords=False, export_animations=False)
print('SIZE', os.path.getsize(os.path.join(OUT, 'vehicles.glb')))
if len(sys.argv) > 2:
    sys.path.insert(0, '/home/user/art/scripts'); import lib
    SC.render.engine = 'CYCLES'; SC.cycles.samples = 24; SC.cycles.use_denoising = True; SC.view_settings.view_transform = 'AgX'
    lib.world('table_mountain_2_puresky', 1, 80)
    col = {'buggy': -3.2, 'rally': 0, 'truck': 3.8}
    for w in W.values(): w.hide_render = True
    for back in (0, 1):
        for n, (o, ws) in CARS.items():
            for k in (0,):
                q = bpy.data.objects.new('i', o.data); SC.collection.objects.link(q); piv = Matrix.Translation((col[n], back * 9, 0)) @ Matrix.Rotation(math.radians(28 if not back else 205), 4, 'Z'); q.matrix_world = piv
            for w, x, y, z in ws:
                q = bpy.data.objects.new('i', W[w].data); SC.collection.objects.link(q); q.matrix_world = piv @ Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.pi if x < 0 else 0, 4, 'Z')
            o.hide_render = True
    lib.box('g', (200, 200, .1), (0, 0, -.05), lib.mat('g', (.18, .16, .14), .8)); lib.sun(-120, 35, (1, .85, .7), 3)
    lib.cam((0.4, -11.5, 4.6), (.4, 3.4, .3), 30); SC.render.resolution_x = 1500; SC.render.resolution_y = 1000; SC.render.filepath = sys.argv[2]; bpy.ops.render.render(write_still=True)
