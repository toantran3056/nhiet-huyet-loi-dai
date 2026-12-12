#!/usr/bin/env python3
"""ani2glb - convert skeletal .ani animations (3ds Max Biped export, e.g. kiemkhachskill.ani) to .glb.

Usage:
    python tools/ani2glb.py input.ani [output.glb] [--scale 1.0] [--no-mesh] [--mixamo-names]
    python tools/ani2glb.py folder_with_ani_files [output_folder]

No external dependencies (only Python 3 standard library).

File layout (reverse engineered, little-endian):
    0x000  header, 0x201 bytes (ints: [2]=?, [3..7]=event ticks?, [14]=30, [15]=320 key step, [16]=?)
    0x201  bone records until EOF, depth-first order:
        char  name[50]
        float matrix[16]            rest local transform, row-vector (rows = X,Y,Z axis, T)
        int   posCount; { int tick; float x,y,z } * posCount         absolute local position
        int   rotCount; { int tick; float ax,ay,az,angle } * rotCount
              key 0 = absolute local rotation (axis + radians),
              key n = delta: q_n = delta_n * q_(n-1)   (3ds Max TCB relative keys)
    Time: 4800 ticks per second. Data is left-handed Y-up (D3D); Z is mirrored for glTF.
    The file has no parent links: the hierarchy is rebuilt from Biped naming rules.
"""
import json
import math
import os
import re
import struct
import sys

TICKS_PER_SEC = 4800.0
HEADER_SIZE = 0x201
NAME_SIZE = 50


# ---------------------------------------------------------------- math
def q_axis_angle(x, y, z, a):
    n = math.sqrt(x * x + y * y + z * z)
    if n < 1e-9 or abs(a) < 1e-12:
        return (0.0, 0.0, 0.0, 1.0)
    s = math.sin(a / 2) / n
    return (x * s, y * s, z * s, math.cos(a / 2))


def q_mul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz)


def q_norm(q):
    n = math.sqrt(sum(c * c for c in q)) or 1.0
    return tuple(c / n for c in q)


def q_from_rows(m):
    """Quaternion from a row-vector 4x4 (rows are rotated basis vectors)."""
    r = [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]]
    t = r[0][0] + r[1][1] + r[2][2]
    if t > 0:
        s = math.sqrt(t + 1) * 2
        return q_norm(((r[2][1] - r[1][2]) / s, (r[0][2] - r[2][0]) / s, (r[1][0] - r[0][1]) / s, s / 4))
    i = max(range(3), key=lambda k: r[k][k])
    j, k = (i + 1) % 3, (i + 2) % 3
    s = math.sqrt(max(1e-12, 1 + r[i][i] - r[j][j] - r[k][k])) * 2
    q = [0.0, 0.0, 0.0, 0.0]
    q[i] = s / 4
    q[j] = (r[j][i] + r[i][j]) / s
    q[k] = (r[k][i] + r[i][k]) / s
    q[3] = (r[k][j] - r[j][k]) / s
    return q_norm(tuple(q))


def mirror_t(t):  # left-handed -> right-handed (flip Z)
    return (t[0], t[1], -t[2])


def mirror_q(q):
    return (-q[0], -q[1], q[2], q[3])


def mat_from_trs(t, q, s=1.0):
    """Column-major 4x4 (glTF order)."""
    x, y, z, w = q
    return [
        (1 - 2 * (y * y + z * z)) * s, (2 * (x * y + z * w)) * s, (2 * (x * z - y * w)) * s, 0.0,
        (2 * (x * y - z * w)) * s, (1 - 2 * (x * x + z * z)) * s, (2 * (y * z + x * w)) * s, 0.0,
        (2 * (x * z + y * w)) * s, (2 * (y * z - x * w)) * s, (1 - 2 * (x * x + y * y)) * s, 0.0,
        t[0], t[1], t[2], 1.0,
    ]


def mat_mul(a, b):  # column-major a*b
    out = [0.0] * 16
    for c in range(4):
        for r in range(4):
            out[c * 4 + r] = sum(a[k * 4 + r] * b[c * 4 + k] for k in range(4))
    return out


