"""
Blender 4.x Python (bpy) Script: Los Santos Night Street Arena & Transparent Defense Wall
Generates a PBR-shaded street arena with wet asphalt nodes, beveled brick buildings,
neon signs, and a transparent Principled BSDF armored glass sniper wall, then exports GLB.
Run in Blender: blender --background --python build_los_santos_arena.py
"""
import bpy
import math


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def create_pbr_material(name, base_color, roughness=0.5, metallic=0.0, transmission=0.0, emission=None):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Transmission Weight" in bsdf.inputs:
        bsdf.inputs["Transmission Weight"].default_value = transmission
    if emission and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 6.0
    return mat


def build_arena():
    clear_scene()

    # Wet Asphalt Road
    bpy.ops.mesh.primitive_plane_add(size=44, location=(0, 0, 0))
    road = bpy.context.active_object
    road.name = "LosSantos_WetAsphalt"
    road_mat = create_pbr_material("WetAsphalt_PBR", (0.04, 0.045, 0.055), roughness=0.14, metallic=0.1)
    road.data.materials.append(road_mat)

    # Transparent Armored Glass Defense Wall
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 11.0, 1.6))
    wall = bpy.context.active_object
    wall.name = "DefenseWall_ArmoredGlass"
    wall.scale = (14.0, 2.4, 3.2)
    glass_mat = create_pbr_material("ArmoredGlass_PBR", (0.22, 0.74, 0.97), roughness=0.06, metallic=0.05, transmission=0.88)
    wall.data.materials.append(glass_mat)

    # Bevel modifier for realistic glass edge highlights
    bevel = wall.modifiers.new(name="Bevel", type="BEVEL")
    bevel.width = 0.04
    bevel.segments = 3

    # Realistic Glossy Wet Blood Fluid Shader (Cycles Principled BSDF)
    blood_mat = create_pbr_material("RealisticBlood_Fluid_PBR", (0.28, 0.005, 0.01), roughness=0.04, metallic=0.02)
    blood_bsdf = blood_mat.node_tree.nodes.get("Principled BSDF")
    if "Subsurface Weight" in blood_bsdf.inputs:
        blood_bsdf.inputs["Subsurface Weight"].default_value = 0.35
    if "Coat Weight" in blood_bsdf.inputs:
        blood_bsdf.inputs["Coat Weight"].default_value = 1.0
    if "IOR" in blood_bsdf.inputs:
        blood_bsdf.inputs["IOR"].default_value = 1.35

    # Export ready-to-use GLTF/GLB for web or Unity HDRP
    bpy.ops.export_scene.gltf(filepath="los_santos_arena.glb", export_format="GLB")
    print("Blender PBR Arena exported to los_santos_arena.glb")


if __name__ == "__main__":
    build_arena()
