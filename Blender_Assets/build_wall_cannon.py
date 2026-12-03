"""
Blender 4.x Python (bpy) Script: Automated Defense Wall Cannon Turret
Generates a PBR-textured automated sniper cannon mounted on the defense wall
with procedural gunmetal roughness/bump nodes, brass recoil rings, brushed steel
tripod base, and red laser targeting optic, then exports GLB.
Run in Blender: blender --background --python build_wall_cannon.py
"""
import bpy
import math


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def create_gunmetal_pbr(name, base_color=(0.14, 0.16, 0.19), metallic=0.92, roughness=0.28):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links

    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness

    # Procedural brushed steel noise texture for roughness & micro-bump
    tex_coord = nodes.new("ShaderNodeTexCoord")
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 42.0
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.65

    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.25
    ramp.color_ramp.elements[0].color = (roughness * 0.7, roughness * 0.7, roughness * 0.7, 1.0)
    ramp.color_ramp.elements[1].position = 0.8
    ramp.color_ramp.elements[1].color = (min(1.0, roughness * 1.4), min(1.0, roughness * 1.4), min(1.0, roughness * 1.4), 1.0)

    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.08

    links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])
    links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    links.new(ramp.outputs["Color"], bsdf.inputs["Roughness"])
    links.new(noise.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def create_emissive_mat(name, color, strength=8.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (*color, 1.0)
        bsdf.inputs["Emission Strength"].default_value = strength
    return mat


def build_wall_cannon():
    clear_scene()

    gunmetal = create_gunmetal_pbr("Cannon_Gunmetal_PBR", (0.12, 0.14, 0.17), metallic=0.92, roughness=0.26)
    steel_base = create_gunmetal_pbr("Cannon_BrushedSteel_PBR", (0.28, 0.31, 0.36), metallic=0.88, roughness=0.34)
    brass = create_gunmetal_pbr("Cannon_BrassRings_PBR", (0.76, 0.56, 0.20), metallic=0.95, roughness=0.22)
    laser_mat = create_emissive_mat("Cannon_TargetingLaser", (1.0, 0.22, 0.08), strength=10.0)

    # Heavy octagonal turret base on the defense wall
    bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.42, depth=0.18, location=(0, 0, 0.09))
    base = bpy.context.active_object
    base.name = "Cannon_WallBase"
    base.data.materials.append(steel_base)

    # Rotating turret yoke
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.38))
    yoke = bpy.context.active_object
    yoke.name = "Cannon_TurretYoke"
    yoke.scale = (0.38, 0.44, 0.42)
    yoke.data.materials.append(gunmetal)

    # Main cannon receiver
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -0.10, 0.58))
    receiver = bpy.context.active_object
    receiver.name = "Cannon_Receiver"
    receiver.scale = (0.28, 0.62, 0.24)
    receiver.data.materials.append(gunmetal)

    # Long sniper cannon barrel
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.065, depth=1.25, location=(0, -0.82, 0.58), rotation=(math.pi / 2, 0, 0))
    barrel = bpy.context.active_object
    barrel.name = "Cannon_Barrel"
    barrel.data.materials.append(gunmetal)

    # Brass recoil bands
    for by in (-0.42, -0.78, -1.18):
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=0.082, depth=0.06, location=(0, by, 0.58), rotation=(math.pi / 2, 0, 0))
        ring = bpy.context.active_object
        ring.name = f"Cannon_BrassRing_{abs(by):.2f}"
        ring.data.materials.append(brass)

    # Red laser targeting optic
    bpy.ops.mesh.primitive_cylinder_add(vertices=12, radius=0.045, depth=0.18, location=(0.17, -0.35, 0.68), rotation=(math.pi / 2, 0, 0))
    optic = bpy.context.active_object
    optic.name = "Cannon_LaserOptic"
    optic.data.materials.append(laser_mat)

    bpy.ops.export_scene.gltf(filepath="wall_cannon.glb", export_format="GLB")
    print("Blender PBR Wall Cannon exported to wall_cannon.glb")


if __name__ == "__main__":
    build_wall_cannon()
