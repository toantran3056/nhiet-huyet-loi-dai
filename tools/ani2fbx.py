#!/usr/bin/env python3
"""ani2fbx - convert skeletal .ani animations (3ds Max Biped export) to binary .fbx.

Usage:
    python tools/ani2fbx.py input.ani [output.fbx] [--mixamo-names] [--scale 1.0] [--keep-mesh]
    python tools/ani2fbx.py folder_with_ani_files [output_folder] [--mixamo-names]

  --mixamo-names  rename Biped bones to mixamorig:* (Hips, Spine, LeftUpLeg, ...) so the FBX can go straight
                  into docs/anims/newchar/<char>/ and tools/retarget-mixamo.mjs --char <char>.
  --keep-mesh     also export the yellow bone-shape preview mesh (default: armature + animation only).

Pipeline: .ani -> ani2glb.py -> temporary .glb -> Blender (headless) -> .fbx.
Needs Blender: found automatically under "C:\\Program Files\\Blender Foundation", or set BLENDER=path\\to\\blender.exe.
"""
import glob
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ani2glb  # noqa: E402

BLENDER_SCRIPT = r'''
import bpy, sys
args = sys.argv[sys.argv.index("--") + 1:]
glb, fbx, keep_mesh, anim_name = args[0], args[1], args[2] == "1", args[3]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = 30  # glTF seconds -> 30 fps frames (game pipeline samples at 30)
bpy.ops.import_scene.gltf(filepath=glb)
if not keep_mesh:
    for ob in list(bpy.data.objects):
        if ob.type == "MESH":
            bpy.data.objects.remove(ob, do_unlink=True)
arm = next(ob for ob in bpy.data.objects if ob.type == "ARMATURE")
arm.name = "Armature"
bpy.context.scene.name = anim_name  # FBX take name
act = arm.animation_data.action if arm.animation_data else None
if act:
    act.name = anim_name
    fr = act.frame_range
    bpy.context.scene.frame_start, bpy.context.scene.frame_end = int(fr[0]), int(round(fr[1]))
bpy.ops.export_scene.fbx(
    filepath=fbx, use_selection=False,
    object_types={"ARMATURE", "MESH"} if keep_mesh else {"ARMATURE"},
    add_leaf_bones=False, bake_anim=True, bake_anim_use_all_actions=False,
    bake_anim_use_nla_strips=False, bake_anim_force_startend_keying=True, bake_anim_simplify_factor=0.0,
    armature_nodetype="NULL", apply_scale_options="FBX_SCALE_ALL",
)
print("ANI2FBX_OK", fbx)
'''


def find_blender():
    env = os.environ.get("BLENDER")
    if env and os.path.isfile(env):
        return env
    cands = sorted(glob.glob(r"C:\Program Files\Blender Foundation\Blender*\blender.exe"), reverse=True)
    if cands:
        return cands[0]
    from shutil import which
    return which("blender")


def convert(ani_path, fbx_path, blender, scale=1.0, mixamo=False, keep_mesh=False):
    with tempfile.TemporaryDirectory() as tmp:
        glb = os.path.join(tmp, "anim.glb")
        script = os.path.join(tmp, "export.py")
        n, dur, _ = ani2glb.convert(ani_path, glb, scale, True, mixamo)
        with open(script, "w", encoding="utf8") as f:
            f.write(BLENDER_SCRIPT)
        name = os.path.splitext(os.path.basename(ani_path))[0]
        r = subprocess.run([blender, "-b", "--factory-startup", "--python", script, "--",
                            glb, os.path.abspath(fbx_path), "1" if keep_mesh else "0", name],
                           capture_output=True, text=True, encoding="utf8", errors="replace")
        if "ANI2FBX_OK" not in r.stdout:
            tail = (r.stdout + r.stderr).strip().splitlines()[-15:]
            raise RuntimeError("Blender export failed:\n  " + "\n  ".join(tail))
    return n, dur


def main(argv):
    args = [a for a in argv if not a.startswith("--")]
    scale = 1.0
    if "--scale" in argv:
        v = argv[argv.index("--scale") + 1]
        scale = float(v)
        args.remove(v)
    if not args:
        print(__doc__)
        return 1
    blender = find_blender()
    if not blender:
        print("Blender not found. Install Blender or set BLENDER=path\\to\\blender.exe")
        return 1
    src = args[0]
    if os.path.isdir(src):
        out_dir = args[1] if len(args) > 1 else src
        os.makedirs(out_dir, exist_ok=True)
        jobs = [(os.path.join(src, f), os.path.join(out_dir, os.path.splitext(f)[0] + ".fbx"))
                for f in sorted(os.listdir(src)) if f.lower().endswith(".ani")]
    else:
        jobs = [(src, args[1] if len(args) > 1 else os.path.splitext(src)[0] + ".fbx")]
    failed = 0
    for a, out in jobs:
        try:
            n, dur = convert(a, out, blender, scale, "--mixamo-names" in argv, "--keep-mesh" in argv)
            print(f"OK   {a} -> {out}  ({n} bones, {dur:.2f}s)")
        except Exception as e:
            failed += 1
            print(f"FAIL {a}: {e}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
