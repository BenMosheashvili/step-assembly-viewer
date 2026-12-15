"""Builds the sample STEP assembly that ships with the viewer.

A small shaft drive: base plate, two pillow-block sub-assemblies (housing,
bearing, bolts, washers), a stepped shaft, a spur gear, a V-belt pulley and
rubber feet. Run with CadQuery 2.x:

    python tools/make_sample.py public/samples/shaft-drive.step
"""
import math
import sys

import cadquery as cq

OUT = sys.argv[1] if len(sys.argv) > 1 else "shaft-drive.step"

PLATE = (260.0, 130.0, 12.0)
AXIS_Z = PLATE[2] + 55.0  # shaft centre height above the plate's underside
BRG_OD, BRG_ID, BRG_W = 42.0, 20.0, 12.0  # 6004 deep-groove ball bearing

C = cq.Color


def base_plate():
    sx, sy, sz = PLATE
    p = cq.Workplane("XY").box(sx, sy, sz, centered=(True, True, False))
    p = p.edges("|Z").fillet(8)
    p = p.faces(">Z").workplane().rect(sx - 24, sy - 24, forConstruction=True).vertices().hole(9)
    # threaded holes for the pillow blocks
    for x in (-75, 75):
        p = p.faces(">Z").workplane(origin=(0, 0, sz)).pushPoints([(x, -30), (x, 30)]).hole(6.8, sz)
    # weight-saving slot
    p = p.faces(">Z").workplane(origin=(0, 0, sz)).slot2D(90, 18).cutBlind(-sz)
    return p


def housing():
    h = AXIS_Z - PLATE[2]
    foot = cq.Workplane("XY").box(34, 96, 16, centered=(True, True, False))
    foot = foot.edges("|Z").fillet(5)
    web = cq.Workplane("XY").box(30, 58, h, centered=(True, True, False))
    boss = cq.Workplane("YZ").workplane(offset=-17).center(0, h).circle(BRG_OD / 2 + 10).extrude(34)
    body = foot.union(web).union(boss)
    body = body.cut(cq.Workplane("YZ").workplane(offset=-20).center(0, h).circle(BRG_OD / 2).extrude(40))
    body = body.cut(cq.Workplane("XY").pushPoints([(0, -30), (0, 30)]).circle(4.5).extrude(16))
    # grease nipple boss on top
    body = body.union(cq.Workplane("XY").workplane(offset=h + BRG_OD / 2 + 8).circle(5).extrude(6))
    return body


def bearing():
    outer = cq.Workplane("YZ").circle(BRG_OD / 2).circle(BRG_OD / 2 - 4).extrude(BRG_W).translate((-BRG_W / 2, 0, 0))
    inner = cq.Workplane("YZ").circle(BRG_ID / 2 + 4).circle(BRG_ID / 2).extrude(BRG_W).translate((-BRG_W / 2, 0, 0))
    r = (BRG_OD / 2 - 4 + BRG_ID / 2 + 4) / 2
    balls = None
    for i in range(9):
        a = 2 * math.pi * i / 9
        b = cq.Workplane("XY").sphere(3.6).translate((0, r * math.cos(a), r * math.sin(a)))
        balls = b if balls is None else balls.union(b)
    return outer.union(inner).union(balls)


def hex_bolt(length=30.0, d=8.0):
    head = cq.Workplane("XY").polygon(6, 13 / math.cos(math.pi / 6)).extrude(5.3)
    head = head.edges(">Z").chamfer(0.8)
    shank = cq.Workplane("XY").circle(d / 2).extrude(-length)
    return head.union(shank)


def washer():
    return cq.Workplane("XY").circle(8).circle(4.3).extrude(1.6)


def shaft():
    seg = [(-150, 16, 22), (-128, 20, 60), (-68, 26, 136), (68, 20, 60), (128, 16, 22)]
    s = None
    for x0, d, L in seg:
        c = cq.Workplane("YZ").workplane(offset=x0).circle(d / 2).extrude(L)
        s = c if s is None else s.union(c)
    # keyway on the pulley end
    key = cq.Workplane("XY").box(18, 5, 4).translate((139, 0, 8 - 1.5))
    s = s.cut(key)
    return s


