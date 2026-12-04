import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

/**
 * High-Realism Skeletal GLTF Human Loader + Procedural Bone Combat Driven Rig
 * Loads a real scanned 3D human skeletal mesh (Mixamo/Three.js Soldier GLB) and
 * drives both its skeletal animations (Idle, Run) and real-time bone overrides
 * (mixamorigRightArm, mixamorigLeftArm, mixamorigRightUpLeg, mixamorigSpine)
 * for bone-crunching GTA/UE5 melee combat and Chaos Physical Ragdoll.
 */
let cachedHumanGLTF = null;
let loadingPromise = null;

export function preloadRealisticHumanGLTF() {
    if (cachedHumanGLTF) return Promise.resolve(cachedHumanGLTF);
    if (loadingPromise) return loadingPromise;

    const loader = new GLTFLoader();
    const url = 'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r160/examples/models/gltf/Soldier.glb';

    loadingPromise = new Promise((resolve) => {
        loader.load(
            url,
            (gltf) => {
                cachedHumanGLTF = gltf;
                resolve(gltf);
            },
            undefined,
            () => {
                resolve(null);
            }
        );
    });
    return loadingPromise;
}

export class Fighter {
    constructor(scene, config, clothNormalMap) {
        this.scene = scene;
        this.isPlayer = !!config.isPlayer;
        this.name = config.name || 'STREET THUG';
        this.archetype = config.archetype || 'brawler';
        this.scale = config.scale || 1.0;

        this.maxHp = config.maxHp || 100;
        this.hp = this.maxHp;
        this.maxStamina = config.maxStamina || 100;
        this.stamina = this.maxStamina;
        this.speed = config.speed || 5.4;
        this.damageMult = config.damageMult || 1.0;
        this.config = config;

        this.position = new THREE.Vector3(config.x || 0, config.y || 0, config.z || 0);
        this.velocity = new THREE.Vector3();
        this.rotationY = config.rotY || 0;
        this.targetRotationY = this.rotationY;

        this.state = 'idle';
        this.stateTimer = 0;
        this.animTime = Math.random() * 10;

        this.currentAttack = null;
        this.attackHitTriggered = false;
        this.comboStep = 0;
        this.comboResetTimer = 0;
        this.dodgeDir = new THREE.Vector3();

        this.weapon = null;

        this.aiDecisionTimer = 0;
        this.strafeSign = Math.random() < 0.5 ? 1 : -1;
        this.stunTimer = 0;
        this.blockTimer = 0;
        this.blockCooldown = 0;

        this.ragdollVel = new THREE.Vector3();
        this.ragdollAngular = new THREE.Vector3();
        this.ragdollSettled = false;

        this.clothNormalMap = clothNormalMap;
        this.joints = {};
        this.materials = {};

        // Skeletal GLTF animation mixer & bone map
        this.useSkeletalGLTF = false;
        this.mixer = null;
        this.actions = {};
        this.activeActionName = '';
        this.bones = {};
        this.gltfContainer = null;

        this.root = new THREE.Group();
        this.root.position.copy(this.position);
        this.root.scale.setScalar(this.scale);

        // Build immediate fallback rig and automatically swap/augment with real scanned GLTF human
        this.fallbackGroup = new THREE.Group();
        this.root.add(this.fallbackGroup);
        this.buildHumanMesh(config);
        this.scene.add(this.root);

        preloadRealisticHumanGLTF().then((gltf) => {
            if (gltf && this.root.parent) {
                this.attachSkeletalGLTF(gltf, config);
            }
        });

        if (config.initialWeapon) {
            this.equipWeapon(config.initialWeapon, 14);
        }
    }

    attachSkeletalGLTF(gltf, config) {
        const clonedScene = SkeletonUtils.clone(gltf.scene);
        this.gltfContainer = new THREE.Group();
        // Soldier.glb faces -Z by default; rotate Math.PI so it faces +Z like our combat controller
        clonedScene.rotation.y = Math.PI;
        clonedScene.scale.setScalar(1.04);
        this.gltfContainer.add(clonedScene);

        const tintColor = new THREE.Color(config.topColor || (this.isPlayer ? 0x1e293b : 0x7f1d1d));

        clonedScene.traverse((child) => {
            if (child.isBone) {
                this.bones[child.name] = child;
            }
            if (child.isMesh) {
                child.castShadow = true;
                child.receiveShadow = true;
                if (child.material) {
                    child.material = child.material.clone();
                    child.material.roughness = 0.42;
                    child.material.metalness = 0.18;
                    child.material.envMapIntensity = 1.6;
                    // Differentiate player & gang archetypes with PBR clothing tint
                    if (!this.isPlayer) {
                        child.material.color.lerp(tintColor, 0.55);
                    } else {
                        child.material.color.lerp(new THREE.Color(0xd97706), 0.15);
                    }
                    this.materials.topMat = child.material;
                }
            }
        });

        // Set up AnimationMixer with real motion-captured animations (Idle, Walk, Run)
        this.mixer = new THREE.AnimationMixer(clonedScene);
        for (const clip of gltf.animations) {
            const action = this.mixer.clipAction(clip);
            this.actions[clip.name] = action;
        }

        if (this.actions['Idle']) {
            this.actions['Idle'].play();
            this.activeActionName = 'Idle';
        }

        // Hide procedural fallback and activate real skeletal mesh
        this.fallbackGroup.visible = false;
        this.root.add(this.gltfContainer);
        this.useSkeletalGLTF = true;

        // Re-attach weapon to real skeletal right hand bone if equipped
        if (this.weapon && this.weapon.mesh && this.bones['mixamorigRightHand']) {
            this.bones['mixamorigRightHand'].add(this.weapon.mesh);
            this.weapon.mesh.scale.setScalar(100); // Soldier rig bones are in cm scale
        }
    }

