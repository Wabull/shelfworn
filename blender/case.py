"""Models the jewel case and writes public/models/case.glb.

    blender --background --factory-startup --python blender/case.py -- public/models/case.glb

Units are centimetres. Coordinates here are the web page's: x right, y up, z towards the viewer.
Every named object becomes a mesh the page looks up by name:
  base   back shell, spine column and tray (with the four corner rings and the hub)
  lid    front plate, its walls, the tabs and the hinge knuckles; modelled closed
  print / mirror / edge / inner   the disc: label side, data side, rim, clear centre
  label_front / label_side / paper   the folded inlay strip
"""
import math
import sys

import bmesh
import bpy

W, H, D = 14.2, 12.4, 1.25
X0, X1, Y1, Z1 = -W / 2, W / 2, H / 2, D / 2
COL = X0 + 1.5  # where the tray starts, right of the spine column
DISC = (COL + (X1 - COL) / 2 - 0.02, 0.0)
R_WELL, R_DISC, R_PRINT, R_HOLE = 5.8, 5.65, 1.57, 0.76
Z_TRAY, Z_DISC = -0.02, 0.1

bpy.ops.wm.read_factory_settings(use_empty=True)


def to_blender(p):
    """Page coordinates to Blender's; the glTF exporter turns them back."""
    return (p[0], -p[2], p[1])


def add(name, bm, bevel=0.0, segments=3, angle=35, closed=True):
    if closed:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    me.shade_smooth()
    if bevel:
        m = ob.modifiers.new('bevel', 'BEVEL')
        m.width, m.segments, m.limit_method, m.angle_limit = bevel, segments, 'ANGLE', math.radians(angle)
        m.harden_normals = True
    else:
        me.set_sharp_from_angle(angle=math.radians(angle))
        # Flat parts stay flat next to a curve: big faces decide the normals they share.
        w = ob.modifiers.new('normals', 'WEIGHTED_NORMAL')
        w.weight, w.keep_sharp = 100, True
    return ob


def rounded(x0, y0, x1, y1, r, n=10):
    """Counter-clockwise outline; r is one radius or (bottom-left, bottom-right, top-right, top-left)."""
    rs = (r,) * 4 if isinstance(r, (int, float)) else r
    pts = []
    for (cx, cy, a0), q in zip(((x0, y0, 180), (x1, y0, 270), (x1, y1, 0), (x0, y1, 90)), rs):
        if q <= 0:
            pts.append((cx, cy))
            continue
        ox, oy = cx + (q if cx == x0 else -q), cy + (q if cy == y0 else -q)
        for i in range(n + 1):
            a = math.radians(a0 + 90 * i / n)
            pts.append((ox + q * math.cos(a), oy + q * math.sin(a)))
    return pts


def prism(bm, outline, z0, z1):
    lo = [bm.verts.new(to_blender((x, y, z0))) for x, y in outline]
    hi = [bm.verts.new(to_blender((x, y, z1))) for x, y in outline]
    bm.faces.new(hi)
    bm.faces.new(lo[::-1])
    n = len(outline)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((lo[i], lo[j], hi[j], hi[i]))


def box(bm, x0, x1, y0, y1, z0, z1):
    prism(bm, [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], z0, z1)


def wall(bm, outer, inner, z0, z1):
    """A closed rim between two outlines with the same number of points."""
    rings = [[bm.verts.new(to_blender((x, y, z))) for x, y in o] for o, z in ((outer, z0), (outer, z1), (inner, z1), (inner, z0))]
    n = len(outer)
    for i in range(n):
        j = (i + 1) % n
        for k in range(4):
            a, b = rings[k], rings[(k + 1) % 4]
            bm.faces.new((a[i], a[j], b[j], b[i]))


def cup(bm, outer, inner, rim, floor, cap):
    """One solid: a plate from `floor` (inside) to `cap` (outside) with walls that end at `rim`."""
    rings = [[bm.verts.new(to_blender((x, y, z))) for x, y in o] for o, z in ((outer, cap), (outer, rim), (inner, rim), (inner, floor))]
    n = len(outer)
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])