def spur_gear(teeth=28, module=2.5, width=18.0):
    rp = teeth * module / 2
    ra, rf = rp + module, rp - 1.25 * module
    pts = []
    for i in range(teeth):
        a0 = 2 * math.pi * i / teeth
        step = 2 * math.pi / teeth
        for frac, r in ((0.0, rf), (0.18, rf), (0.32, ra), (0.68, ra), (0.82, rf)):
            a = a0 + frac * step
            pts.append((r * math.cos(a), r * math.sin(a)))
    g = cq.Workplane("YZ").polyline(pts).close().extrude(width)
    g = g.cut(cq.Workplane("YZ").circle(8).extrude(width))
    g = g.cut(cq.Workplane("YZ").workplane(offset=width - 5).circle(rf - 6).circle(16).extrude(5))
    for i in range(6):
        a = 2 * math.pi * i / 6
        r = (rf - 6 + 16) / 2
        g = g.cut(cq.Workplane("YZ").center(r * math.cos(a), r * math.sin(a)).circle(5).extrude(width))
    return g.translate((-width / 2, 0, 0))


def pulley(d=110.0, width=22.0):
    r = d / 2
    prof = [(8, 0), (r, 0), (r, 3), (r - 11, width / 2 - 1), (r - 11, width / 2 + 1), (r, width - 3), (r, width), (8, width)]
    # revolve profile drawn in the XY plane (x = axial, y = radial) about the X axis
    sk = cq.Workplane("XY").polyline([(pp[1], pp[0]) for pp in prof]).close().revolve(360, (0, 0, 0), (1, 0, 0))
    sk = sk.cut(cq.Workplane("YZ").workplane(offset=3).circle(r - 14).circle(18).extrude(width - 6))
    for i in range(5):
        a = 2 * math.pi * i / 5 + 0.3
        rr = (r - 14 + 18) / 2
        sk = sk.cut(cq.Workplane("YZ").center(rr * math.cos(a), rr * math.sin(a)).circle(9).extrude(width))
    return sk.translate((-width / 2, 0, 0))


def foot():
    return cq.Workplane("XY").circle(9).extrude(-8).edges("<Z").fillet(2)


def pillow_block(name):
    a = cq.Assembly(name=name)
    a.add(housing(), name=f"{name}_HOUSING", color=C(0.80, 0.16, 0.12))
    a.add(bearing(), name=f"{name}_BEARING_6004", color=C(0.78, 0.80, 0.83),
          loc=cq.Location((0, 0, AXIS_Z - PLATE[2])))
    for i, y in enumerate((-30, 30)):
        a.add(washer(), name=f"{name}_WASHER_{i + 1}", color=C(0.62, 0.64, 0.66),
              loc=cq.Location((0, y, 16)))
        a.add(hex_bolt(28), name=f"{name}_BOLT_M8x28_{i + 1}", color=C(0.15, 0.15, 0.17),
              loc=cq.Location((0, y, 17.6)))
    return a


asm = cq.Assembly(name="SHAFT_DRIVE_ASM")
asm.add(base_plate(), name="BASE_PLATE", color=C(0.30, 0.33, 0.36))
asm.add(pillow_block("PILLOW_BLOCK_L"), loc=cq.Location((-75, 0, PLATE[2])))
asm.add(pillow_block("PILLOW_BLOCK_R"), loc=cq.Location((75, 0, PLATE[2])))
asm.add(shaft(), name="SHAFT_D20", color=C(0.70, 0.72, 0.74), loc=cq.Location((0, 0, AXIS_Z)))
asm.add(spur_gear(), name="SPUR_GEAR_Z28_M2.5", color=C(0.85, 0.65, 0.25), loc=cq.Location((-139, 0, AXIS_Z)))
asm.add(pulley(), name="V_PULLEY_D110", color=C(0.20, 0.45, 0.85), loc=cq.Location((139, 0, AXIS_Z)))
asm.add(cq.Workplane("XY").box(16, 5, 5), name="KEY_5x5x16", color=C(0.35, 0.35, 0.38),
        loc=cq.Location((139, 0, AXIS_Z + 8 - 1.5)))
for i, (x, y) in enumerate([(-118, -53), (118, -53), (-118, 53), (118, 53)]):
    asm.add(foot(), name=f"RUBBER_FOOT_{i + 1}", color=C(0.08, 0.08, 0.08), loc=cq.Location((x, y, 0)))

asm.save(OUT, exportType="STEP")
print("wrote", OUT)