def mat_inv_rigid(m):  # inverse of rotation+translation
    r = [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]]
    t = (m[12], m[13], m[14])
    rt = [[r[j][i] for j in range(3)] for i in range(3)]
    ti = [-(rt[i][0] * t[0] + rt[i][1] * t[1] + rt[i][2] * t[2]) for i in range(3)]
    return [rt[0][0], rt[1][0], rt[2][0], 0.0,
            rt[0][1], rt[1][1], rt[2][1], 0.0,
            rt[0][2], rt[1][2], rt[2][2], 0.0,
            ti[0], ti[1], ti[2], 1.0]


# ---------------------------------------------------------------- parsing
def parse_ani(data):
    if len(data) < HEADER_SIZE + NAME_SIZE + 72:
        raise ValueError("file too small")
    header = list(struct.unpack_from("<32i", data, 0))
    bones = []
    o = HEADER_SIZE
    while o < len(data):
        name = data[o:o + NAME_SIZE].split(b"\0")[0].decode("latin1")
        o += NAME_SIZE
        m = struct.unpack_from("<16f", data, o)
        o += 64
        pc = struct.unpack_from("<i", data, o)[0]
        o += 4
        if not 0 <= pc < 100000:
            raise ValueError(f"bad position key count {pc} at bone '{name}'")
        pk = [struct.unpack_from("<i3f", data, o + i * 16) for i in range(pc)]
        o += 16 * pc
        rc = struct.unpack_from("<i", data, o)[0]
        o += 4
        if not 0 <= rc < 100000:
            raise ValueError(f"bad rotation key count {rc} at bone '{name}'")
        rk = [struct.unpack_from("<i4f", data, o + i * 20) for i in range(rc)]
        o += 20 * rc
        bones.append({"name": name, "matrix": m, "pos": pk, "rot": rk})
    if o != len(data):
        raise ValueError("record layout did not end exactly at EOF")
    return header, bones


def build_parents(bones):
    names = [b["name"] for b in bones]
    have = set(names)
    lookup = {n.lower(): n for n in names}
    root = names[0]
    prefix = root  # usually "Bip01"

    def bp(s):
        return lookup.get(f"{prefix} {s}".lower())

    parents = {}
    rules = {
        "footsteps": root, "pelvis": root, "spine": "pelvis", "spine1": "spine", "spine2": "spine1",
        "spine3": "spine2", "neck": None, "head": "neck",
    }
    spines = [s for s in ("spine3", "spine2", "spine1", "spine") if bp(s)]
    top_spine = bp(spines[0]) if spines else None
    for n in names[1:]:
        low = n.lower()
        tail = low[len(prefix) + 1:] if low.startswith(prefix.lower() + " ") else None
        p = None
        if tail is not None:
            if tail in rules:
                r = rules[tail]
                p = top_spine if tail == "neck" else (root if r == root else bp(r))
            elif m := re.match(r"([lr]) (clavicle|upperarm|forearm|hand|thigh|calf|horselink|foot|toe0|finger(\d)(\d*))$", tail):
                side, part = m.group(1).upper(), m.group(2)
                # HorseLink: extra lower-leg segment of a digitigrade (beast) Biped, between Calf and Foot
                chain = {"clavicle": "Neck", "upperarm": f"{side} Clavicle", "forearm": f"{side} UpperArm",
                         "hand": f"{side} Forearm", "thigh": "Pelvis", "calf": f"{side} Thigh",
                         "horselink": f"{side} Calf",
                         "foot": f"{side} HorseLink" if bp(f"{side} HorseLink") else f"{side} Calf",
                         "toe0": f"{side} Foot"}
                if part in chain:
                    p = bp(chain[part])
                else:  # finger N, N1, N2
                    p = bp(f"{side} Finger{biped_chain_parent(m.group(3), m.group(4))}") if m.group(4) \
                        else bp(f"{side} Hand")
            elif m := re.match(r"(ponytail|xtra)(\d)(\d*)$", tail):
                p = bp(f"{m.group(1)}{biped_chain_parent(m.group(2), m.group(3))}") if m.group(3) else bp("Head")
            elif m := re.match(r"tail(\d*)$", tail):  # Biped tail: Tail -> Tail1 -> Tail2 ..., rooted at the pelvis
                k = int(m.group(1)) if m.group(1) else 0
                p = bp("Pelvis") if k == 0 else bp("Tail" if k == 1 else f"Tail{k - 1}")
        if p is None:
            # numbered chain: foo_a2 -> foo_a1, Bone_h03 -> Bone_h02
            m = re.match(r"(.*?)(\d+)$", n)
            if m and int(m.group(2)) > 1:
                cand = m.group(1) + str(int(m.group(2)) - 1).zfill(len(m.group(2)))
                if cand in have:
                    p = cand
        if p is None:
            p = guess_attach(n, bones, names, bp)
        parents[n] = p
    parents[root] = None
    return parents