def lathe(bm, centre, profile, n=96, smooth_close=False):
    """Turns (radius, z) points around the disc's axis."""
    rings = []
    for r, z in profile:
        if r == 0:
            rings.append([bm.verts.new(to_blender((centre[0], centre[1], z)))])
        else:
            rings.append([bm.verts.new(to_blender((centre[0] + r * math.cos(2 * math.pi * i / n), centre[1] + r * math.sin(2 * math.pi * i / n), z))) for i in range(n)])
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]) if len(a) > 1 and len(b) > 1 else ((a[i], a[j], b[0]) if len(a) > 1 else (a[0], b[j], b[i])))


def inset(outline_args, d):
    x0, y0, x1, y1, r = outline_args
    rs = (r,) * 4 if isinstance(r, (int, float)) else r
    return rounded(x0 + d, y0 + d, x1 - d, y1 - d, tuple(max(q - d, 0.05) for q in rs))


# --- Lid -------------------------------------------------------------------------------------------
bm = bmesh.new()
lid = (COL, -Y1, X1, Y1, (0.06, 0.5, 0.5, 0.06))
cup(bm, rounded(*lid), inset(lid, 0.12), 0.04, Z1 - 0.12, Z1)
# The step inside the plate: the second line that runs along every edge.
wall(bm, inset(lid, 0.22), inset(lid, 0.31), Z1 - 0.17, Z1 - 0.11)
# The thinner panel over the spine column.
prism(bm, rounded(X0 + 0.02, -Y1 + 0.04, COL - 0.03, Y1 - 0.04, (0.42, 0.04, 0.04, 0.42)), Z1 - 0.15, Z1 - 0.05)
# Hinge knuckles, proud of the top and bottom.
for s in (-1, 1):
    box(bm, X0 + 0.62, COL + 0.12, s * (Y1 + 0.02) - 0.05, s * (Y1 + 0.02) + 0.05, Z1 - 0.36, Z1 - 0.02)
    box(bm, X0 + 0.66, X0 + 0.78, s * (Y1 - 0.12) - 0.12, s * (Y1 - 0.12) + 0.12, Z1 - 0.3, Z1 - 0.18)
    for x in (COL + 1.35, X1 - 2.25):  # the tabs that hold a booklet
        box(bm, x, x + 0.75, s * (Y1 - 0.31) - 0.07, s * (Y1 - 0.31) + 0.07, 0.3, 0.36)
box(bm, X1 - 0.04, X1 + 0.035, -0.36, 0.36, 0.1, 0.3)  # latch
add('lid', bm, bevel=0.035, segments=2)

# --- Base ------------------------------------------------------------------------------------------
bm = bmesh.new()
back = (X0, -Y1, X1, Y1, 0.45)
cup(bm, rounded(*back), inset(back, 0.12), -0.02, -Z1 + 0.12, -Z1)
# The spine column rises to the lid's thin panel.
col = (X0 + 0.015, -Y1 + 0.04, COL - 0.06, Y1 - 0.04, (0.42, 0.05, 0.05, 0.42))
wall(bm, rounded(*col), inset(col, 0.09), 0.0, Z1 - 0.17)
box(bm, X1 - 0.05, X1 + 0.02, -0.5, 0.5, -0.3, -0.06)
for s in (-1, 1):
    for x in (COL + 1.2, X1 - 2.1):
        box(bm, x, x + 0.75, s * (Y1 - 0.02) - 0.03, s * (Y1 - 0.02) + 0.03, -0.3, -0.18)
add('base', bm, bevel=0.035, segments=2)

# The tray: a plate with a round well, so the disc sits in a thin ring of light.
bm = bmesh.new()
outline = rounded(COL + 0.06, -Y1 + 0.16, X1 - 0.16, Y1 - 0.16, (0.06, 0.4, 0.4, 0.06))
N = 96
hole = [(DISC[0] + R_WELL * math.cos(2 * math.pi * i / N), DISC[1] + R_WELL * math.sin(2 * math.pi * i / N)) for i in range(N)]
ov = [bm.verts.new(to_blender((x, y, Z_TRAY))) for x, y in outline]
hv = [bm.verts.new(to_blender((x, y, Z_TRAY))) for x, y in hole]
edges = [bm.edges.new((v[i], v[(i + 1) % len(v)])) for v in (ov, hv) for i in range(len(v))]
bmesh.ops.triangle_fill(bm, use_beauty=True, edges=edges)
for f in bm.faces:
    f.normal_update()
    if f.normal.y > 0:
        f.normal_flip()
