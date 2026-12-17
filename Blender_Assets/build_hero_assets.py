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


def build_palm_tree_glb():
    """Sculpts a realistic curved Los Santos palm tree with arched fronds and coconuts."""
    clear_scene()

    bark = make_pbr("Palm_Bark", (0.28, 0.19, 0.12), metallic=0.0, roughness=0.88)
    frond_mat = make_pbr("Palm_Frond", (0.09, 0.34, 0.11), metallic=0.05, roughness=0.58)
    coconut_mat = make_pbr("Palm_Coconut", (0.20, 0.12, 0.06), metallic=0.0, roughness=0.72)

    # Segmented curved trunk (10 tapered segments)
    segments = 10
    total_h = 5.4
    for i in range(segments):
        t0 = i / segments
        t1 = (i + 1) / segments
        z = (t0 + t1) * 0.5 * total_h
        x = math.sin(t0 * 1.4) * 0.35
        r_bot = 0.28 * (1 - t0 * 0.42)
        r_top = 0.28 * (1 - t1 * 0.42)
        bpy.ops.mesh.primitive_cone_add(vertices=12, radius1=r_bot, radius2=r_top, depth=total_h / segments + 0.08, location=(x, 0, z))
        seg = bpy.context.active_object
        seg.rotation_euler.y = math.cos(t0 * 1.4) * 0.08
        set_smooth(seg)
        seg.data.materials.append(bark)

    top_x = math.sin(1.4) * 0.35
    top_z = total_h

    # Coconuts cluster
    for ci in range(4):
        ang = ci * (math.pi / 2) + 0.4
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=8, radius=0.14, location=(top_x + math.cos(ang) * 0.22, math.sin(ang) * 0.22, top_z - 0.18))
        coc = bpy.context.active_object
        set_smooth(coc)
        coc.data.materials.append(coconut_mat)

    # 10 arched drooping palm fronds
    for fi in range(10):
        ang = (fi / 10) * math.pi * 2
        tilt = 0.25 if fi % 2 == 0 else 0.55
        # Inner + outer blade segments for natural arch
        for seg_idx, (dist, dz, pitch, blen, bwid) in enumerate([
            (0.95, 0.22 - tilt * 0.1, 0.22 + tilt * 0.3, 1.9, 0.48),
            (2.25, -0.18 - tilt * 0.35, 0.72 + tilt * 0.35, 1.5, 0.34)
        ]):
            fx = top_x + math.cos(ang) * dist
            fy = math.sin(ang) * dist
            fz = top_z + dz
            bpy.ops.mesh.primitive_cube_add(size=1, location=(fx, fy, fz))
            fr = bpy.context.active_object
            fr.scale = (blen, bwid, 0.03)
            bpy.ops.object.transform_apply(scale=True)
            fr.rotation_euler = (0, pitch, ang)
            add_bevel(fr, 0.01, 2)
            set_smooth(fr)
            fr.data.materials.append(frond_mat)

    out_path = os.path.join(OUT_DIR, "palm_tree.glb")
    export_blender_scene_to_glb(out_path)
    print(f"Exported {out_path}")


def build_streetlamp_glb():
    """Sculpts a realistic urban cast-iron & aluminum cobra-head streetlamp (origin at pole base, arm extends +Z in glTF)."""
    clear_scene()

    iron = make_pbr("Lamp_CastIron", (0.12, 0.14, 0.17), metallic=0.86, roughness=0.38)
    alum = make_pbr("Lamp_Aluminum", (0.36, 0.39, 0.44), metallic=0.90, roughness=0.28)
    lens = make_pbr("Lamp_SodiumLens", (1.0, 0.74, 0.38), emission=(1.0, 0.74, 0.38), emission_strength=14.0)

    # Flanged octagonal base pedestal
    bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.28, depth=0.45, location=(0, 0, 0.225))
    base = bpy.context.active_object
    add_bevel(base, 0.02, 2)
    set_smooth(base)
    base.data.materials.append(iron)

    # Tapered pole shaft (height 6.2m)
    bpy.ops.mesh.primitive_cone_add(vertices=16, radius1=0.14, radius2=0.08, depth=5.8, location=(0, 0, 3.35))
    pole = bpy.context.active_object
    set_smooth(pole)
    pole.data.materials.append(iron)

    # Curved gooseneck arm extending along -Y (becomes +Z in glTF)
    for si, (ay, az, pitch) in enumerate([(-0.45, 6.28, -0.25), (-1.25, 6.42, -0.05)]):
        bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.055, depth=0.95, location=(0, ay, az), rotation=(math.pi / 2 + pitch, 0, 0))
        arm = bpy.context.active_object
        set_smooth(arm)
        arm.data.materials.append(iron)

    # Cobra-head luminaire housing
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -1.78, 6.42))
    head = bpy.context.active_object
    head.scale = (0.38, 0.72, 0.16)
    bpy.ops.object.transform_apply(scale=True)
    add_bevel(head, 0.03, 3)
    set_smooth(head)
    head.data.materials.append(alum)

    # Glowing sodium lens underneath
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -1.80, 6.33))
    lns = bpy.context.active_object
    lns.scale = (0.28, 0.52, 0.04)
    bpy.ops.object.transform_apply(scale=True)
    lns.data.materials.append(lens)

    out_path = os.path.join(OUT_DIR, "streetlamp.glb")
    export_blender_scene_to_glb(out_path)
    print(f"Exported {out_path}")