def biped_chain_parent(first, rest):
    """Biped chains: X1 -> X11 -> X12 -> X13 (Finger0 -> Finger01 -> Finger02)."""
    last = int(rest[-1])
    return first if last <= 1 else f"{first}{last - 1}"


def guess_attach(n, bones, names, bp):
    """Root of a custom chain: attach by name hints, otherwise to the pelvis."""
    low = n.lower()
    if "weapon" in low or "dummy" in low:
        return bp("R Hand") or names[0]
    if "mangto" in low or "cape" in low or "cloak" in low:
        return bp("Spine1") or bp("Spine") or names[0]
    if re.match(r"bone_h", low) or "hair" in low or "toc" in low:
        return bp("Head") or names[0]
    return bp("Pelvis") or names[0]


# ---------------------------------------------------------------- glTF
class Bin:
    def __init__(self):
        self.buf = bytearray()
        self.views = []
        self.accessors = []

    def add(self, fmt_char, values, comps, gl_type, target=None, minmax=False, ctype=5126):
        while len(self.buf) % 4:
            self.buf.append(0)
        off = len(self.buf)
        flat = [v for item in values for v in (item if isinstance(item, (tuple, list)) else (item,))]
        self.buf += struct.pack("<%d%s" % (len(flat), fmt_char), *flat)
        view = {"buffer": 0, "byteOffset": off, "byteLength": len(self.buf) - off}
        if target:
            view["target"] = target
        self.views.append(view)
        acc = {"bufferView": len(self.views) - 1, "componentType": ctype, "count": len(values), "type": gl_type}
        if minmax:
            cols = [flat[i::comps] for i in range(comps)]
            acc["min"] = [min(c) for c in cols]
            acc["max"] = [max(c) for c in cols]
        self.accessors.append(acc)
        return len(self.accessors) - 1


def bone_shape(length_vec, radius):
    """Octahedral bone from origin to length_vec (local space). Returns positions, indices."""
    L = math.sqrt(sum(c * c for c in length_vec))
    if L < 1e-6:
        r = radius
        pts = [(r, 0, 0), (-r, 0, 0), (0, r, 0), (0, -r, 0), (0, 0, r), (0, 0, -r)]
        tri = [(0, 2, 4), (2, 1, 4), (1, 3, 4), (3, 0, 4), (2, 0, 5), (1, 2, 5), (3, 1, 5), (0, 3, 5)]
        return pts, tri
    d = [c / L for c in length_vec]
    up = (0, 1, 0) if abs(d[1]) < 0.9 else (1, 0, 0)
    u = (d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0])
    un = math.sqrt(sum(c * c for c in u))
    u = [c / un for c in u]
    v = (d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0])
    r = min(radius, L * 0.15)
    mid = [c * 0.18 * L for c in d]
    ring = [tuple(mid[i] + r * (s1 * u[i] + s2 * v[i]) for i in range(3))
            for s1, s2 in ((1, 0), (0, 1), (-1, 0), (0, -1))]
    pts = [(0.0, 0.0, 0.0)] + ring + [tuple(length_vec)]
    tri = []
    for i in range(4):
        a, b = 1 + i, 1 + (i + 1) % 4
        tri.append((0, b, a))
        tri.append((5, a, b))
    return pts, tri


BIPED_TO_MIXAMO = {
    "Pelvis": "Hips", "Spine": "Spine", "Spine1": "Spine1", "Spine2": "Spine2", "Neck": "Neck", "Head": "Head",
    "L Clavicle": "LeftShoulder", "L UpperArm": "LeftArm", "L Forearm": "LeftForeArm", "L Hand": "LeftHand",
    "R Clavicle": "RightShoulder", "R UpperArm": "RightArm", "R Forearm": "RightForeArm", "R Hand": "RightHand",
    "L Finger0": "LeftHandThumb1", "L Finger01": "LeftHandThumb2", "L Finger02": "LeftHandThumb3",
    "R Finger0": "RightHandThumb1", "R Finger01": "RightHandThumb2", "R Finger02": "RightHandThumb3",
    "L Thigh": "LeftUpLeg", "L Calf": "LeftLeg", "L Foot": "LeftFoot", "L Toe0": "LeftToeBase",
    "R Thigh": "RightUpLeg", "R Calf": "RightLeg", "R Foot": "RightFoot", "R Toe0": "RightToeBase",
}