# Well: a rolled lip, the wall and the floor.
lathe(bm, DISC, [(R_WELL + 0.07, Z_TRAY + 0.002), (R_WELL + 0.04, Z_TRAY + 0.035), (R_WELL, Z_TRAY + 0.04), (R_WELL - 0.04, Z_TRAY + 0.02), (R_WELL - 0.07, Z_TRAY - 0.06), (R_WELL - 0.09, Z_TRAY - 0.12)], 128)
lathe(bm, DISC, [(R_WELL - 0.09, Z_TRAY - 0.12), (1.75, Z_TRAY - 0.12)], 96)
lathe(bm, DISC, [(1.75, Z_TRAY - 0.12), (1.72, Z_TRAY - 0.03), (1.66, Z_TRAY), (0.8, Z_TRAY)], 96)
add('tray', bm, angle=28, closed=False)

# Corner rings: what is left of a torus outside the well.
bm = bmesh.new()
for sx in (-1, 1):
    for sy in (-1, 1):
        cx, cy = DISC[0] + sx * 4.12, DISC[1] + sy * 4.1
        tube, major, nu, nv = 0.2, 1.1, 72, 28
        keep = [i for i in range(nu) if math.hypot(cx + major * math.cos(2 * math.pi * i / nu) - DISC[0], cy + major * math.sin(2 * math.pi * i / nu) - DISC[1]) > R_WELL - 0.02]
        start = next(i for i in keep if (i - 1) % nu not in keep)
        rows = []
        for k in range(len(keep)):
            a = 2 * math.pi * ((start + k) % nu) / nu
            taper = min(1, 0.55 + 0.25 * min(k, len(keep) - 1 - k))
            row = []
            for j in range(nv):
                b = 2 * math.pi * j / nv
                # Nearly square: flat faces stay clear and the four edges draw thin lines of light.
                cu, cv = (math.copysign(abs(f(b)) ** 0.38, f(b)) for f in (math.cos, math.sin))
                r = major + tube * taper * cu
                row.append(bm.verts.new(to_blender((cx + r * math.cos(a), cy + r * math.sin(a), Z_TRAY + 0.02 + tube * taper * cv))))
            rows.append(row)
        for a, b in zip(rows, rows[1:]):
            for j in range(nv):
                bm.faces.new((a[j], b[j], b[(j + 1) % nv], a[(j + 1) % nv]))
        bm.faces.new(rows[0])
        bm.faces.new(rows[-1][::-1])
add('rings', bm, angle=60, closed=False)

# Hub: twelve sprung fingers inside a collar.
bm = bmesh.new()
lathe(bm, DISC, [(0.82, Z_TRAY), (0.8, Z_DISC + 0.1), (0.76, Z_DISC + 0.14), (0.71, Z_DISC + 0.13), (0.69, Z_DISC + 0.04)], 72)
for k in range(12):
    a = 2 * math.pi * k / 12
    prof = [(0.68, 0.17, 0.145), (0.6, 0.2, 0.125), (0.48, 0.17, 0.1), (0.36, 0.1, 0.07), (0.27, 0.0, 0.035)]
    top, bot = [], []
    for r, z, w in prof:
        for lst, dz in ((top, 0), (bot, -0.07)):
            lst.append([bm.verts.new(to_blender((DISC[0] + r * math.cos(a) - t * w * math.sin(a), DISC[1] + r * math.sin(a) + t * w * math.cos(a), Z_DISC + z + dz - 0.05 * t * t))) for t in (-1, 0, 1)])
    for i in range(len(prof) - 1):
        for j in range(2):
            bm.faces.new((top[i][j], top[i + 1][j], top[i + 1][j + 1], top[i][j + 1]))
            bm.faces.new((bot[i][j], bot[i][j + 1], bot[i + 1][j + 1], bot[i + 1][j]))
        bm.faces.new((top[i][0], bot[i][0], bot[i + 1][0], top[i + 1][0]))
        bm.faces.new((top[i][2], top[i + 1][2], bot[i + 1][2], bot[i][2]))
    bm.faces.new((top[-1][0], bot[-1][0], bot[-1][1], bot[-1][2], top[-1][2], top[-1][1]))
