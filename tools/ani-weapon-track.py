#!/usr/bin/env python3
"""Per-sim-tick held-weapon direction from a Biped .ani, for clips whose weapon turns inside the hand.

    python tools/ani-weapon-track.py in.ani out.json --knots "[[0,0],[30,0.2],...]" [--ticks 150]
        [--bone Bone_weapon01] [--blade -y] [--edge x]

The game normally aims a mocap spear from the left hand to the right hand. When the source rotates the weapon
inside the hand (spins, reverse grips, planting it upright with both hands stacked) that line is meaningless, so
this samples the weapon bone itself: `blade` is the bone-local axis pointing from the grip to the blade tip and
`edge` the one across the blade. Output (character space, +Z forward, +Y up; sampled at each sim tick through the
same warp knots as tools/retarget-mixamo.mjs):
    {"x":[..], "y":[..], "z":[..], "ex":[..], "ey":[..], "ez":[..]}
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ani2glb as A  # noqa: E402

AXES = {'x': (1, 0, 0), '-x': (-1, 0, 0), 'y': (0, 1, 0), '-y': (0, -1, 0), 'z': (0, 0, 1), '-z': (0, 0, -1)}


def qrot(q, v):
    return A.q_mul(A.q_mul(q, (v[0], v[1], v[2], 0)), (-q[0], -q[1], -q[2], q[3]))[:3]


def rot_track(keys, default):
    if not keys:
        return [(0, default)]
    out, cur = [], None
    for k in keys:
        q = A.q_axis_angle(*k[1:])
        cur = q if cur is None else A.q_norm(A.q_mul(q, cur))
        out.append((k[0], A.mirror_q(cur)))
    return out


def rot_at(vals, t):
    if t <= vals[0][0]:
        return vals[0][1]
    for (t0, v0), (t1, v1) in zip(vals, vals[1:]):
        if t0 <= t <= t1:
            u = (t - t0) / max(1, t1 - t0)
            if sum(a * b for a, b in zip(v0, v1)) < 0:
                v1 = tuple(-c for c in v1)
            return A.q_norm(tuple(a + (b - a) * u for a, b in zip(v0, v1)))
    return vals[-1][1]


def warp(knots, tick):
    for (t0, s0), (t1, s1) in zip(knots, knots[1:]):
        if t0 <= tick <= t1:
            return s0 + (s1 - s0) * (tick - t0) / max(1e-9, t1 - t0)
    return knots[-1][1]


def main(argv):
    args = [a for a in argv]
    src, out = args[0], args[1]

    def opt(name, default):
        return args[args.index(name) + 1] if name in args else default
    knots = json.loads(opt('--knots', '[[0,0]]'))
    ticks = int(opt('--ticks', '150'))
    bone = opt('--bone', 'Bone_weapon01')
    blade, edge = AXES[opt('--blade', '-y')], AXES[opt('--edge', 'x')]

    _, bones = A.parse_ani(open(src, 'rb').read())
    parents = A.build_parents(bones)
    by = {b['name']: b for b in bones}
    if bone not in by:
        raise SystemExit(f'{bone} not in {src}')
    chain = []
    n = bone
    while n is not None:
        chain.append(n)
        n = parents[n]
    chain.reverse()  # root .. weapon (only rotations matter for a direction)
    tracks = {n: rot_track(by[n]['rot'], A.mirror_q(A.q_from_rows(by[n]['matrix']))) for n in chain}

    res = {k: [] for k in ('x', 'y', 'z', 'ex', 'ey', 'ez')}
    for tick in range(ticks + 1):
        t = warp(knots, tick) * 4800
        q = (0.0, 0.0, 0.0, 1.0)
        for n in chain:
            q = A.q_mul(q, rot_at(tracks[n], t))
        d, e = qrot(q, blade), qrot(q, edge)
        for k, v in zip(('x', 'y', 'z', 'ex', 'ey', 'ez'), (*d, *e)):
            res[k].append(round(v, 4))
    with open(out, 'w') as f:
        json.dump(res, f)
    print(f'OK {out}: {ticks + 1} ticks, bone {bone}')


if __name__ == '__main__':
    main(sys.argv[1:])