def mixamo_name(name, root):
    """'Bip01 L Thigh' -> 'mixamorig:LeftUpLeg'; bones without a Mixamo equivalent keep their name."""
    if name.startswith(root + " "):
        key = name[len(root) + 1:]
        if key in BIPED_TO_MIXAMO:
            return "mixamorig:" + BIPED_TO_MIXAMO[key]
    return name


def convert(ani_path, glb_path, scale=1.0, with_mesh=True, mixamo=False):
    with open(ani_path, "rb") as f:
        data = f.read()
    header, bones = parse_ani(data)
    parents = build_parents(bones)
    names = [b["name"] for b in bones]
    index = {n: i for i, n in enumerate(names)}

    rest_t, rest_q = [], []
    for b in bones:
        m = b["matrix"]
        rest_t.append(mirror_t(tuple(c * scale for c in m[12:15])))
        rest_q.append(mirror_q(q_from_rows(m)))

    children = {n: [] for n in names}
    for n, p in parents.items():
        if p:
            children[p].append(n)

    nodes = []
    for i, b in enumerate(bones):
        out_name = mixamo_name(b["name"], names[0]) if mixamo else b["name"]
        node = {"name": out_name, "translation": list(rest_t[i]), "rotation": list(rest_q[i])}
        kids = [index[c] for c in children[b["name"]]]
        if kids:
            node["children"] = kids
        nodes.append(node)

    bin_ = Bin()
    samplers, channels = [], []
    end_tick = 0

    def add_channel(node_i, path, times, values, gl_type):
        t_acc = bin_.add("f", times, 1, "SCALAR", minmax=True)
        v_acc = bin_.add("f", values, 4 if gl_type == "VEC4" else 3, gl_type)
        samplers.append({"input": t_acc, "output": v_acc, "interpolation": "LINEAR"})
        channels.append({"sampler": len(samplers) - 1, "target": {"node": node_i, "path": path}})

    for i, b in enumerate(bones):
        if b["pos"]:
            times = [k[0] / TICKS_PER_SEC for k in b["pos"]]
            vals = [mirror_t((k[1] * scale, k[2] * scale, k[3] * scale)) for k in b["pos"]]
            add_channel(i, "translation", times, vals, "VEC3")
            end_tick = max(end_tick, b["pos"][-1][0])
        if b["rot"]:
            times, vals, cur = [], [], None
            for k in b["rot"]:
                q = q_axis_angle(*k[1:])
                cur = q if cur is None else q_norm(q_mul(q, cur))
                out = mirror_q(cur)
                if vals and sum(a * c for a, c in zip(out, vals[-1])) < 0:
                    out = tuple(-c for c in out)
                times.append(k[0] / TICKS_PER_SEC)
                vals.append(out)
            add_channel(i, "rotation", times, vals, "VEC4")
            end_tick = max(end_tick, b["rot"][-1][0])

    scene_nodes = [0]
    gltf = {
        "asset": {"version": "2.0", "generator": "ani2glb.py"},
        "scene": 0,
        "nodes": nodes,
    }
    anim_name = os.path.splitext(os.path.basename(ani_path))[0]
    gltf["animations"] = [{
        "name": anim_name, "samplers": samplers, "channels": channels,
        "extras": {"aniHeader": header[:17], "durationSec": end_tick / TICKS_PER_SEC},
    }]

    if with_mesh:
        # world rest matrices for inverse bind
        world = [None] * len(bones)

        def wm(i):
            if world[i] is None:
                local = mat_from_trs(rest_t[i], rest_q[i])
                p = parents[names[i]]
                world[i] = local if p is None else mat_mul(wm(index[p]), local)
            return world[i]

        ibm = [mat_inv_rigid(wm(i)) for i in range(len(bones))]
        pos, joints, weights, idx = [], [], [], []
        height = max(1e-3, max(abs(wm(i)[13]) for i in range(len(bones))))
        radius = height * 0.012
        for i, n in enumerate(names):
            kids = children[n]
            if n.lower().endswith("footsteps"):
                continue
            if kids:
                tip = [sum(rest_t[index[c]][k] for c in kids) / len(kids) for k in range(3)]
                if len(kids) > 1:  # branch: aim at first child that is not lateral
                    tip = list(rest_t[index[kids[0]]])
            else:
                tip = [0.0, 0.0, 0.0]
            pts, tri = bone_shape(tip, radius)
            base = len(pos)
            for p in pts:  # bake into world rest space
                w = wm(i)
                pos.append(tuple(w[r] * p[0] + w[4 + r] * p[1] + w[8 + r] * p[2] + w[12 + r] for r in range(3)))
                joints.append((i, 0, 0, 0))
                weights.append((1.0, 0.0, 0.0, 0.0))
            idx += [base + a for t in tri for a in t]
        a_pos = bin_.add("f", pos, 3, "VEC3", target=34962, minmax=True)
        a_j = bin_.add("H", joints, 4, "VEC4", target=34962, ctype=5123)
        a_w = bin_.add("f", weights, 4, "VEC4", target=34962)
        a_i = bin_.add("I", idx, 1, "SCALAR", target=34963, ctype=5125)
        a_ibm = bin_.add("f", ibm, 16, "MAT4")
        gltf["materials"] = [{"name": "bone", "pbrMetallicRoughness": {
            "baseColorFactor": [0.85, 0.75, 0.35, 1.0], "metallicFactor": 0.0, "roughnessFactor": 0.8}}]
        gltf["meshes"] = [{"name": "bones_preview", "primitives": [{
            "attributes": {"POSITION": a_pos, "JOINTS_0": a_j, "WEIGHTS_0": a_w},
            "indices": a_i, "material": 0}]}]
        gltf["skins"] = [{"name": "Armature", "joints": list(range(len(bones))),
                          "skeleton": 0, "inverseBindMatrices": a_ibm}]
        nodes.append({"name": "bones_preview", "mesh": 0, "skin": 0})
        scene_nodes.append(len(nodes) - 1)

    gltf["scenes"] = [{"nodes": scene_nodes}]
    gltf["accessors"] = bin_.accessors
    gltf["bufferViews"] = bin_.views
    while len(bin_.buf) % 4:
        bin_.buf.append(0)
    gltf["buffers"] = [{"byteLength": len(bin_.buf)}]

    js = json.dumps(gltf, separators=(",", ":")).encode("utf8")
    while len(js) % 4:
        js += b" "
    total = 12 + 8 + len(js) + 8 + len(bin_.buf)
    with open(glb_path, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total))
        f.write(struct.pack("<II", len(js), 0x4E4F534A) + js)
        f.write(struct.pack("<II", len(bin_.buf), 0x004E4942) + bin_.buf)
    return len(bones), end_tick / TICKS_PER_SEC, parents


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    scale = 1.0
    if "--scale" in argv:
        scale = float(argv[argv.index("--scale") + 1])
        args.remove(argv[argv.index("--scale") + 1])
    with_mesh = "--no-mesh" not in argv
    verbose = "--tree" in argv
    if not args:
        print(__doc__)
        return 1
    src = args[0]
    if os.path.isdir(src):
        out_dir = args[1] if len(args) > 1 else src
        os.makedirs(out_dir, exist_ok=True)
        jobs = [(os.path.join(src, f), os.path.join(out_dir, os.path.splitext(f)[0] + ".glb"))
                for f in sorted(os.listdir(src)) if f.lower().endswith(".ani")]
    else:
        jobs = [(src, args[1] if len(args) > 1 else os.path.splitext(src)[0] + ".glb")]
    failed = 0
    for a, g in jobs:
        try:
            n, dur, parents = convert(a, g, scale, with_mesh, "--mixamo-names" in argv)
            print(f"OK   {a} -> {g}  ({n} bones, {dur:.2f}s)")
            if verbose:
                for c, p in parents.items():
                    print(f"       {c}  <-  {p}")
        except Exception as e:  # keep going in batch mode
            failed += 1
            print(f"FAIL {a}: {e}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