add('hub', bm, angle=40, closed=False)

# --- Disc ------------------------------------------------------------------------------------------
T = 0.12  # thickness
bm = bmesh.new()
lathe(bm, DISC, [(R_DISC - 0.03, Z_DISC + T), (R_PRINT, Z_DISC + T)], 160)
add('print', bm, closed=False)
bm = bmesh.new()
lathe(bm, DISC, [(R_PRINT, Z_DISC), (R_DISC - 0.03, Z_DISC)], 160)
add('mirror', bm, closed=False)
bm = bmesh.new()
lathe(bm, DISC, [(R_DISC - 0.03, Z_DISC), (R_DISC, Z_DISC + 0.03), (R_DISC, Z_DISC + T - 0.03), (R_DISC - 0.03, Z_DISC + T)], 160)
add('edge', bm, angle=80, closed=False)
bm = bmesh.new()
lathe(bm, DISC, [(R_PRINT + 0.005, Z_DISC + T), (R_PRINT - 0.02, Z_DISC + T + 0.02), (R_PRINT - 0.06, Z_DISC + T), (R_HOLE + 0.03, Z_DISC + T), (R_HOLE, Z_DISC + T - 0.03), (R_HOLE, Z_DISC + 0.03), (R_HOLE + 0.03, Z_DISC), (R_PRINT, Z_DISC)], 128)
add('inner', bm, angle=50)

# --- Inlay: a strip folded into a square tube inside the spine column --------------------------------
PX0, PX1, PY, PZ0, PZ1 = X0 + 0.2, COL - 0.22, Y1 - 0.28, -Z1 + 0.16, Z1 - 0.2


def quad(name, corners):
    """corners: bottom-left, bottom-right, top-right, top-left as seen from the side it faces."""
    b = bmesh.new()
    uv = b.loops.layers.uv.new('UVMap')
    rows = 24  # a slight bow, so the paper does not catch the light like glass
    n = [[None] * 2 for _ in range(rows + 1)]
    for i in range(rows + 1):
        t = i / rows
        for s in (0, 1):
            lo, hi = corners[s], corners[3 - s]
            p = [lo[k] + (hi[k] - lo[k]) * t for k in range(3)]
            n[i][s] = b.verts.new(to_blender(p))
    for i in range(rows):
        f = b.faces.new((n[i][0], n[i][1], n[i + 1][1], n[i + 1][0]))
        for loop, c in zip(f.loops, ((0, i / rows), (1, i / rows), (1, (i + 1) / rows), (0, (i + 1) / rows))):
            loop[uv].uv = c
    add(name, b, closed=False)


quad('label_front', [(PX0, -PY, PZ1), (PX1, -PY, PZ1), (PX1, PY, PZ1), (PX0, PY, PZ1)])
quad('label_side', [(PX0, -PY, PZ0), (PX0, -PY, PZ1), (PX0, PY, PZ1), (PX0, PY, PZ0)])
quad('paper_right', [(PX1, -PY, PZ1), (PX1, -PY, PZ0), (PX1, PY, PZ0), (PX1, PY, PZ1)])
quad('paper_back', [(PX1, -PY, PZ0), (PX0, -PY, PZ0), (PX0, PY, PZ0), (PX1, PY, PZ0)])

out = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'public/models/case.glb'
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_apply=True, export_yup=True, export_materials='NONE', export_normals=True)
for ob in bpy.context.scene.objects:
    me = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    me.calc_loop_triangles()
    print('PART', ob.name, len(me.loop_triangles), 'triangles')
