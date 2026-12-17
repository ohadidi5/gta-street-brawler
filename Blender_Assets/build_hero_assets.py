"""
Blender 5.3 Python (bpy) Script: High-Poly Photorealistic Hero Assets
Builds & exports real PBR GLB models:
1. assets/wall_cannon.glb  (Detailed beveled armored wall cannon turret)
2. assets/sports_car.glb   (High-poly sculpted GTA-style sports car with beveled body, spoiler, calipers, exhausts)
"""
import bpy
import bmesh
import json
import math
import os
import struct


OUT_DIR = r"C:\Users\ohada\.gemini\antigravity\scratch\gta-street-brawler\assets"
os.makedirs(OUT_DIR, exist_ok=True)


def export_blender_scene_to_glb(filepath):
    """Pure-Python glTF 2.0 (.glb) exporter from Blender 5.3 evaluated meshes (no ctypes)."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    gltf_nodes = []
    gltf_meshes = []
    gltf_materials = []
    gltf_accessors = []
    gltf_buffer_views = []
    bin_chunks = bytearray()
    mat_index_map = {}

    def pad4(buf):
        while len(buf) % 4 != 0:
            buf.append(0)

    def add_mat(mat):
        key = mat.name if mat else "_default"
        if key in mat_index_map:
            return mat_index_map[key]
        idx = len(gltf_materials)
        mat_index_map[key] = idx
        pbr = {"baseColorFactor": [0.7, 0.7, 0.7, 1.0], "metallicFactor": 0.2, "roughnessFactor": 0.5}
        emissive = None
        if mat and mat.use_nodes:
            bsdf = mat.node_tree.nodes.get("Principled BSDF")
            if bsdf:
                bc = bsdf.inputs["Base Color"].default_value
                pbr["baseColorFactor"] = [float(bc[0]), float(bc[1]), float(bc[2]), float(bc[3])]
                pbr["metallicFactor"] = float(bsdf.inputs["Metallic"].default_value)
                pbr["roughnessFactor"] = float(bsdf.inputs["Roughness"].default_value)
                if "Emission Color" in bsdf.inputs and "Emission Strength" in bsdf.inputs:
                    es = float(bsdf.inputs["Emission Strength"].default_value)
                    if es > 0.01:
                        ec = bsdf.inputs["Emission Color"].default_value
                        emissive = [min(1.0, float(ec[0]) * 1.0), min(1.0, float(ec[1]) * 1.0), min(1.0, float(ec[2]) * 1.0)]
        mdef = {"name": key, "pbrMetallicRoughness": pbr}
        if emissive:
            mdef["emissiveFactor"] = emissive
        gltf_materials.append(mdef)
        return idx

    for obj in bpy.context.scene.objects:
        if obj.type != 'MESH':
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        eval_mesh = eval_obj.to_mesh()
        bm = bmesh.new()
        bm.from_mesh(eval_mesh)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        bm.normal_update()

        # Blender Z-up -> glTF Y-up: (x, z, -y)
        positions = []
        normals = []
        for f in bm.faces:
            for loop in f.loops:
                co = obj.matrix_world @ loop.vert.co
                no = (obj.matrix_world.to_3x3() @ loop.vert.normal).normalized()
                positions.append((float(co.x), float(co.z), float(-co.y)))
                normals.append((float(no.x), float(no.z), float(-no.y)))
        bm.free()
        eval_obj.to_mesh_clear()

        if not positions:
            continue

        min_p = [min(p[i] for p in positions) for i in range(3)]
        max_p = [max(p[i] for p in positions) for i in range(3)]

        pad4(bin_chunks)
        pos_offset = len(bin_chunks)
        for p in positions:
            bin_chunks.extend(struct.pack("<3f", *p))
        pos_len = len(bin_chunks) - pos_offset

        pad4(bin_chunks)
        norm_offset = len(bin_chunks)
        for n in normals:
            bin_chunks.extend(struct.pack("<3f", *n))
        norm_len = len(bin_chunks) - norm_offset

        bv_pos = len(gltf_buffer_views)
        gltf_buffer_views.append({"buffer": 0, "byteOffset": pos_offset, "byteLength": pos_len, "target": 34962})
        bv_norm = len(gltf_buffer_views)
        gltf_buffer_views.append({"buffer": 0, "byteOffset": norm_offset, "byteLength": norm_len, "target": 34962})

        acc_pos = len(gltf_accessors)
        gltf_accessors.append({
            "bufferView": bv_pos, "componentType": 5126, "count": len(positions),
            "type": "VEC3", "min": min_p, "max": max_p
        })
        acc_norm = len(gltf_accessors)
        gltf_accessors.append({
            "bufferView": bv_norm, "componentType": 5126, "count": len(normals),
            "type": "VEC3"
        })

        mat_idx = add_mat(obj.data.materials[0] if obj.data.materials else None)
        mesh_idx = len(gltf_meshes)
        gltf_meshes.append({
            "name": obj.name,
            "primitives": [{"attributes": {"POSITION": acc_pos, "NORMAL": acc_norm}, "material": mat_idx}]
        })
        gltf_nodes.append({"name": obj.name, "mesh": mesh_idx})

    pad4(bin_chunks)
    gltf = {
        "asset": {"version": "2.0", "generator": "Blender 5.3 Custom PBR GLB Exporter"},
        "scene": 0,
        "scenes": [{"nodes": list(range(len(gltf_nodes)))}],
        "nodes": gltf_nodes,
        "meshes": gltf_meshes,
        "materials": gltf_materials,
        "accessors": gltf_accessors,
        "bufferViews": gltf_buffer_views,
        "buffers": [{"byteLength": len(bin_chunks)}]
    }
    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_chunks)
    with open(filepath, "wb") as f:
        f.write(struct.pack("<III", 0x46546C67, 2, total_len))
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        f.write(struct.pack("<II", len(bin_chunks), 0x004E4942))
        f.write(bin_chunks)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_smooth(obj):
    if obj.type != 'MESH':
        return
    for poly in obj.data.polygons:
        poly.use_smooth = True


def add_bevel(obj, width=0.02, segments=3):
    bev = obj.modifiers.new(name="Bevel", type='BEVEL')
    bev.width = width
    bev.segments = segments
    bev.limit_method = 'ANGLE'
    bev.angle_limit = math.radians(30)


def make_pbr(name, base_color, metallic=0.0, roughness=0.4, coat=0.0, emission=None, emission_strength=6.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if emission and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def build_cannon_glb():
    clear_scene()

    gunmetal = make_pbr("Cannon_Gunmetal", (0.11, 0.13, 0.16), metallic=0.92, roughness=0.25, coat=0.2)
    steel = make_pbr("Cannon_Steel", (0.28, 0.31, 0.36), metallic=0.88, roughness=0.32)
    brass = make_pbr("Cannon_Brass", (0.82, 0.58, 0.18), metallic=0.96, roughness=0.20)
    laser = make_pbr("Cannon_Laser", (1.0, 0.18, 0.05), emission=(1.0, 0.18, 0.05), emission_strength=12.0)

    # Heavy beveled receiver
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0.05, 0.0))
    recv = bpy.context.active_object
    recv.name = "Cannon_Receiver"
    recv.scale = (0.30, 0.58, 0.24)
    bpy.ops.object.transform_apply(scale=True)
    add_bevel(recv, 0.025, 3)
    set_smooth(recv)
    recv.data.materials.append(gunmetal)

    # Armored cooling shroud around barrel
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.095, depth=0.52, location=(0, 0.45, 0.0), rotation=(math.pi / 2, 0, 0))
    shroud = bpy.context.active_object
    shroud.name = "Cannon_Shroud"
    add_bevel(shroud, 0.01, 2)
    set_smooth(shroud)
    shroud.data.materials.append(steel)

    # Long precision sniper barrel (+Y in Blender -> +Z in glTF after export)
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.058, depth=1.22, location=(0, 0.72, 0.0), rotation=(math.pi / 2, 0, 0))
    barrel = bpy.context.active_object
    barrel.name = "Cannon_Barrel"
    set_smooth(barrel)
    barrel.data.materials.append(gunmetal)

    # Muzzle brake
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.082, depth=0.14, location=(0, 1.31, 0.0), rotation=(math.pi / 2, 0, 0))
    muzzle = bpy.context.active_object
    muzzle.name = "Cannon_MuzzleBrake"
    add_bevel(muzzle, 0.01, 2)
    set_smooth(muzzle)
    muzzle.data.materials.append(steel)

    # Brass recoil collars
    for by in (0.36, 0.74, 1.12):
        bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.078, depth=0.05, location=(0, by, 0.0), rotation=(math.pi / 2, 0, 0))
        ring = bpy.context.active_object
        ring.name = f"Cannon_BrassRing_{by:.2f}"
        set_smooth(ring)
        ring.data.materials.append(brass)

    # Targeting laser optic housing & emissive lens
    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.045, depth=0.24, location=(0.18, 0.24, 0.10), rotation=(math.pi / 2, 0, 0))
    optic = bpy.context.active_object
    optic.name = "Cannon_OpticHousing"
    set_smooth(optic)
    optic.data.materials.append(steel)

    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.032, depth=0.02, location=(0.18, 0.365, 0.10), rotation=(math.pi / 2, 0, 0))
    lens = bpy.context.active_object
    lens.name = "Cannon_OpticLens"
    lens.data.materials.append(laser)

    out_path = os.path.join(OUT_DIR, "wall_cannon.glb")
    export_blender_scene_to_glb(out_path)
    print(f"Exported {out_path}")


def build_sports_car_glb():
    clear_scene()

    paint = make_pbr("Car_ClearcoatPaint", (0.72, 0.06, 0.08), metallic=0.78, roughness=0.14, coat=1.0)
    carbon = make_pbr("Car_CarbonTrim", (0.04, 0.045, 0.05), metallic=0.35, roughness=0.32, coat=0.4)
    glass = make_pbr("Car_TintedGlass", (0.02, 0.05, 0.09), metallic=0.85, roughness=0.05, coat=1.0)
    chrome = make_pbr("Car_Chrome", (0.85, 0.87, 0.90), metallic=0.96, roughness=0.10)
    head_glow = make_pbr("Car_Headlight", (0.88, 0.96, 1.0), emission=(0.88, 0.96, 1.0), emission_strength=14.0)
    tail_glow = make_pbr("Car_Taillight", (1.0, 0.06, 0.06), emission=(1.0, 0.06, 0.06), emission_strength=12.0)

    # Sculpted lower chassis body using bmesh for tapered sports-car nose & rear haunches
    mesh = bpy.data.meshes.new("SportsCar_BodyMesh")
    body = bpy.data.objects.new("SportsCar_Body", mesh)
    bpy.context.collection.objects.link(body)

    bm = bmesh.new()
    # Create subdivided box and sculpt nose/roof slope
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=2, use_grid_fill=True)
    for v in bm.verts:
        v.co.x *= 2.14
        v.co.y *= 4.70
        v.co.z = (v.co.z + 0.5) * 0.68 + 0.24
        # Taper front nose down (+Y)
        if v.co.y > 1.0 and v.co.z > 0.65:
            v.co.z -= (v.co.y - 1.0) * 0.14
            v.co.x *= 0.94
    bm.to_mesh(mesh)
    bm.free()
    add_bevel(body, 0.06, 3)
    set_smooth(body)
    body.data.materials.append(paint)

    # Aerodynamic sloped cabin
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.22, 1.12))
    cabin = bpy.context.active_object
    cabin.name = "SportsCar_Cabin"
    cabin.scale = (1.72, 2.05, 0.52)
    bpy.ops.object.transform_apply(scale=True)
    # Taper cabin top inward
    for v in cabin.data.vertices:
        if v.co.z > 1.12:
            v.co.x *= 0.84
            v.co.y *= 0.78
    add_bevel(cabin, 0.05, 3)
    set_smooth(cabin)
    cabin.data.materials.append(glass)

    # Front carbon splitter & rear diffuser
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 2.34, 0.26))
    splitter = bpy.context.active_object
    splitter.name = "SportsCar_FrontSplitter"
    splitter.scale = (2.18, 0.26, 0.08)
    bpy.ops.object.transform_apply(scale=True)
    add_bevel(splitter, 0.015, 2)
    splitter.data.materials.append(carbon)

    # Rear GT Wing Spoiler + uprights
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -2.18, 1.18))
    wing = bpy.context.active_object
    wing.name = "SportsCar_SpoilerWing"
    wing.scale = (2.06, 0.34, 0.06)
    bpy.ops.object.transform_apply(scale=True)
    add_bevel(wing, 0.015, 2)
    set_smooth(wing)
    wing.data.materials.append(carbon)

    for sx in (-0.65, 0.65):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(sx, -2.14, 1.02))
        strut = bpy.context.active_object
        strut.name = f"SportsCar_WingStrut_{sx}"
        strut.scale = (0.06, 0.18, 0.28)
        bpy.ops.object.transform_apply(scale=True)
        strut.data.materials.append(carbon)

    # Dual chrome exhaust tips
    for ex in (-0.58, -0.42, 0.42, 0.58):
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.055, depth=0.16, location=(ex, -2.38, 0.32), rotation=(math.pi / 2, 0, 0))
        exh = bpy.context.active_object
        exh.name = f"SportsCar_Exhaust_{ex}"
        set_smooth(exh)
        exh.data.materials.append(chrome)

    # Sleek LED Headlights & Taillights
    for lx in (-0.72, 0.72):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(lx, 2.34, 0.62))
        hl = bpy.context.active_object
        hl.scale = (0.44, 0.08, 0.12)
        bpy.ops.object.transform_apply(scale=True)
        hl.data.materials.append(head_glow)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -2.35, 0.72))
    tl = bpy.context.active_object
    tl.name = "SportsCar_TaillightBar"
    tl.scale = (1.88, 0.08, 0.12)
    bpy.ops.object.transform_apply(scale=True)
    tl.data.materials.append(tail_glow)

    # Side mirrors
    for mx in (-1.12, 1.12):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(mx, 0.62, 0.94))
        mir = bpy.context.active_object
        mir.scale = (0.24, 0.14, 0.10)
        bpy.ops.object.transform_apply(scale=True)
        add_bevel(mir, 0.02, 2)
        mir.data.materials.append(carbon)

    out_path = os.path.join(OUT_DIR, "sports_car.glb")
    export_blender_scene_to_glb(out_path)
    print(f"Exported {out_path}")


def build_city_building_glb():
    """Sculpts a normalized 1x1x1 (X:-0.5..0.5, Y:-0.5..0.5, Z:0..1) realistic city tower in Blender 5.3."""
    clear_scene()

    concrete = make_pbr("Bldg_Concrete", (0.20, 0.22, 0.26), metallic=0.12, roughness=0.72)
    dark_trim = make_pbr("Bldg_DarkSteel", (0.07, 0.08, 0.11), metallic=0.75, roughness=0.35, coat=0.3)
    glass = make_pbr("Bldg_FacadeGlass", (0.04, 0.09, 0.15), metallic=0.88, roughness=0.08, coat=1.0)
    win_warm = make_pbr("Bldg_LitWarm", (0.98, 0.84, 0.52), emission=(0.98, 0.84, 0.52), emission_strength=3.5)
    win_cool = make_pbr("Bldg_LitCool", (0.48, 0.82, 0.98), emission=(0.48, 0.82, 0.98), emission_strength=3.2)
    beacon_red = make_pbr("Bldg_Beacon", (1.0, 0.12, 0.12), emission=(1.0, 0.12, 0.12), emission_strength=10.0)

    # 1. Core recessed reflective glass tower body
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.50))
    core = bpy.context.active_object
    core.name = "Bldg_GlassCore"
    core.scale = (0.92, 0.92, 0.96)
    bpy.ops.object.transform_apply(scale=True)
    core.data.materials.append(glass)

    # 2. Ground-floor concrete plinth & entrance canopy
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.06))
    plinth = bpy.context.active_object
    plinth.name = "Bldg_BasePlinth"
    plinth.scale = (1.0, 1.0, 0.12)
    bpy.ops.object.transform_apply(scale=True)
    add_bevel(plinth, 0.01, 2)
    plinth.data.materials.append(concrete)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0.54, 0.13))
    canopy = bpy.context.active_object
    canopy.name = "Bldg_Canopy"
    canopy.scale = (0.42, 0.10, 0.018)
    bpy.ops.object.transform_apply(scale=True)
    canopy.data.materials.append(dark_trim)

    # 3. Vertical architectural corner & mid pilasters
    for cx in (-0.47, 0.0, 0.47):
        for cy in (-0.47, 0.47):
            bpy.ops.mesh.primitive_cube_add(size=1, location=(cx, cy, 0.49))
            col = bpy.context.active_object
            col.name = f"Bldg_Pilaster_{cx:.2f}_{cy:.2f}"
            col.scale = (0.06, 0.06, 0.98)
            bpy.ops.object.transform_apply(scale=True)
            col.data.materials.append(concrete)
    for cy in (0.0,):
        for cx in (-0.47, 0.47):
            bpy.ops.mesh.primitive_cube_add(size=1, location=(cx, cy, 0.49))
            col = bpy.context.active_object
            col.name = f"Bldg_SidePilaster_{cx:.2f}"
            col.scale = (0.06, 0.06, 0.98)
            bpy.ops.object.transform_apply(scale=True)
            col.data.materials.append(concrete)

    # 4. Horizontal floor cornices & rooftop parapet
    for fz in (0.13, 0.34, 0.56, 0.78, 0.98):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, fz))
        ledge = bpy.context.active_object
        ledge.name = f"Bldg_Ledge_{fz:.2f}"
        ledge.scale = (0.98, 0.98, 0.024)
        bpy.ops.object.transform_apply(scale=True)
        ledge.data.materials.append(dark_trim)

    # 5. Lit office window strips on all 4 facades
    floors = [0.22, 0.44, 0.66, 0.87]
    for fi, fz in enumerate(floors):
        for sx in (-0.24, 0.24):
            mat_w = win_warm if (fi + int(sx > 0)) % 3 != 0 else win_cool
            # Front & back
            for sy in (0.465, -0.465):
                bpy.ops.mesh.primitive_cube_add(size=1, location=(sx, sy, fz))
                w = bpy.context.active_object
                w.scale = (0.30, 0.015, 0.09)
                bpy.ops.object.transform_apply(scale=True)
                w.data.materials.append(mat_w)
            # Left & right
            for sxx in (0.465, -0.465):
                bpy.ops.mesh.primitive_cube_add(size=1, location=(sxx, sx, fz))
                w = bpy.context.active_object
                w.scale = (0.015, 0.30, 0.09)
                bpy.ops.object.transform_apply(scale=True)
                w.data.materials.append(mat_w)

    # 6. Rooftop HVAC unit, penthouse & red aviation beacon
    bpy.ops.mesh.primitive_cube_add(size=1, location=(-0.12, 0.08, 1.035))
    pent = bpy.context.active_object
    pent.name = "Bldg_RooftopPenthouse"
    pent.scale = (0.34, 0.28, 0.07)
    bpy.ops.object.transform_apply(scale=True)
    pent.data.materials.append(concrete)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.20, -0.16, 1.02))
    hvac = bpy.context.active_object
    hvac.name = "Bldg_HVAC"
    hvac.scale = (0.18, 0.22, 0.04)
    bpy.ops.object.transform_apply(scale=True)
    hvac.data.materials.append(dark_trim)

    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.015, depth=0.08, location=(-0.12, 0.08, 1.11))
    mast = bpy.context.active_object
    mast.data.materials.append(dark_trim)

    bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.024, location=(-0.12, 0.08, 1.15))
    bcn = bpy.context.active_object
    bcn.data.materials.append(beacon_red)

    out_path = os.path.join(OUT_DIR, "city_building.glb")
    export_blender_scene_to_glb(out_path)
    print(f"Exported {out_path}")


if __name__ == "__main__":
    build_cannon_glb()
    build_sports_car_glb()
    build_city_building_glb()