    fadeToAction(name, duration = 0.14) {
        if (!this.mixer || !this.actions[name] || this.activeActionName === name) return;
        const prev = this.actions[this.activeActionName];
        const next = this.actions[name];
        if (prev) prev.fadeOut(duration);
        next.reset().fadeIn(duration).play();
        this.activeActionName = name;
    }

    buildHumanMesh(config) {
        const skinColor = config.skinColor || 0xc68b65;
        const topColor = config.topColor || (this.isPlayer ? 0x161920 : 0x6b1d1d);
        const pantsColor = config.pantsColor || (this.isPlayer ? 0x1e293b : 0x22252a);
        const accentColor = config.accentColor || 0xd97706;

        const skinMat = new THREE.MeshPhysicalMaterial({
            color: skinColor,
            roughness: 0.42,
            metalness: 0.02,
            clearcoat: 0.22,
            clearcoatRoughness: 0.32
        });

        const topMat = new THREE.MeshStandardMaterial({
            color: topColor,
            roughness: 0.45,
            metalness: 0.15,
            normalMap: this.clothNormalMap,
            normalScale: new THREE.Vector2(0.35, 0.35)
        });

        const pantsMat = new THREE.MeshStandardMaterial({
            color: pantsColor,
            roughness: 0.78,
            metalness: 0.05,
            normalMap: this.clothNormalMap
        });

        const bootMat = new THREE.MeshStandardMaterial({ color: 0x111317, roughness: 0.35, metalness: 0.2 });
        const gloveMat = new THREE.MeshStandardMaterial({ color: this.isPlayer ? 0x18181b : skinColor, roughness: 0.45 });

        this.materials = { skinMat, topMat, pantsMat, bootMat };

        const pelvis = new THREE.Group();
        pelvis.position.y = 0.96;
        this.fallbackGroup.add(pelvis);
        this.joints.pelvis = pelvis;

        const hipMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.155, 0.12, 8, 14), pantsMat);
        hipMesh.rotation.z = Math.PI / 2;
        hipMesh.castShadow = true;
        pelvis.add(hipMesh);

        const spine = new THREE.Group();
        spine.position.y = 0.1;
        pelvis.add(spine);
        this.joints.spine = spine;

        const abdomen = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.155, 0.26, 14), topMat);
        abdomen.position.y = 0.13;
        abdomen.castShadow = true;
        spine.add(abdomen);

        const chest = new THREE.Group();
        chest.position.y = 0.25;
        spine.add(chest);
        this.joints.chest = chest;

        const chestMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.175, 0.34, 16), topMat);
        chestMesh.position.y = 0.16;
        chestMesh.scale.set(1.18, 1.0, 0.86);
        chestMesh.castShadow = true;
        chest.add(chestMesh);

        const neck = new THREE.Group();
        neck.position.set(0, 0.35, 0);
        chest.add(neck);
        this.joints.neck = neck;

        const headGroup = new THREE.Group();
        headGroup.position.y = 0.15;
        neck.add(headGroup);
        this.joints.head = headGroup;

        const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.125, 18, 16), skinMat);
        cranium.scale.set(0.92, 1.12, 1.02);
        cranium.castShadow = true;
        headGroup.add(cranium);

        const buildArm = (side) => {
            const s = side === 'L' ? 1 : -1;
            const shoulder = new THREE.Group();
            shoulder.position.set(s * 0.255, 0.28, 0);
            chest.add(shoulder);

            const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.064, 0.22, 8, 12), topMat);
            upperArm.position.y = -0.13;
            upperArm.castShadow = true;
            shoulder.add(upperArm);

            const elbow = new THREE.Group();
            elbow.position.y = -0.26;
            shoulder.add(elbow);

            const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.054, 0.21, 8, 12), skinMat);
            forearm.position.y = -0.12;
            forearm.castShadow = true;
            elbow.add(forearm);

            const fist = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.095, 0.095), gloveMat);
            fist.position.y = -0.25;
            fist.castShadow = true;
            elbow.add(fist);

            this.joints[`shoulder${side}`] = shoulder;
            this.joints[`elbow${side}`] = elbow;
            this.joints[`fist${side}`] = fist;
        };

        buildArm('L');
        buildArm('R');

        const buildLeg = (side) => {
            const s = side === 'L' ? 1 : -1;
            const hip = new THREE.Group();
            hip.position.set(s * 0.115, -0.04, 0);
            pelvis.add(hip);

            const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.084, 0.34, 8, 12), pantsMat);
            thigh.position.y = -0.21;
            thigh.castShadow = true;
            hip.add(thigh);

            const knee = new THREE.Group();
            knee.position.y = -0.42;
            hip.add(knee);

            const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.066, 0.34, 8, 12), pantsMat);
            shin.position.y = -0.20;
            shin.castShadow = true;
            knee.add(shin);

            const boot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.10, 0.24), bootMat);
            boot.position.set(0, -0.43, 0.05);
            boot.castShadow = true;
            knee.add(boot);

            this.joints[`hip${side}`] = hip;
            this.joints[`knee${side}`] = knee;
            this.joints[`boot${side}`] = boot;
        };

        buildLeg('L');
        buildLeg('R');
    }

    equipWeapon(type, durability = 12) {
        if (this.weapon && this.weapon.mesh && this.weapon.mesh.parent) {
            this.weapon.mesh.parent.remove(this.weapon.mesh);
        }

        const group = new THREE.Group();
        if (type === 'bat') {
            const woodMat = new THREE.MeshStandardMaterial({ color: 0x854d0e, roughness: 0.42, metalness: 0.05 });
            const gripMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.8 });
            const bat = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.018, 0.82, 12), woodMat);
            bat.position.set(0, -0.05, 0.34);
            bat.rotation.x = Math.PI / 2;
            bat.castShadow = true;

            const tape = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.02, 0.22, 12), gripMat);
            tape.position.set(0, -0.05, 0.05);
            tape.rotation.x = Math.PI / 2;
            group.add(bat, tape);
        } else if (type === 'pipe') {
            const metalMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.22, metalness: 0.92 });
            const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.76, 12), metalMat);
            pipe.position.set(0, -0.05, 0.30);
            pipe.rotation.x = Math.PI / 2;
            pipe.castShadow = true;

            const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.07, 12), metalMat);
            valve.position.set(0, -0.05, 0.64);
            valve.rotation.x = Math.PI / 2;
            group.add(pipe, valve);
        } else if (type === 'rifle') {
            const metalMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.3, metalness: 0.85 });
            const darkMat = new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.6 });

            // Rifle receiver & barrel
            const body = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.55), metalMat);
            body.position.set(0, -0.02, 0.25);
            body.castShadow = true;

            const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.38, 8), metalMat);
            barrel.rotation.x = Math.PI / 2;
            barrel.position.set(0, 0.01, 0.65);
            barrel.castShadow = true;

            // Magazine & grip
            const mag = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.08), darkMat);
            mag.rotation.x = -0.25;
            mag.position.set(0, -0.12, 0.28);

            const stock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.22), darkMat);
            stock.position.set(0, -0.01, -0.08);

            group.add(body, barrel, mag, stock);
        } else if (type === 'knife') {
            const bladeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.12, metalness: 0.96 });
            const handleMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.6 });
            const handle = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.035, 0.14), handleMat);
            handle.position.set(0, -0.03, 0.02);
            const blade = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.24, 4), bladeMat);
            blade.rotation.x = Math.PI / 2;
            blade.scale.set(0.35, 1, 1);
            blade.position.set(0, -0.03, 0.20);
            blade.castShadow = true;
            group.add(handle, blade);
        }

        if (this.useSkeletalGLTF && this.bones['mixamorigRightHand']) {
            group.scale.setScalar(100);
            this.bones['mixamorigRightHand'].add(group);
        } else {
            this.joints.fistR.add(group);
        }

        this.weapon = {
            type,
            durability,
            maxDurability: durability,
            mesh: group
        };
    }

    dropWeapon() {
        if (!this.weapon) return null;
        const droppedType = this.weapon.type;
        const droppedDurability = this.weapon.durability;
        if (this.weapon.mesh && this.weapon.mesh.parent) {
            this.weapon.mesh.parent.remove(this.weapon.mesh);
        }
        this.weapon = null;
        return {
            type: droppedType,
            durability: droppedDurability,
            position: this.position.clone()
        };
    }

    getAttackWorldOrigin() {
        const origin = new THREE.Vector3();
        if (this.useSkeletalGLTF) {
            const boneName = this.currentAttack?.limb === 'bootR'
                ? 'mixamorigRightFoot'
                : (this.currentAttack?.limb === 'fistL' ? 'mixamorigLeftHand' : 'mixamorigRightHand');
            if (this.bones[boneName]) {
                this.bones[boneName].getWorldPosition(origin);
                return origin;
            }
        }
        if (this.currentAttack && this.currentAttack.limb && this.joints[this.currentAttack.limb]) {
            this.joints[this.currentAttack.limb].getWorldPosition(origin);
        } else {
            origin.copy(this.position).add(new THREE.Vector3(0, 1.35, 0));
        }
        return origin;
    }

    startAttack(type) {
        if (this.state === 'dead' || this.state === 'knockdown' || this.state === 'getup' || this.state === 'hitstun') {
            return false;
        }

        const attacks = {
            shoot: {
                name: 'RIFLE SHOT',
                duration: 0.22,
                hitTime: 0.04,
                damage: 48,
                range: 35.0, // Long-range firearm
                knockback: 6.2,
                knockdown: true,
                guardBreak: true,
                limb: 'fistR',
                staminaCost: 0,
                lunge: 0.0,
                isGun: true
            },
            jab: {
                name: 'JAB',
                duration: 0.29,
                hitTime: 0.12,
                damage: 13,
                range: 1.75,
                knockback: 2.2,
                limb: 'fistL',
                staminaCost: 7,
                lunge: 3.6
            },
            cross: {
                name: 'RIGHT CROSS',
                duration: 0.34,
                hitTime: 0.15,
                damage: 18,
                range: 1.85,
                knockback: 3.4,
                limb: 'fistR',
                staminaCost: 10,
                lunge: 4.4
            },
            uppercut: {
                name: 'BRUTAL UPPERCUT',
                duration: 0.44,
                hitTime: 0.19,
                damage: 27,
                range: 1.8,
                knockback: 5.5,
                knockdown: true,
                limb: 'fistR',
                staminaCost: 15,
                lunge: 4.8,
                isHeavy: true
            },
            kick: {
                name: 'HEAVY ROUNDHOUSE KICK',
                duration: 0.48,
                hitTime: 0.21,
                damage: 30,
                range: 2.15,
                knockback: 7.2,
                knockdown: true,
                guardBreak: true,
                limb: 'bootR',
                staminaCost: 18,
                lunge: 5.2,
                isHeavy: true
            },
            weapon_swing: {
                name: this.weapon?.type === 'knife' ? 'LETHAL SLASH' : 'HEAVY WEAPON SMASH',
                duration: this.weapon?.type === 'knife' ? 0.30 : 0.42,
                hitTime: this.weapon?.type === 'knife' ? 0.13 : 0.19,
                damage: this.weapon?.type === 'knife' ? 34 : 38,
                range: this.weapon?.type === 'knife' ? 1.85 : 2.35,
                knockback: this.weapon?.type === 'knife' ? 3.0 : 7.5,
                knockdown: this.weapon?.type !== 'knife',
                guardBreak: true,
                limb: 'fistR',
                staminaCost: 12,
                lunge: 5.0,
                isWeapon: true,
                isHeavy: this.weapon?.type !== 'knife'
            },
            grapple_throw: {
                name: 'STREET TAKEDOWN SLAM',
                duration: 0.56,
                hitTime: 0.24,
                damage: 42,
                range: 1.9,
                knockback: 8.5,
                knockdown: true,
                guardBreak: true,
                limb: 'fistR',
                staminaCost: 22,
                lunge: 4.2,
                isHeavy: true
            }
        };

        const atk = attacks[type] || attacks.jab;
        if (this.stamina < atk.staminaCost * 0.5) return false;

        this.stamina = Math.max(0, this.stamina - atk.staminaCost);
        this.state = 'attack';
        this.stateTimer = 0;
        this.currentAttack = { ...atk, type };
        this.attackHitTriggered = false;

        const fwd = new THREE.Vector3(Math.sin(this.rotationY), 0, Math.cos(this.rotationY));
        this.velocity.addScaledVector(fwd, atk.lunge);
        return true;
    }

    startDodge(moveVec) {
        if (this.state === 'dead' || this.state === 'knockdown' || this.stamina < 12) return false;
        this.stamina -= 12;
        this.state = 'dodge';
        this.stateTimer = 0;
        if (moveVec && moveVec.lengthSq() > 0.01) {
            this.dodgeDir.copy(moveVec).normalize();
        } else {
            this.dodgeDir.set(-Math.sin(this.rotationY), 0, -Math.cos(this.rotationY));
        }
        this.velocity.copy(this.dodgeDir).multiplyScalar(10.5);
        return true;
    }

    startBlock() {
        if (this.blockCooldown > 0) return false;
        if (this.state === 'idle' || this.state === 'move' || this.state === 'attack') {
            this.state = 'block';
            this.stateTimer = 0;
            this.currentAttack = null;
            return true;
        }
        return false;
    }

    applyDamage(amount, knockbackVec, options = {}) {
        if (this.state === 'dead') return { hit: false };

        if (this.state === 'dodge' && this.stateTimer < 0.24) {
            return { hit: false, dodged: true };
        }

        if (this.state === 'block' && (this.isPlayer || !options.guardBreak)) {
            const isPerfectParry = this.stateTimer < 0.22;
            const reduced = this.isPlayer ? 0 : amount * (isPerfectParry ? 0.0 : 0.22);
            this.hp = Math.max(1, this.hp - reduced);
            this.velocity.addScaledVector(knockbackVec, 0.25);
            return {
                hit: true,
                blocked: true,
                parried: isPerfectParry,
                damageDealt: Math.round(reduced)
            };
        }

        this.hp = Math.max(0, this.hp - amount);
        this.velocity.add(knockbackVec);

        if (this.materials.topMat && this.materials.topMat.emissive) {
            this.materials.topMat.emissive.setHex(0x450505);
            setTimeout(() => {
                if (this.materials.topMat && this.materials.topMat.emissive && this.stunTimer <= 0) {
                    this.materials.topMat.emissive.setHex(0x000000);
                }
            }, 110);
        }

        if (this.hp <= 0) {
            this.enterRagdollDeath(knockbackVec);
            return { hit: true, killed: true, damageDealt: Math.round(amount) };
        }

        // Enemies stay on their feet (hitstun) unless they are killed
        if (options.knockdown && this.isPlayer) {
            this.state = 'knockdown';
            this.stateTimer = 0;
        } else {
            this.state = 'hitstun';
            this.stateTimer = 0;
        }

        return { hit: true, killed: false, damageDealt: Math.round(amount) };
    }

    setStunGray(enabled) {
        if (!this.root) return;
        this.root.traverse((obj) => {
            if (!obj.isMesh || !obj.material) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
                if (!mat) continue;
                if (enabled) {
                    if (!mat.userData._preStun) {
                        mat.userData._preStun = {
                            color: mat.color ? mat.color.getHex() : null,
                            emissive: mat.emissive ? mat.emissive.getHex() : null
                        };
                    }
                    if (mat.color) mat.color.setHex(0x888888);
                    if (mat.emissive) mat.emissive.setHex(0x222222);
                } else if (mat.userData._preStun) {
                    if (mat.color && mat.userData._preStun.color !== null) {
                        mat.color.setHex(mat.userData._preStun.color);
                    }
                    if (mat.emissive && mat.userData._preStun.emissive !== null) {
                        mat.emissive.setHex(mat.userData._preStun.emissive);
                    }
                    delete mat.userData._preStun;
                }
            }
        });
    }

    setBlockGlow(enabled) {
        this._isBlockGlowing = !!enabled;
        if (!this.root) return;
        this.root.traverse((obj) => {
            if (!obj.isMesh || !obj.material) return;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
                if (!mat || !mat.emissive) continue;
                if (enabled) {
                    if (mat.userData._preBlockEmissive === undefined) {
                        mat.userData._preBlockEmissive = mat.emissive.getHex();
                    }
                    mat.emissive.setHex(0x0ea5e9);
                } else if (mat.userData._preBlockEmissive !== undefined) {
                    mat.emissive.setHex(mat.userData._preBlockEmissive);
                    delete mat.userData._preBlockEmissive;
                }
            }
        });
    }

    applyStun(duration = 1.6) {
        this.stunTimer = Math.max(this.stunTimer, duration);
        if (this.state !== 'dead') {
            this.state = 'hitstun';
            this.stateTimer = 0;
            this.currentAttack = null;
        }
        this.setStunGray(true);
    }

    enterRagdollDeath(impulse) {
        this.state = 'dead';
        this.stateTimer = 0;
        this.ragdollVel.copy(impulse).multiplyScalar(1.25);
        this.ragdollVel.y = 3.2 + Math.random() * 1.5;
        this.ragdollAngular.set(
            (Math.random() - 0.5) * 9,
            (Math.random() - 0.5) * 7,
            (Math.random() - 0.5) * 9
        );
        this.ragdollSettled = false;
    }

    update(dt, arenaBounds, rawDt = dt) {
        if (this.stunTimer > 0) {
            this.stunTimer -= rawDt;
            if (this.stunTimer <= 0) {
                this.stunTimer = 0;
                this.setStunGray(false);
            }
        } else {
            this.animTime += dt;
        }

        if (this.state !== 'dead' && this.state !== 'knockdown' && this.stunTimer <= 0) {
            let diff = this.targetRotationY - this.rotationY;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            this.rotationY += diff * Math.min(1, dt * 14);
            this.root.rotation.y = this.rotationY;
        }

        if (this.state === 'idle' || this.state === 'move') {
            this.stamina = Math.min(this.maxStamina, this.stamina + dt * 22);
        }

        if (this.comboResetTimer > 0) {
            this.comboResetTimer -= dt;
            if (this.comboResetTimer <= 0) this.comboStep = 0;
        }

        this.stateTimer += dt;

        if (this.state === 'block') {
            if (!this._isBlockGlowing) this.setBlockGlow(true);
            this.blockTimer += rawDt;
            if (this.blockTimer >= 6.0) {
                this.state = 'idle';
                this.stateTimer = 0;
                this.blockTimer = 0;
                this.blockCooldown = 1.5;
                this.setBlockGlow(false);
            }
        } else {
            if (this._isBlockGlowing) this.setBlockGlow(false);
            this.blockTimer = 0;
            if (this.blockCooldown > 0) {
                this.blockCooldown = Math.max(0, this.blockCooldown - rawDt);
            }
        }

        if (this.state === 'attack') {
            if (this.stateTimer >= this.currentAttack.duration) {
                this.state = 'idle';
                this.stateTimer = 0;
                this.currentAttack = null;
            }
        } else if (this.state === 'dodge') {
            if (this.stateTimer >= 0.30) {
                this.state = 'idle';
                this.stateTimer = 0;
            }
        } else if (this.state === 'hitstun') {
            if (this.stateTimer >= 0.34 && this.stunTimer <= 0) {
                this.state = 'idle';
                this.stateTimer = 0;
            }
        } else if (this.state === 'knockdown') {
            if (this.stateTimer >= 1.35) {
                this.state = 'getup';
                this.stateTimer = 0;
            }
        } else if (this.state === 'getup') {
            if (this.stateTimer >= 0.45) {
                this.state = 'idle';
                this.stateTimer = 0;
            }
        }

        if (this.state === 'dead') {
            this.updateRagdollPhysics(dt, arenaBounds);
        } else {
            this.position.addScaledVector(this.velocity, dt);
            const damping = this.state === 'dodge' ? 7.5 : 10.5;
            this.velocity.multiplyScalar(Math.max(0, 1 - damping * dt));

            if (arenaBounds) {
                if (typeof arenaBounds.y === 'number') {
                    this.position.y = arenaBounds.y;
                }
                this.position.x = THREE.MathUtils.clamp(this.position.x, arenaBounds.minX, arenaBounds.maxX);
                this.position.z = THREE.MathUtils.clamp(this.position.z, arenaBounds.minZ, arenaBounds.maxZ);
                if (arenaBounds.obstacles) {
                    for (const obs of arenaBounds.obstacles) {
                        const dx = this.position.x - obs.x;
                        const dz = this.position.z - obs.z;
                        const minDist = obs.radius + 0.48;
                        const distSq = dx * dx + dz * dz;
                        if (distSq < minDist * minDist && distSq > 0.0001) {
                            const dist = Math.sqrt(distSq);
                            const push = (minDist - dist) / dist;
                            this.position.x += dx * push;
                            this.position.z += dz * push;
                        }
                    }
                }
            }
            this.root.position.copy(this.position);

            if (this.useSkeletalGLTF) {
                this.animateSkeletalGLTF(dt);
            } else {
                this.animateJoints(dt);
            }
        }
    }

    animateSkeletalGLTF(dt) {
        if (this.mixer) {
            if (this.state === 'move') {
                const spd = this.velocity.length();
                this.fadeToAction(spd > 4.2 ? 'Run' : 'Walk', 0.12);
            } else {
                this.fadeToAction('Idle', 0.12);
            }
            this.mixer.update(dt);
        }

        if (this.gltfContainer) {
            this.gltfContainer.position.y = 0;
            this.gltfContainer.rotation.set(0, 0, 0);
        }

        const b = this.bones;
        if (!b['mixamorigRightArm'] || !b['mixamorigLeftArm']) return;

        // Apply UE5 Physical Animation & Fighter Guard Bone Overrides on top of Mixamo clip
        if (this.state === 'idle' || this.state === 'move') {
            // Raise hands into realistic street boxing guard
            b['mixamorigLeftArm'].rotation.x -= 0.55;
            b['mixamorigLeftForeArm'].rotation.x -= 1.05;
            b['mixamorigRightArm'].rotation.x -= 0.65;
            b['mixamorigRightForeArm'].rotation.x -= 1.15;
        } else if (this.state === 'block') {
            b['mixamorigSpine1'].rotation.x += 0.25;
            b['mixamorigLeftArm'].rotation.x -= 1.15;
            b['mixamorigLeftForeArm'].rotation.x -= 1.55;
            b['mixamorigRightArm'].rotation.x -= 1.15;
            b['mixamorigRightForeArm'].rotation.x -= 1.55;
        } else if (this.state === 'hitstun') {
            b['mixamorigSpine1'].rotation.x -= 0.48;
            if (b['mixamorigHead']) b['mixamorigHead'].rotation.x -= 0.45;
        } else if (this.state === 'knockdown' && this.gltfContainer) {
            const p = Math.min(1, this.stateTimer / 0.3);
            this.gltfContainer.rotation.x = -Math.PI * 0.46 * p;
            this.gltfContainer.position.y = 0.15 * p;
        } else if (this.state === 'getup' && this.gltfContainer) {
            const p = Math.min(1, this.stateTimer / 0.45);
            this.gltfContainer.rotation.x = -Math.PI * 0.46 * (1 - p);
        } else if (this.state === 'attack' && this.currentAttack) {
            const p = Math.min(1, this.stateTimer / this.currentAttack.duration);
            const snap = Math.sin(Math.pow(p, 0.65) * Math.PI);
            const atkType = this.currentAttack.type;

            if (atkType === 'shoot') {
                // Two-handed forward rifle aiming recoil pose
                b['mixamorigRightArm'].rotation.x = -1.55 - 0.25 * snap;
                b['mixamorigRightArm'].rotation.y = -0.35;
                b['mixamorigRightForeArm'].rotation.x = -0.45;
                b['mixamorigLeftArm'].rotation.x = -1.45;
                b['mixamorigLeftArm'].rotation.y = 0.55;
                b['mixamorigLeftForeArm'].rotation.x = -0.85;
                if (b['mixamorigSpine1']) b['mixamorigSpine1'].rotation.x += 0.08 * snap;
            } else if (atkType === 'jab') {
                b['mixamorigLeftArm'].rotation.x -= 1.85 * snap;
                b['mixamorigLeftForeArm'].rotation.x += 1.15 * snap;
                if (b['mixamorigSpine1']) b['mixamorigSpine1'].rotation.y -= 0.55 * snap;
            } else if (atkType === 'cross' || atkType === 'weapon_swing') {
                b['mixamorigRightArm'].rotation.x -= 1.95 * snap;
                b['mixamorigRightForeArm'].rotation.x += 1.25 * snap;
                if (b['mixamorigSpine1']) b['mixamorigSpine1'].rotation.y += 0.75 * snap;
            } else if (atkType === 'uppercut' || atkType === 'grapple_throw') {
                b['mixamorigRightArm'].rotation.x -= 2.35 * snap;
                b['mixamorigRightForeArm'].rotation.x -= 1.15 * snap;
                if (b['mixamorigSpine1']) {
                    b['mixamorigSpine1'].rotation.x -= 0.35 * snap;
                    b['mixamorigSpine1'].rotation.y += 0.65 * snap;
                }
            } else if (atkType === 'kick' && b['mixamorigRightUpLeg']) {
                b['mixamorigRightUpLeg'].rotation.x -= 1.85 * snap;
                if (b['mixamorigRightLeg']) b['mixamorigRightLeg'].rotation.x += 0.65 * snap;
                if (b['mixamorigSpine1']) b['mixamorigSpine1'].rotation.x -= 0.32 * snap;
            }
        }
    }

    updateRagdollPhysics(dt, arenaBounds) {
        if (this.ragdollSettled) return;

        this.ragdollVel.y -= 19.6 * dt;
        this.position.x += this.ragdollVel.x * dt;
        this.position.y = Math.max(0, this.position.y + this.ragdollVel.y * dt);
        this.position.z += this.ragdollVel.z * dt;

        if (arenaBounds) {
            this.position.x = THREE.MathUtils.clamp(this.position.x, arenaBounds.minX, arenaBounds.maxX);
            this.position.z = THREE.MathUtils.clamp(this.position.z, arenaBounds.minZ, arenaBounds.maxZ);
        }

        this.root.position.copy(this.position);

        const t = Math.min(1, this.stateTimer * 2.6);

        if (this.useSkeletalGLTF && this.gltfContainer) {
            this.gltfContainer.rotation.x = THREE.MathUtils.lerp(this.gltfContainer.rotation.x, -Math.PI * 0.48, dt * 9);
            this.gltfContainer.rotation.z = THREE.MathUtils.lerp(this.gltfContainer.rotation.z, this.ragdollAngular.z * 0.1, dt * 6);
            this.gltfContainer.position.y = THREE.MathUtils.lerp(0, 0.12, t);
            const b = this.bones;
            if (b['mixamorigLeftArm']) b['mixamorigLeftArm'].rotation.z = 1.05 * t;
            if (b['mixamorigRightArm']) b['mixamorigRightArm'].rotation.z = -1.05 * t;
            if (b['mixamorigHead']) b['mixamorigHead'].rotation.y = 0.55 * t;
        } else {
            const j = this.joints;
            j.pelvis.position.y = THREE.MathUtils.lerp(0.96, 0.21, t);
            j.pelvis.rotation.x = THREE.MathUtils.lerp(j.pelvis.rotation.x, -Math.PI * 0.47, dt * 8);
            j.pelvis.rotation.z = THREE.MathUtils.lerp(j.pelvis.rotation.z, this.ragdollAngular.z * 0.12, dt * 6);
        }

        this.ragdollVel.x *= Math.max(0, 1 - 4.5 * dt);
        this.ragdollVel.z *= Math.max(0, 1 - 4.5 * dt);

        if (this.stateTimer > 1.6) {
            this.ragdollSettled = true;
        }
    }

    animateJoints(dt) {
        const j = this.joints;
        const t = this.animTime;
        const lerp = THREE.MathUtils.lerp;
        const k = Math.min(1, dt * 16);

        let pelvisY = 0.96;
        let pelvisRotX = 0, pelvisRotY = 0, pelvisRotZ = 0;
        let spineRotX = 0.08, spineRotY = 0;
        let headRotX = 0, headRotY = 0;

        let shLX = -0.65, shLY = 0.25, shLZ = 0.22;
        let elLX = -1.45;
        let shRX = -0.75, shRY = -0.32, shRZ = -0.22;
        let elRX = -1.55;

        let hipLX = -0.12, hipLZ = 0.06, kneeLX = 0.24;
        let hipRX = 0.16, hipRZ = -0.06, kneeRX = 0.22;

        if (this.state === 'idle') {
            const breath = Math.sin(t * 3.8);
            pelvisY = 0.94 + breath * 0.018;
            spineRotX = 0.1 + breath * 0.03;
        } else if (this.state === 'move') {
            const speedNorm = Math.min(1.6, this.velocity.length() / 4.8);
            const w = t * 10.5;
            pelvisY = 0.93 + Math.abs(Math.sin(w)) * 0.045;
            hipLX = Math.sin(w) * 0.68 * speedNorm;
            kneeLX = Math.max(0.1, -Math.cos(w) * 0.65 + 0.35);
            hipRX = -Math.sin(w) * 0.68 * speedNorm;
            kneeRX = Math.max(0.1, Math.cos(w) * 0.65 + 0.35);
        } else if (this.state === 'attack' && this.currentAttack) {
            const p = Math.min(1, this.stateTimer / this.currentAttack.duration);
            const snap = Math.sin(Math.pow(p, 0.65) * Math.PI);
            shRX = lerp(-0.75, -1.62, snap);
            elRX = lerp(-1.55, -0.10, snap);
        }

        j.pelvis.position.y = lerp(j.pelvis.position.y, pelvisY, k);
        j.pelvis.rotation.set(
            lerp(j.pelvis.rotation.x, pelvisRotX, k),
            lerp(j.pelvis.rotation.y, pelvisRotY, k),
            lerp(j.pelvis.rotation.z, pelvisRotZ, k)
        );
        j.spine.rotation.set(lerp(j.spine.rotation.x, spineRotX, k), lerp(j.spine.rotation.y, spineRotY, k), 0);
        j.head.rotation.set(lerp(j.head.rotation.x, headRotX, k), lerp(j.head.rotation.y, headRotY, k), 0);
        j.shoulderL.rotation.set(lerp(j.shoulderL.rotation.x, shLX, k), lerp(j.shoulderL.rotation.y, shLY, k), lerp(j.shoulderL.rotation.z, shLZ, k));
        j.elbowL.rotation.x = lerp(j.elbowL.rotation.x, elLX, k);
        j.shoulderR.rotation.set(lerp(j.shoulderR.rotation.x, shRX, k), lerp(j.shoulderR.rotation.y, shRY, k), lerp(j.shoulderR.rotation.z, shRZ, k));
        j.elbowR.rotation.x = lerp(j.elbowR.rotation.x, elRX, k);
        j.hipL.rotation.x = lerp(j.hipL.rotation.x, hipLX, k);
        j.hipL.rotation.z = lerp(j.hipL.rotation.z, hipLZ, k);
        j.kneeL.rotation.x = lerp(j.kneeL.rotation.x, kneeLX, k);
        j.hipR.rotation.x = lerp(j.hipR.rotation.x, hipRX, k);
        j.hipR.rotation.z = lerp(j.hipR.rotation.z, hipRZ, k);
        j.kneeR.rotation.x = lerp(j.kneeR.rotation.x, kneeRX, k);
    }

    destroy() {
        this.scene.remove(this.root);
    }
}