def build_oil_barrel_glb():
    """Sculpts a realistic ribbed steel oil drum with rolled rims and glowing embers."""
    clear_scene()

    rust_steel = make_pbr("Barrel_RustedSteel", (0.22, 0.15, 0.13), metallic=0.72, roughness=0.62)
    rim_steel = make_pbr("Barrel_Rim", (0.14, 0.13, 0.14), metallic=0.82, roughness=0.45)
    embers = make_pbr("Barrel_Embers", (1.0, 0.32, 0.04), emission=(1.0, 0.32, 0.04), emission_strength=10.0)

    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.44, depth=1.14, location=(0, 0, 0.57))
    drum = bpy.context.active_object
    set_smooth(drum)
    drum.data.materials.append(rust_steel)

    # Rolled top, bottom & mid reinforcing ribs
    for rz in (0.04, 0.38, 0.76, 1.11):
        bpy.ops.mesh.primitive_torus_add(major_segments=24, minor_segments=8, major_radius=0.44, minor_radius=0.025, location=(0, 0, rz))
        rib = bpy.context.active_object
        set_smooth(rib)
        rib.data.materials.append(rim_steel)

    # Glowing charcoal/ember bed near top opening
    bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.38, depth=0.06, location=(0, 0, 1.08))
    emb = bpy.context.active_object
    emb.data.materials.append(embers)

    out_path = os.path.join(OUT_DIR, "oil_barrel.glb")
    export_blender_scene_to_glb(out_path)
    print(f"Exported {out_path}")


def build_police_car_glb():
    """Sculpts a realistic LSPD Police Interceptor with black/white livery, push-bar, and lightbar."""
    clear_scene()

    black_paint = make_pbr("Police_Black", (0.04, 0.05, 0.07), metallic=0.72, roughness=0.16, coat=1.0)
    white_paint = make_pbr("Police_White", (0.90, 0.92, 0.95), metallic=0.35, roughness=0.18, coat=1.0)
    glass = make_pbr("Police_Glass", (0.02, 0.05, 0.09), metallic=0.85, roughness=0.05, coat=1.0)
    steel = make_pbr("Police_Steel", (0.15, 0.17, 0.20), metallic=0.88, roughness=0.28)
    head_glow = make_pbr("Police_Headlight", (0.88, 0.96, 1.0), emission=(0.88, 0.96, 1.0), emission_strength=14.0)
    tail_glow = make_pbr("Police_Taillight", (1.0, 0.06, 0.06), emission=(1.0, 0.06, 0.06), emission_strength=12.0)

    # Sculpted interceptor lower chassis (black front/rear)
    mesh = bpy.data.meshes.new("Police_BodyMesh")
    body = bpy.data.objects.new("Police_Body", mesh)
    bpy.context.collection.objects.link(body)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=2, use_grid_fill=True)
    for v in bm.verts:
        v.co.x *= 2.16
        v.co.y *= 4.76
        v.co.z = (v.co.z + 0.5) * 0.68 + 0.24
        if v.co.y > 1.0 and v.co.z > 0.68:
            v.co.z -= (v.co.y - 1.0) * 0.11
    bm.to_mesh(mesh)
    bm.free()
    add_bevel(body, 0.05, 3)
    set_smooth(body)
    body.data.materials.append(black_paint)

    # Classic LSPD White Doors & Roof Panel
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.15, 0.60))
    doors = bpy.context.active_object
    doors.scale = (2.19, 1.85, 0.58)
    bpy.ops.object.transform_apply(scale=True)
    add_bevel(doors, 0.02, 2)
    doors.data.materials.append(white_paint)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.20, 1.15))
    cabin = bpy.context.active_object
    cabin.scale = (1.76, 2.08, 0.54)
    bpy.ops.object.transform_apply(scale=True)
    for v in cabin.data.vertices:
        if v.co.z > 1.15:
            v.co.x *= 0.86
            v.co.y *= 0.82
    add_bevel(cabin, 0.04, 3)
    set_smooth(cabin)
    cabin.data.materials.append(glass)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.20, 1.43))
    roof = bpy.context.active_object
    roof.scale = (1.50, 1.66, 0.06)
    bpy.ops.object.transform_apply(scale=True)
    add_bevel(roof, 0.02, 2)
    roof.data.materials.append(white_paint)

    # Heavy Police Push-Bar Bullbar on front (+Y)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 2.46, 0.50))
    bar = bpy.context.active_object
    bar.scale = (1.28, 0.14, 0.36)
    bpy.ops.object.transform_apply(scale=True)
    add_bevel(bar, 0.02, 2)
    bar.data.materials.append(steel)

    # LED Headlights & Taillights
    for lx in (-0.72, 0.72):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(lx, 2.38, 0.62))
        hl = bpy.context.active_object
        hl.scale = (0.42, 0.08, 0.12)
        bpy.ops.object.transform_apply(scale=True)
        hl.data.materials.append(head_glow)

        bpy.ops.mesh.primitive_cube_add(size=1, location=(lx, -2.38, 0.72))
        tl = bpy.context.active_object
        tl.scale = (0.46, 0.08, 0.14)
        bpy.ops.object.transform_apply(scale=True)
        tl.data.materials.append(tail_glow)

    out_path = os.path.join(OUT_DIR, "police_car.glb")
    export_blender_scene_to_glb(out_path)
    print(f"Exported {out_path}")


if __name__ == "__main__":
    build_cannon_glb()
    build_sports_car_glb()
    build_city_building_glb()
    build_palm_tree_glb()
    build_streetlamp_glb()
    build_oil_barrel_glb()
    build_police_car_glb()
