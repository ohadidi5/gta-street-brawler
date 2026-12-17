import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const glbLoader = new GLTFLoader();
const glbCache = new Map();
function loadBlenderGLB(url) {
    if (!glbCache.has(url)) {
        glbCache.set(url, new Promise((resolve) => {
            glbLoader.load(url, (gltf) => resolve(gltf.scene), undefined, () => resolve(null));
        }));
    }
    return glbCache.get(url);
}

/**
 * Los Santos Night Street Arena (Davis Ave / Back Alley)
 * Builds wet reflective asphalt, sidewalks, brick industrial buildings, neon signs,
 * parked muscle & police cruiser cars with flashing sirens, burning oil drums,
 * and rain particles.
 */
export class LosSantosWorld {
    constructor(scene, textures) {
        this.scene = scene;
        this.textures = textures;
        this.bounds = {
            minX: -17.5,
            maxX: 17.5,
            minZ: -17.5,
            maxZ: 9.3, // Street combat floor in front of the defense wall
            y: 0,
            obstacles: []
        };

        this.wallBounds = {
            minX: -6.3,
            maxX: 6.3,
            minZ: 10.2,
            maxZ: 11.8,
            y: 3.2,
            frontZ: 9.8
        };

        this.sirenLights = [];
        this.fireLights = [];
        this.bloodDecals = [];
        this.groundPickups = [];
        this.rainSystem = null;
        this.defenseWallGroup = null;
        this.wallMaterial = null;
        this.arenaWallsGroup = new THREE.Group();
        this.openWorldGroup = new THREE.Group();
        this.openWorldGroup.visible = false;
        this.vehicles = [];
        this.openWorldObstacles = [];
        this.openWorldBounds = {
            minX: -92,
            maxX: 92,
            minZ: -92,
            maxZ: 92,
            y: 0,
            obstacles: this.openWorldObstacles
        };

        this.buildSkyDome();
        this.buildLighting();
        this.buildStreetAndBuildings();
        this.buildOpenWorldCity();
        this.buildDefenseWall();
        this.buildVehicles();
        this.buildStreetProps();
        this.buildRain();
        this.scene.add(this.arenaWallsGroup);
        this.scene.add(this.openWorldGroup);
    }

    buildSkyDome() {
        const skyGeo = new THREE.SphereGeometry(115, 32, 20);
        const pos = skyGeo.attributes.position;
        const colors = [];
        for (let i = 0; i < pos.count; i++) {
            const y = pos.getY(i);
            const t = THREE.MathUtils.clamp((y + 10) / 95, 0, 1);
            const c = new THREE.Color().lerpColors(
                new THREE.Color(0x1f1629), // Warm Los Santos city smog horizon
                new THREE.Color(0x030610), // Deep midnight sky zenith
                Math.pow(t, 0.58)
            );
            colors.push(c.r, c.g, c.b);
        }
        skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        const skyMat = new THREE.MeshBasicMaterial({
            side: THREE.BackSide,
            vertexColors: true,
            fog: false
        });
        this.scene.add(new THREE.Mesh(skyGeo, skyMat));

        // Subtle starfield
        const starCount = 420;
        const starPositions = new Float32Array(starCount * 3);
        for (let i = 0; i < starCount; i++) {
            const theta = Math.random() * Math.PI * 2;
            const phi = Math.acos(0.18 + Math.random() * 0.82);
            const r = 104;
            starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
            starPositions[i * 3 + 1] = r * Math.cos(phi);
            starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
        }
        const starGeo = new THREE.BufferGeometry();
        starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
        const starMat = new THREE.PointsMaterial({ color: 0xcbd5e1, size: 0.45, transparent: true, opacity: 0.72, fog: false });
        this.scene.add(new THREE.Points(starGeo, starMat));

        // Glowing Full Moon + atmospheric halo
        const moon = new THREE.Mesh(
            new THREE.SphereGeometry(3.4, 24, 24),
            new THREE.MeshBasicMaterial({ color: 0xe6f0ff, fog: false })
        );
        moon.position.set(42, 64, -68);
        this.scene.add(moon);

        const moonHalo = new THREE.Mesh(
            new THREE.SphereGeometry(6.8, 20, 20),
            new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.12, fog: false })
        );
        moonHalo.position.copy(moon.position);
        this.scene.add(moonHalo);
    }

    buildLighting() {
        // Cool urban moonlight + warm street bounce
        const hemi = new THREE.HemisphereLight(0x7aa2e3, 0x2a201b, 1.35);
        this.scene.add(hemi);

        // Key moonlight / high mast stadium-style streetlight with crisp shadows
        const dirLight = new THREE.DirectionalLight(0xe4f0ff, 2.25);
        dirLight.position.set(16, 26, 14);
        dirLight.castShadow = true;
        dirLight.shadow.mapSize.width = 2048;
        dirLight.shadow.mapSize.height = 2048;
        dirLight.shadow.camera.near = 2;
        dirLight.shadow.camera.far = 65;
        const d = 21;
        dirLight.shadow.camera.left = -d;
        dirLight.shadow.camera.right = d;
        dirLight.shadow.camera.top = d;
        dirLight.shadow.camera.bottom = -d;
        dirLight.shadow.bias = -0.0004;
        this.scene.add(dirLight);

        // Cool Cyan Back-Rim Light for 3-point cinematic silhouette separation
        const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.95);
        rimLight.position.set(-16, 11, -18);
        this.scene.add(rimLight);

        // Warm Sodium Streetlamps around the arena
        const lampPositions = [
            [-14, 6.2, -14],
            [14, 6.2, -14],
            [-14, 6.2, 14],
            [14, 6.2, 14]
        ];

        const poleMat = new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.4, metalness: 0.8 });
        const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffb366 });

        lampPositions.forEach(([x, y, z]) => {
            const pl = new THREE.PointLight(0xff9e44, 32, 24, 1.6);
            pl.position.set(x, y, z);
            this.scene.add(pl);

            // Physical Pole + Arm + Fixture (fallback replaced by Blender 5.3 sculpted streetlamp.glb)
            const lampGroup = new THREE.Group();
            const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, y, 10), poleMat);
            pole.position.set(x * 1.12, y / 2, z * 1.12);
            pole.castShadow = true;
            lampGroup.add(pole);

            const arm = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.1, 0.1), poleMat);
            arm.position.set(x * 1.05, y, z * 1.05);
            arm.lookAt(0, y, 0);
            lampGroup.add(arm);

            const fixture = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.12, 0.28), bulbMat);
            fixture.position.set(x, y - 0.06, z);
            lampGroup.add(fixture);
            this.scene.add(lampGroup);

            loadBlenderGLB('./assets/streetlamp.glb?v=65').then((scene) => {
                if (!scene) return;
                const lampModel = scene.clone();
                lampModel.position.set(x * 1.12, 0, z * 1.12);
                lampModel.lookAt(0, 0, 0);
                lampModel.traverse((obj) => {
                    if (obj.isMesh) {
                        obj.castShadow = true;
                        obj.receiveShadow = true;
                    }
                });
                this.scene.remove(lampGroup);
                this.scene.add(lampModel);
            });

            // Unity HDRP-style Volumetric God-Ray Light Cone under streetlamps
            const coneGeo = new THREE.ConeGeometry(3.4, y, 20, 1, true);
            const coneMat = new THREE.MeshBasicMaterial({
                color: 0xffb366,
                transparent: true,
                opacity: 0.048,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
                side: THREE.DoubleSide
            });
            const cone = new THREE.Mesh(coneGeo, coneMat);
            cone.position.set(x, y / 2, z);
            this.scene.add(cone);
        });
    }

    buildStreetAndBuildings() {
        const asphalt = this.textures.asphalt;
        const roadMat = new THREE.MeshStandardMaterial({
            map: asphalt.map,
            normalMap: asphalt.normalMap,
            normalScale: new THREE.Vector2(0.55, 0.55),
            roughnessMap: asphalt.roughnessMap,
            roughness: 0.72,
            metalness: 0.18,
            envMapIntensity: 1.95,
            transparent: true,
            opacity: 0.84
        });

        // UE5 Lumen-style Real-Time Planar Wet Asphalt Reflection Underlay
        const mirrorGeo = new THREE.PlaneGeometry(42, 42);
        const groundMirror = new Reflector(mirrorGeo, {
            clipBias: 0.003,
            textureWidth: Math.floor(window.innerWidth * 0.85),
            textureHeight: Math.floor(window.innerHeight * 0.85),
            color: 0x2c3b52
        });
        groundMirror.rotation.x = -Math.PI / 2;
        groundMirror.position.y = -0.015;
        this.scene.add(groundMirror);

        const road = new THREE.Mesh(new THREE.PlaneGeometry(44, 44), roadMat);
        road.rotation.x = -Math.PI / 2;
        road.receiveShadow = true;
        this.scene.add(road);

        // Realistic Los Santos street lane markings (faded yellow double center line & crosswalk)
        const yellowLineMat = new THREE.MeshStandardMaterial({
            color: 0xd99b26,
            roughness: 0.52,
            metalness: 0.05,
            transparent: true,
            opacity: 0.72
        });
        for (const lx of [-0.18, 0.18]) {
            const line = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 34), yellowLineMat);
            line.rotation.x = -Math.PI / 2;
            line.position.set(lx, 0.008, -1.0);
            line.receiveShadow = true;
            this.scene.add(line);
        }
        const whiteStripeMat = new THREE.MeshStandardMaterial({
            color: 0xcbd5e1,
            roughness: 0.55,
            metalness: 0.05,
            transparent: true,
            opacity: 0.58
        });
        for (let cx = -14; cx <= 14; cx += 2.8) {
            const stripe = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 2.6), whiteStripeMat);
            stripe.rotation.x = -Math.PI / 2;
            stripe.position.set(cx, 0.008, 7.6);
            stripe.receiveShadow = true;
            this.scene.add(stripe);
        }

        // Concrete curbs & sidewalks framing the 36x36 combat street
        const curbMat = new THREE.MeshStandardMaterial({
            color: 0x383c42,
            roughness: 0.72,
            metalness: 0.08
        });

        const sidewalkConfigs = [
            { x: 0, z: -20.5, w: 44, d: 5 },
            { x: 0, z: 20.5, w: 44, d: 5 },
            { x: -20.5, z: 0, w: 5, d: 36 },
            { x: 20.5, z: 0, w: 5, d: 36 }
        ];

        sidewalkConfigs.forEach(cfg => {
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(cfg.w, 0.24, cfg.d), curbMat);
            mesh.position.set(cfg.x, 0.12, cfg.z);
            mesh.receiveShadow = true;
            this.arenaWallsGroup.add(mesh);
        });

        // Surrounding Los Santos Brick Warehouses, Liquor Store & Skyline
        const brick = this.textures.brick;
        const wallMat = new THREE.MeshStandardMaterial({
            map: brick.map,
            normalMap: brick.normalMap,
            normalScale: new THREE.Vector2(0.85, 0.85),
            emissiveMap: brick.emissiveMap,
            emissive: 0xffffff,
            emissiveIntensity: 0.65,
            roughness: 0.78,
            metalness: 0.08
        });

        const buildings = [
            { x: 0, z: -24, w: 44, h: 14, d: 4 },
            { x: -24, z: 0, w: 4, h: 16, d: 44 },
            { x: 24, z: 0, w: 4, h: 15, d: 44 },
            { x: -15, z: 24, w: 16, h: 12, d: 4 },
            { x: 15, z: 24, w: 16, h: 12, d: 4 }
        ];

        buildings.forEach(b => {
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), wallMat);
            mesh.position.set(b.x, b.h / 2, b.z);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            this.arenaWallsGroup.add(mesh);
        });

        // Emissive Neon Signs ("LOS SANTOS LIQUOR", "24/7 BRAWL CLUB", "PAWN & GUNS")
        this.addNeonSign('LOS SANTOS LIQUOR', 0xff2a6d, 0, 5.2, -21.85, 0, this.arenaWallsGroup);
        this.addNeonSign('UNDERGROUND FIGHT CLUB', 0x05d5ff, -21.85, 5.8, -2, Math.PI / 2, this.arenaWallsGroup);
        this.addNeonSign('DAVIS AUTO & PAWN', 0xffb703, 21.85, 5.5, 2, -Math.PI / 2, this.arenaWallsGroup);

        // Distant Downtown Los Santos Skyscraper silhouettes with emissive night windows
        const winCanvas = document.createElement('canvas');
        winCanvas.width = 128;
        winCanvas.height = 256;
        const wCtx = winCanvas.getContext('2d');
        wCtx.fillStyle = '#090d16';
        wCtx.fillRect(0, 0, 128, 256);
        for (let wy = 8; wy < 248; wy += 12) {
            for (let wx = 8; wx < 120; wx += 14) {
                if (Math.random() < 0.42) {
                    wCtx.fillStyle = Math.random() < 0.7 ? '#fde68a' : '#7dd3fc';
                    wCtx.fillRect(wx, wy, 7, 6);
                }
            }
        }
        const winTex = new THREE.CanvasTexture(winCanvas);
        winTex.wrapS = winTex.wrapT = THREE.RepeatWrapping;
        winTex.colorSpace = THREE.SRGBColorSpace;

        const towerMat = new THREE.MeshStandardMaterial({
            map: winTex,
            emissiveMap: winTex,
            emissive: 0xffffff,
            emissiveIntensity: 0.42,
            roughness: 0.35,
            metalness: 0.65
        });
        const towerOffsets = [
            [-38, 46, -55, 14, 14],
            [-12, 62, -62, 16, 16],
            [18, 52, -58, 15, 14],
            [42, 40, -50, 12, 12]
        ];
        towerOffsets.forEach(([x, h, z, w, d], idx) => {
            const tower = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), towerMat);
            tower.position.set(x, h / 2, z);
            this.arenaWallsGroup.add(tower);
            loadBlenderGLB('./assets/city_building.glb?v=64').then((scene) => {
                if (!scene) return;
                const bModel = scene.clone();
                bModel.scale.set(w, h, d);
                bModel.position.set(x, 0, z);
                bModel.rotation.y = (idx % 4) * (Math.PI / 2);
                this.arenaWallsGroup.remove(tower);
                this.arenaWallsGroup.add(bModel);
            });
        });
    }

    buildDefenseWall() {
        const group = new THREE.Group();
        group.position.set(0, 0, 11.0);

        // Crystal-clear transparent glass wall (almost invisible tint so bots below are 100% crisp)
        this.wallMaterial = new THREE.MeshBasicMaterial({
            color: 0x38bdf8,
            transparent: true,
            opacity: 0.03,
            depthWrite: false,
            side: THREE.FrontSide
        });

        const edgeMat = new THREE.LineBasicMaterial({
            color: 0x7dd3fc,
            transparent: true,
            opacity: 0.45
        });

        // Main crystal-clear glass wall body (14m wide, 3.2m tall, 2.4m deep)
        const mainGeo = new THREE.BoxGeometry(14, 3.2, 2.4);
        const mainWall = new THREE.Mesh(mainGeo, this.wallMaterial);
        mainWall.position.set(0, 1.6, 0);
        mainWall.renderOrder = 20;
        const mainEdges = new THREE.LineSegments(new THREE.EdgesGeometry(mainGeo), edgeMat);
        mainEdges.position.copy(mainWall.position);
        group.add(mainWall, mainEdges);

        // Crystal-clear glass top deck so player sees bots right below their feet
        const topGeo = new THREE.BoxGeometry(14.2, 0.08, 2.5);
        const topDeck = new THREE.Mesh(topGeo, this.wallMaterial);
        topDeck.position.set(0, 3.2, 0);
        topDeck.renderOrder = 20;
        group.add(topDeck);

        // Crystal-clear low front glass parapet
        const parapetGeo = new THREE.BoxGeometry(14.2, 0.36, 0.10);
        const frontParapet = new THREE.Mesh(parapetGeo, this.wallMaterial);
        frontParapet.position.set(0, 3.42, -1.18);
        frontParapet.renderOrder = 20;
        group.add(frontParapet);

        // Thin steel edge framing so the transparent wall boundaries remain crisp
        const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.8 });
        const topRail = new THREE.Mesh(new THREE.BoxGeometry(14.2, 0.08, 0.08), steelMat);
        topRail.position.set(0, 3.66, -1.18);
        group.add(topRail);

        const baseBeam = new THREE.Mesh(new THREE.BoxGeometry(14.2, 0.12, 0.12), steelMat);
        baseBeam.position.set(0, 0.06, -1.2);
        group.add(baseBeam);

        // Thin outer corner pillars only (no center pillar blocking sniper view)
        for (const px of [-6.95, 6.95]) {
            const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 3.66, 2.55), steelMat);
            pillar.position.set(px, 1.83, 0);
            pillar.castShadow = true;
            group.add(pillar);
        }

        // Overhead warm floodlight illuminating the sniper wall and attacking bots below
        const wallLight = new THREE.PointLight(0xffd28a, 24, 18, 1.5);
        wallLight.position.set(0, 5.2, -1.5);
        group.add(wallLight);

        this.defenseWallGroup = group;
        this.scene.add(group);
        this.buildWallCannon();
    }

    createCannonGunmetalTexture() {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext('2d');

        // Dark brushed gunmetal base
        ctx.fillStyle = '#242933';
        ctx.fillRect(0, 0, 256, 256);

        // Brushed metal streaks
        for (let i = 0; i < 650; i++) {
            const y = Math.random() * 256;
            const alpha = 0.04 + Math.random() * 0.09;
            ctx.fillStyle = Math.random() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
            ctx.fillRect(0, y, 256, 1 + Math.random() * 1.5);
        }

        // Armor panel seam & rivets
        ctx.strokeStyle = 'rgba(10,12,16,0.75)';
        ctx.lineWidth = 3;
        ctx.strokeRect(8, 8, 240, 240);
        ctx.fillStyle = '#64748b';
        for (const rx of [22, 128, 234]) {
            for (const ry of [22, 234]) {
                ctx.beginPath();
                ctx.arc(rx, ry, 4, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        // Subtle orange/amber hazard trim strip
        ctx.fillStyle = '#f97316';
        ctx.fillRect(14, 198, 228, 12);

        const tex = new THREE.CanvasTexture(canvas);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
    }

    buildWallCannon() {
        if (!this.defenseWallGroup) return;
        const gunTex = this.createCannonGunmetalTexture();
        const gunmetalMat = new THREE.MeshStandardMaterial({
            map: gunTex,
            color: 0x3b4252,
            roughness: 0.28,
            metalness: 0.90
        });
        const steelBaseMat = new THREE.MeshStandardMaterial({
            map: gunTex,
            color: 0x64748b,
            roughness: 0.34,
            metalness: 0.85
        });
        const brassMat = new THREE.MeshStandardMaterial({
            color: 0xd97706,
            roughness: 0.22,
            metalness: 0.95
        });
        const opticMat = new THREE.MeshBasicMaterial({ color: 0xff3b1f });

        const mount = new THREE.Group();
        mount.position.set(3.2, 3.22, -0.78);
        mount.visible = false;

        // Heavy octagonal wall plate
        const baseMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.16, 8), steelBaseMat);
        baseMesh.position.y = 0.08;
        baseMesh.castShadow = true;
        mount.add(baseMesh);

        // Yaw turret pivot
        const yawGroup = new THREE.Group();
        yawGroup.position.y = 0.16;
        mount.add(yawGroup);

        const yoke = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.40, 0.42), gunmetalMat);
        yoke.position.y = 0.20;
        yoke.castShadow = true;
        yawGroup.add(yoke);

        // Pitch pivot
        const pitchGroup = new THREE.Group();
        pitchGroup.position.y = 0.40;
        yawGroup.add(pitchGroup);

        // Recoil sub-group
        const barrelGroup = new THREE.Group();
        pitchGroup.add(barrelGroup);

        const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.56), gunmetalMat);
        receiver.position.z = 0.05;
        receiver.castShadow = true;
        barrelGroup.add(receiver);

        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.072, 1.18, 16), gunmetalMat);
        barrel.rotation.x = Math.PI / 2;
        barrel.position.z = 0.72;
        barrel.castShadow = true;
        barrelGroup.add(barrel);

        for (const bz of [0.38, 0.74, 1.12]) {
            const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.055, 16), brassMat);
            ring.rotation.x = Math.PI / 2;
            ring.position.z = bz;
            barrelGroup.add(ring);
        }

        const optic = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.18, 12), opticMat);
        optic.rotation.x = Math.PI / 2;
        optic.position.set(0.16, 0.11, 0.26);
        barrelGroup.add(optic);

        const muzzleNode = new THREE.Object3D();
        muzzleNode.position.set(0, 0, 1.32);
        barrelGroup.add(muzzleNode);

        this.defenseWallGroup.add(mount);
        this.cannonMount = mount;
        this.cannonYaw = yawGroup;
        this.cannonPitch = pitchGroup;
        this.cannonBarrel = barrelGroup;
        this.cannonMuzzle = muzzleNode;
        this.cannonRecoil = 0;

        // Upgrade barrel with real Blender 5.3 sculpted PBR GLB model
        loadBlenderGLB('./assets/wall_cannon.glb?v=63').then((scene) => {
            if (!scene) return;
            const blenderCannon = scene.clone();
            blenderCannon.traverse((obj) => {
                if (obj.isMesh) {
                    obj.castShadow = true;
                    obj.receiveShadow = true;
                }
            });
            // Remove procedural fallback meshes (keep muzzleNode)
            for (let i = barrelGroup.children.length - 1; i >= 0; i--) {
                if (barrelGroup.children[i] !== muzzleNode) {
                    barrelGroup.remove(barrelGroup.children[i]);
                }
            }
            barrelGroup.add(blenderCannon);
        });
    }

    setCannonVisible(visible) {
        if (this.cannonMount) {
            this.cannonMount.visible = !!visible;
        }
    }

    getCannonWorldPos() {
        const pos = new THREE.Vector3();
        if (this.cannonMount) {
            this.cannonMount.getWorldPosition(pos);
        }
        return pos;
    }

    getCannonMuzzleWorldPos() {
        const pos = new THREE.Vector3();
        if (this.cannonMuzzle) {
            this.cannonMuzzle.getWorldPosition(pos);
        }
        return pos;
    }

    aimCannonAt(targetWorldPos) {
        if (!this.cannonMount || !this.cannonYaw || !this.cannonPitch) return;
        const pivotPos = new THREE.Vector3();
        this.cannonPitch.getWorldPosition(pivotPos);
        const dx = targetWorldPos.x - pivotPos.x;
        const dy = targetWorldPos.y - pivotPos.y;
        const dz = targetWorldPos.z - pivotPos.z;
        const horizDist = Math.max(0.001, Math.hypot(dx, dz));
        this.cannonYaw.rotation.y = Math.atan2(dx, dz);
        this.cannonPitch.rotation.x = -Math.atan2(dy, horizDist);
    }

    triggerCannonRecoil() {
        this.cannonRecoil = 0.24;
    }

    updateWallDamageVisual(hpRatio) {
        if (!this.wallMaterial || !this.defenseWallGroup) return;
        const dmg = 1 - THREE.MathUtils.clamp(hpRatio, 0, 1);
        // Shift crystal glass tint from cool cyan toward warning red while keeping enemies clearly visible
        this.wallMaterial.color.setRGB(
            THREE.MathUtils.lerp(0.22, 0.95, dmg),
            THREE.MathUtils.lerp(0.74, 0.15, dmg),
            THREE.MathUtils.lerp(0.97, 0.15, dmg)
        );
        this.wallMaterial.opacity = THREE.MathUtils.lerp(0.03, 0.16, dmg);
    }

    collapseDefenseWall() {
        if (!this.defenseWallGroup) return;
        this.defenseWallGroup.position.y = -2.6;
        this.defenseWallGroup.rotation.x = -0.24;
    }

    resetDefenseWall() {
        if (!this.defenseWallGroup) return;
        this.defenseWallGroup.position.set(0, 0, 11.0);
        this.defenseWallGroup.rotation.set(0, 0, 0);
        this.updateWallDamageVisual(1.0);
    }

    setOpenWorldMode(enabled) {
        this.isOpenWorld = !!enabled;
        if (this.arenaWallsGroup) this.arenaWallsGroup.visible = !enabled;
        if (this.defenseWallGroup) this.defenseWallGroup.visible = !enabled;
        if (this.openWorldGroup) this.openWorldGroup.visible = !!enabled;
        if (this.scene && this.scene.fog) {
            this.scene.fog.density = enabled ? 0.0082 : 0.017;
        }
    }

    buildOpenWorldCity() {
        const g = this.openWorldGroup;

        // Expansive 220x220 wet asphalt ground for open-world driving
        const asphalt = this.textures.asphalt;
        const openRoadTex = asphalt.map.clone();
        openRoadTex.needsUpdate = true;
        openRoadTex.repeat.set(16, 16);
        const openRoadMat = new THREE.MeshStandardMaterial({
            map: openRoadTex,
            normalMap: asphalt.normalMap,
            normalScale: new THREE.Vector2(0.45, 0.45),
            roughnessMap: asphalt.roughnessMap,
            roughness: 0.48,
            metalness: 0.25,
            envMapIntensity: 1.85
        });
        const cityGround = new THREE.Mesh(new THREE.PlaneGeometry(220, 220), openRoadMat);
        cityGround.rotation.x = -Math.PI / 2;
        cityGround.position.y = -0.025;
        cityGround.receiveShadow = true;
        g.add(cityGround);

        // Avenue yellow double lines & cross-street lane markings
        const yellowMat = new THREE.MeshStandardMaterial({ color: 0xd99b26, roughness: 0.5, transparent: true, opacity: 0.78 });
        for (const offset of [-0.22, 0.22]) {
            const ns = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 184), yellowMat);
            ns.rotation.x = -Math.PI / 2;
            ns.position.set(offset, 0.005, 0);
            g.add(ns);

            const ew = new THREE.Mesh(new THREE.PlaneGeometry(184, 0.14), yellowMat);
            ew.rotation.x = -Math.PI / 2;
            ew.position.set(0, 0.005, offset);
            g.add(ew);
        }
        // Outer ring avenues at +/- 46m
        for (const ringCoord of [-46, 46]) {
            const rNS = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 184), yellowMat);
            rNS.rotation.x = -Math.PI / 2;
            rNS.position.set(ringCoord, 0.005, 0);
            g.add(rNS);

            const rEW = new THREE.Mesh(new THREE.PlaneGeometry(184, 0.16), yellowMat);
            rEW.rotation.x = -Math.PI / 2;
            rEW.position.set(0, 0.005, ringCoord);
            g.add(rEW);
        }

        // Lit skyscraper window texture for open-world city blocks
        const winCanvas = document.createElement('canvas');
        winCanvas.width = 128;
        winCanvas.height = 256;
        const wCtx = winCanvas.getContext('2d');
        wCtx.fillStyle = '#0f172a';
        wCtx.fillRect(0, 0, 128, 256);
        for (let wy = 10; wy < 246; wy += 14) {
            for (let wx = 10; wx < 118; wx += 16) {
                if (Math.random() < 0.52) {
                    wCtx.fillStyle = Math.random() < 0.65 ? '#fde68a' : '#38bdf8';
                    wCtx.fillRect(wx, wy, 8, 7);
                }
            }
        }
        const blockTex = new THREE.CanvasTexture(winCanvas);
        blockTex.wrapS = blockTex.wrapT = THREE.RepeatWrapping;
        blockTex.colorSpace = THREE.SRGBColorSpace;

        const blockMat = new THREE.MeshStandardMaterial({
            map: blockTex,
            emissiveMap: blockTex,
            emissive: 0xffffff,
            emissiveIntensity: 0.45,
            roughness: 0.4,
            metalness: 0.55
        });
        const curbMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.78 });
        const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.9 });
        const palmMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.7 });

        // 8 City Blocks positioned cleanly between avenues (streets at 0, +/-46, +/-90)
        const cityBlocks = [
            { x: -24, z: -24, w: 18, d: 18, h: 18 },
            { x:  24, z: -24, w: 18, d: 18, h: 24 },
            { x: -24, z:  24, w: 18, d: 18, h: 16 },
            { x:  24, z:  24, w: 18, d: 18, h: 22 },
            { x: -68, z: -24, w: 18, d: 18, h: 28 },
            { x:  68, z: -24, w: 18, d: 18, h: 20 },
            { x: -68, z:  24, w: 18, d: 18, h: 26 },
            { x:  68, z:  24, w: 18, d: 18, h: 30 },
            { x: -24, z: -68, w: 18, d: 18, h: 25 },
            { x:  24, z: -68, w: 18, d: 18, h: 21 },
            { x: -24, z:  68, w: 18, d: 18, h: 19 },
            { x:  24, z:  68, w: 18, d: 18, h: 27 }
        ];

        cityBlocks.forEach((b, idx) => {
            // Sidewalk pad around block
            const pad = new THREE.Mesh(new THREE.BoxGeometry(b.w + 4, 0.22, b.d + 4), curbMat);
            pad.position.set(b.x, 0.11, b.z);
            pad.receiveShadow = true;
            g.add(pad);

            // Tower building (instant fallback replaced by Blender 5.3 sculpted city_building.glb)
            const bldg = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), blockMat);
            bldg.position.set(b.x, b.h / 2, b.z);
            bldg.castShadow = true;
            bldg.receiveShadow = true;
            g.add(bldg);
            loadBlenderGLB('./assets/city_building.glb?v=64').then((scene) => {
                if (!scene) return;
                const bModel = scene.clone();
                bModel.scale.set(b.w, b.h, b.d);
                bModel.position.set(b.x, 0, b.z);
                bModel.rotation.y = (idx % 4) * (Math.PI / 2);
                bModel.traverse((obj) => {
                    if (obj.isMesh) {
                        obj.castShadow = true;
                        obj.receiveShadow = true;
                    }
                });
                g.remove(bldg);
                g.add(bModel);
            });

            // Register collision box/radius so player & cars cannot drive inside buildings
            this.openWorldObstacles.push({
                x: b.x,
                z: b.z,
                halfW: b.w * 0.5 + 0.8,
                halfD: b.d * 0.5 + 0.8,
                radius: Math.max(b.w, b.d) * 0.52
            });

            // Los Santos Palm Trees at block corners (upgraded with Blender 5.3 sculpted palm_tree.glb)
            if (idx % 2 === 0) {
                const px = b.x + (b.w * 0.5 + 1.2) * (b.x > 0 ? -1 : 1);
                const pz = b.z + (b.d * 0.5 + 1.2) * (b.z > 0 ? -1 : 1);
                const palmFallback = new THREE.Group();
                const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 5.2, 7), trunkMat);
                trunk.position.set(px, 2.6, pz);
                const crown = new THREE.Mesh(new THREE.ConeGeometry(1.9, 1.4, 7), palmMat);
                crown.position.set(px, 5.4, pz);
                palmFallback.add(trunk, crown);
                g.add(palmFallback);
                loadBlenderGLB('./assets/palm_tree.glb?v=65').then((scene) => {
                    if (!scene) return;
                    const palmModel = scene.clone();
                    palmModel.position.set(px, 0, pz);
                    palmModel.rotation.y = (idx * 1.7) % (Math.PI * 2);
                    palmModel.traverse((obj) => {
                        if (obj.isMesh) {
                            obj.castShadow = true;
                            obj.receiveShadow = true;
                        }
                    });
                    g.remove(palmFallback);
                    g.add(palmModel);
                });
            }
        });

        // Extra Open World Neon Signs on City Blocks
        this.addNeonSign('VINEWOOD CLUB', 0xff2a6d, -24, 5.5, -14.8, 0, g);
        this.addNeonSign('LOS SANTOS GARAGE', 0x05d5ff, 24, 5.5, -14.8, 0, g);
        this.addNeonSign('24/7 SUPERMARKET', 0x38ef7d, -24, 5.5, 14.8, Math.PI, g);
        this.addNeonSign('LSPD PRECINCT', 0x3b82f6, 24, 5.5, 14.8, Math.PI, g);

        // Vangelico Jewelry Store (Robbable Heist Location at x=-11.5, z=-13.5)
        this.buildJewelryStore(g);

        // Additional Drivable & AI Traffic Cars around the Open World!
        const extraCars = [
            { x: -4.2, z: 16, rotY: Math.PI, bodyColor: 0xf59e0b, roofColor: 0xd97706, isPolice: false },
            { x: 4.5, z: -20, rotY: 0, bodyColor: 0x0284c7, roofColor: 0x0369a1, isPolice: false },
            { x: -46, z: -12, rotY: 0, bodyColor: 0x10b981, roofColor: 0x047857, isPolice: false, aiLoop: [[-46, -46], [46, -46], [46, 46], [-46, 46]] },
            { x: 46, z: 18, rotY: Math.PI, bodyColor: 0x11151c, roofColor: 0xf1f5f9, isPolice: true, aiLoop: [[46, 46], [-46, 46], [-46, -46], [46, -46]] },
            { x: 18, z: -46, rotY: -Math.PI / 2, bodyColor: 0x7c3aed, roofColor: 0x5b21b6, isPolice: false, aiLoop: [[46, -46], [46, 46], [-46, 46], [-46, -46]] },
            { x: -16, z: 46, rotY: Math.PI / 2, bodyColor: 0xdc2626, roofColor: 0x991b1b, isPolice: false }
        ];
        extraCars.forEach(cfg => {
            const carObj = this.createCar({ ...cfg, parentGroup: g });
            if (cfg.aiLoop) {
                carObj.aiLoop = cfg.aiLoop;
                carObj.aiIdx = 0;
            }
        });
    }

    buildJewelryStore(parentGroup) {
        const sx = -11.5;
        const sz = -13.5;
        const store = new THREE.Group();
        store.position.set(sx, 0, sz);

        const marbleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.22, metalness: 0.15 });
        const wallMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.35 });
        const goldMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, roughness: 0.2, metalness: 0.92 });
        const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.42, roughness: 0.06, metalness: 0.1 });
        const diamondMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

        // Luxury marble floor
        const floor = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.12, 6.8), marbleMat);
        floor.position.y = 0.06;
        floor.receiveShadow = true;
        store.add(floor);

        // Back, left, right walls & roof (front +Z is open to walk inside!)
        const back = new THREE.Mesh(new THREE.BoxGeometry(8.6, 4.2, 0.35), wallMat);
        back.position.set(0, 2.1, -3.25);
        const left = new THREE.Mesh(new THREE.BoxGeometry(0.35, 4.2, 6.8), wallMat);
        left.position.set(-4.15, 2.1, 0);
        const right = new THREE.Mesh(new THREE.BoxGeometry(0.35, 4.2, 6.8), wallMat);
        right.position.set(4.15, 2.1, 0);
        const roof = new THREE.Mesh(new THREE.BoxGeometry(8.8, 0.32, 7.0), wallMat);
        roof.position.set(0, 4.25, 0);
        store.add(back, left, right, roof);

        // Interior chandelier warm light
        const shopLight = new THREE.PointLight(0xffe4b5, 22, 14, 1.4);
        shopLight.position.set(0, 3.6, 0.2);
        store.add(shopLight);

        // Clerk Checkout Counter
        const counter = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.05, 0.85), wallMat);
        counter.position.set(0, 0.55, -0.4);
        const counterTop = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.08, 0.92), goldMat);
        counterTop.position.set(0, 1.1, -0.4);
        store.add(counter, counterTop);

        // 3 Diamond Display Cases
        this.jewelryCases = [];
        for (const cx of [-2.4, 0, 2.4]) {
            const ped = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.85, 0.9), wallMat);
            ped.position.set(cx, 0.45, 1.65);
            const caseGlass = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.52, 0.8), glassMat);
            caseGlass.position.set(cx, 1.13, 1.65);
            const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.20, 0), diamondMat);
            gem.position.set(cx, 1.08, 1.65);
            store.add(ped, caseGlass, gem);
            this.jewelryCases.push({ glass: caseGlass, gem });
        }

        parentGroup.add(store);
        this.addNeonSign('💎 VANGELICO JEWELRY', 0x38bdf8, sx, 4.95, sz + 3.55, 0, parentGroup);

        this.jewelryStore = {
            x: sx,
            z: sz,
            clerkPos: new THREE.Vector3(sx, 0, sz - 1.55),
            robbed: false
        };
    }

    setJewelryRobbedVisual(robbed) {
        if (this.jewelryStore) this.jewelryStore.robbed = !!robbed;
        if (!this.jewelryCases) return;
        for (const c of this.jewelryCases) {
            if (c.glass) c.glass.visible = !robbed;
            if (c.gem) c.gem.visible = !robbed;
        }
    }

    addNeonSign(text, hexColor, x, y, z, rotY, targetGroup = this.scene) {
        const canvas = document.createElement('canvas');
        canvas.width = 512;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');

        ctx.fillStyle = '#090b10';
        ctx.fillRect(0, 0, 512, 128);

        const colorStr = '#' + new THREE.Color(hexColor).getHexString();
        ctx.strokeStyle = colorStr;
        ctx.lineWidth = 6;
        ctx.strokeRect(10, 10, 492, 108);

        ctx.font = 'bold 42px "Oswald", Impact, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = colorStr;
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(text, 256, 64);

        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;

        const signMat = new THREE.MeshBasicMaterial({ map: tex });
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 1.8), signMat);
        sign.position.set(x, y, z);
        sign.rotation.y = rotY;
        targetGroup.add(sign);

        const glow = new THREE.PointLight(hexColor, 14, 14, 1.8);
        glow.position.set(x + Math.sin(rotY) * 1.2, y, z + Math.cos(rotY) * 1.2);
        targetGroup.add(glow);
    }

    buildVehicles() {
        // 1. LSPD Police Cruiser parked diagonally at corner with flashing red/blue lightbar
        this.createCar({
            x: -11.5,
            z: -11.0,
            rotY: 0.58,
            bodyColor: 0x11151c,
            roofColor: 0xf1f5f9,
            isPolice: true
        });

        // 2. Metallic Cherry Red Muscle Car parked on right curb
        this.createCar({
            x: 12.2,
            z: -6.5,
            rotY: -0.18,
            bodyColor: 0x991b1b,
            roofColor: 0x7f1d1d,
            isPolice: false
        });
    }

    createCar({ x, z, rotY, bodyColor, roofColor, isPolice, parentGroup = this.scene }) {
        const car = new THREE.Group();
        car.position.set(x, 0, z);
        car.rotation.y = rotY;

        // Clearcoat automotive paint
        const paintMat = new THREE.MeshPhysicalMaterial({
            color: bodyColor,
            roughness: 0.16,
            metalness: 0.72,
            clearcoat: 1.0,
            clearcoatRoughness: 0.08
        });

        const roofMat = new THREE.MeshPhysicalMaterial({
            color: roofColor,
            roughness: 0.2,
            metalness: 0.5,
            clearcoat: 0.9
        });

        const glassMat = new THREE.MeshPhysicalMaterial({
            color: 0x0b131e,
            roughness: 0.08,
            metalness: 0.9,
            clearcoat: 1.0
        });

        const chromeMat = new THREE.MeshStandardMaterial({
            color: 0xd4d4d8,
            roughness: 0.14,
            metalness: 0.94
        });

        const bodyGroup = new THREE.Group();
        car.add(bodyGroup);

        // Lower body chassis
        const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.66, 4.7), paintMat);
        chassis.position.y = 0.58;
        chassis.castShadow = true;
        chassis.receiveShadow = true;
        bodyGroup.add(chassis);

        // Sculpted hood & rear trunk deck
        const hood = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.14, 1.45), paintMat);
        hood.position.set(0, 0.92, 1.52);
        hood.rotation.x = 0.06;
        bodyGroup.add(hood);

        // Cabin & sloped windshields
        const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.80, 0.56, 2.05), roofMat);
        cabin.position.set(0, 1.18, -0.20);
        cabin.castShadow = true;
        bodyGroup.add(cabin);

        const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.52, 2.12), glassMat);
        windshield.position.set(0, 1.16, -0.20);
        bodyGroup.add(windshield);

        // Chrome bumpers & front grille
        const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.20, 0.22), chromeMat);
        frontBumper.position.set(0, 0.34, 2.38);
        const rearBumper = frontBumper.clone();
        rearBumper.position.z = -2.38;
        const grille = new THREE.Mesh(
            new THREE.BoxGeometry(1.15, 0.26, 0.08),
            new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.3, metalness: 0.8 })
        );
        grille.position.set(0, 0.60, 2.36);

        // Side mirrors
        const mirrorL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.12, 0.14), paintMat);
        mirrorL.position.set(1.12, 0.98, 0.65);
        const mirrorR = mirrorL.clone();
        mirrorR.position.x = -1.12;
        bodyGroup.add(frontBumper, rearBumper, grille, mirrorL, mirrorR);

        // Upgrade cars with sculpted Blender 5.3 GLB models (police_car.glb or sports_car.glb)
        const carGlb = isPolice ? './assets/police_car.glb?v=65' : './assets/sports_car.glb?v=63';
        loadBlenderGLB(carGlb).then((scene) => {
            if (!scene) return;
            const blenderCar = scene.clone();
            blenderCar.traverse((obj) => {
                if (obj.isMesh) {
                    obj.castShadow = true;
                    obj.receiveShadow = true;
                    if (!isPolice && obj.material && obj.material.name === 'Car_ClearcoatPaint') {
                        obj.material = paintMat;
                    }
                }
            });
            car.remove(bodyGroup);
            car.add(blenderCar);
        });

        // Wheels with metallic alloy rims
        const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.28, 20);
        wheelGeo.rotateZ(Math.PI / 2);
        const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.30, 14);
        rimGeo.rotateZ(Math.PI / 2);
        const tireMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.85 });
        const wheelOffsets = [
            [-1.08, 0.38, 1.45],
            [1.08, 0.38, 1.45],
            [-1.08, 0.38, -1.45],
            [1.08, 0.38, -1.45]
        ];
        const wheels = [];
        wheelOffsets.forEach(([wx, wy, wz]) => {
            const w = new THREE.Mesh(wheelGeo, tireMat);
            w.position.set(wx, wy, wz);
            w.castShadow = true;
            const rim = new THREE.Mesh(rimGeo, chromeMat);
            rim.position.set(wx, wy, wz);
            car.add(w, rim);
            wheels.push(w, rim);
        });

        // Emissive Headlights & Taillights
        const headMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
        const tailMat = new THREE.MeshBasicMaterial({ color: 0xff1e1e });
        const hlL = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.08), headMat);
        hlL.position.set(0.7, 0.68, 2.34);
        const hlR = hlL.clone();
        hlR.position.x = -0.7;

        const tlL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.08), tailMat);
        tlL.position.set(0.7, 0.72, -2.34);
        const tlR = tlL.clone();
        tlR.position.x = -0.7;
        car.add(hlL, hlR, tlL, tlR);

        if (isPolice) {
            const barRed = new THREE.Mesh(
                new THREE.BoxGeometry(0.55, 0.14, 0.24),
                new THREE.MeshBasicMaterial({ color: 0xff1122 })
            );
            barRed.position.set(-0.3, 1.62, -0.1);

            const barBlue = new THREE.Mesh(
                new THREE.BoxGeometry(0.55, 0.14, 0.24),
                new THREE.MeshBasicMaterial({ color: 0x1166ff })
            );
            barBlue.position.set(0.3, 1.62, -0.1);
            car.add(barRed, barBlue);

            const redLight = new THREE.PointLight(0xff1122, 18, 16, 1.6);
            redLight.position.set(-0.3, 1.9, -0.1);
            const blueLight = new THREE.PointLight(0x1166ff, 18, 16, 1.6);
            blueLight.position.set(0.3, 1.9, -0.1);
            car.add(redLight, blueLight);
            this.sirenLights.push({ redLight, blueLight, phase: 0 });
        }

        parentGroup.add(car);
        // Add circular collision approximation for fighter navigation
        this.bounds.obstacles.push({ x, z, radius: 2.35, name: isPolice ? 'LSPD Cruiser' : 'Muscle Car' });

        const carObj = {
            group: car,
            wheels,
            isPolice: !!isPolice,
            speed: 0,
            steer: 0,
            isPlayerDriven: false,
            aiLoop: null,
            aiIdx: 0
        };
        this.vehicles.push(carObj);
        return carObj;
    }

    buildStreetProps() {
        // Burning Trash Barrels at arena corners casting flickering fire light
        const barrelCoords = [
            [-13.5, 11.5],
            [13.5, 12.0]
        ];
        const barrelMat = new THREE.MeshStandardMaterial({
            color: 0x3b2f2f,
            roughness: 0.75,
            metalness: 0.6
        });
        const fireCoreMat = new THREE.MeshBasicMaterial({ color: 0xff6b00 });

        barrelCoords.forEach(([bx, bz]) => {
            const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.15, 14), barrelMat);
            barrel.position.set(bx, 0.575, bz);
            barrel.castShadow = true;
            this.scene.add(barrel);
            loadBlenderGLB('./assets/oil_barrel.glb?v=65').then((scene) => {
                if (!scene) return;
                const barrelModel = scene.clone();
                barrelModel.position.set(bx, 0, bz);
                barrelModel.traverse((obj) => {
                    if (obj.isMesh) {
                        obj.castShadow = true;
                        obj.receiveShadow = true;
                    }
                });
                this.scene.remove(barrel);
                this.scene.add(barrelModel);
            });

            const flame = new THREE.Mesh(new THREE.ConeGeometry(0.36, 0.75, 7), fireCoreMat);
            flame.position.set(bx, 1.32, bz);
            this.scene.add(flame);

            const fireLight = new THREE.PointLight(0xff5500, 22, 13, 1.7);
            fireLight.position.set(bx, 1.65, bz);
            this.scene.add(fireLight);

            this.fireLights.push({ light: fireLight, mesh: flame, baseIntensity: 22 });
            this.bounds.obstacles.push({ x: bx, z: bz, radius: 0.65, isHazard: true });
        });

        // Initial street weapons waiting to be picked up
        this.spawnWeaponPickup('bat', new THREE.Vector3(-4.5, 0, -3.5), 14);
        this.spawnWeaponPickup('pipe', new THREE.Vector3(5.5, 0, 3.5), 14);
        this.spawnWeaponPickup('knife', new THREE.Vector3(0, 0, -7.5), 12);
    }

    spawnWeaponPickup(type, position, durability = 12) {
        const group = new THREE.Group();
        group.position.set(position.x, 0.25, position.z);

        // Glowing ground ring so player spots street weapons clearly
        const ringColor = type === 'knife' ? 0xef4444 : (type === 'pipe' ? 0x38bdf8 : 0xf59e0b);
        const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.38, 0.48, 24),
            new THREE.MeshBasicMaterial({ color: ringColor, side: THREE.DoubleSide })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = -0.22;
        group.add(ring);

        let weaponMesh;
        if (type === 'bat') {
            weaponMesh = new THREE.Mesh(
                new THREE.CylinderGeometry(0.04, 0.02, 0.9, 10),
                new THREE.MeshStandardMaterial({ color: 0xa16207, roughness: 0.4 })
            );
        } else if (type === 'pipe') {
            weaponMesh = new THREE.Mesh(
                new THREE.CylinderGeometry(0.028, 0.028, 0.85, 10),
                new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.25, metalness: 0.9 })
            );
        } else {
            weaponMesh = new THREE.Mesh(
                new THREE.ConeGeometry(0.035, 0.38, 4),
                new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.15, metalness: 0.95 })
            );
        }
        weaponMesh.rotation.z = Math.PI / 3;
        group.add(weaponMesh);

        this.scene.add(group);
        this.groundPickups.push({
            kind: 'weapon',
            type,
            durability,
            position: group.position,
            mesh: group
        });
    }

    spawnCashOrHealthPickup(kind, position) {
        const group = new THREE.Group();
        group.position.set(position.x, 0.28, position.z);

        if (kind === 'cash') {
            const bill = new THREE.Mesh(
                new THREE.BoxGeometry(0.36, 0.12, 0.2),
                new THREE.MeshStandardMaterial({
                    color: 0x22c55e,
                    emissive: 0x14532d,
                    roughness: 0.5
                })
            );
            group.add(bill);
        } else if (kind === 'health') {
            const kit = new THREE.Mesh(
                new THREE.BoxGeometry(0.38, 0.26, 0.28),
                new THREE.MeshStandardMaterial({
                    color: 0xef4444,
                    emissive: 0x7f1d1d,
                    roughness: 0.35
                })
            );
            group.add(kit);
        }

        this.scene.add(group);
        this.groundPickups.push({
            kind,
            position: group.position,
            mesh: group
        });
    }

    addBloodDecal(position, scaleMult = 1.0) {
        // High-visibility glossy wet blood pool on dark asphalt
        const bloodTex = this.textures.bloodDecal;
        const mat = new THREE.MeshStandardMaterial({
            map: bloodTex.map || bloodTex,
            normalMap: bloodTex.normalMap || null,
            normalScale: new THREE.Vector2(0.85, 0.85),
            emissive: 0x450408,
            emissiveMap: bloodTex.map || bloodTex,
            emissiveIntensity: 0.45,
            transparent: true,
            opacity: 0.96,
            roughness: 0.12,
            metalness: 0.05,
            envMapIntensity: 0.85,
            depthWrite: false
        });
        const targetSize = (1.65 + Math.random() * 0.95) * scaleMult;
        const decal = new THREE.Mesh(new THREE.PlaneGeometry(targetSize, targetSize), mat);
        decal.rotation.x = -Math.PI / 2;
        decal.rotation.z = Math.random() * Math.PI * 2;
        decal.position.set(
            position.x + (Math.random() - 0.5) * 0.18,
            0.025 + this.bloodDecals.length * 0.0004,
            position.z + (Math.random() - 0.5) * 0.18
        );
        decal.renderOrder = 5;
        // Start small and spread organically on the wet asphalt
        decal.scale.setScalar(0.18);
        decal.userData.targetScale = 1.0;

        this.scene.add(decal);
        this.bloodDecals.push(decal);

        if (this.bloodDecals.length > 65) {
            const oldest = this.bloodDecals.shift();
            this.scene.remove(oldest);
        }
    }

    buildRain() {
        const count = 900;
        const geo = new THREE.BufferGeometry();
        const positions = new Float32Array(count * 3);
        for (let i = 0; i < count; i++) {
            positions[i * 3] = (Math.random() - 0.5) * 38;
            positions[i * 3 + 1] = Math.random() * 18;
            positions[i * 3 + 2] = (Math.random() - 0.5) * 38;
        }
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const mat = new THREE.PointsMaterial({
            color: 0x93c5fd,
            size: 0.09,
            transparent: true,
            opacity: 0.38
        });
        this.rainSystem = new THREE.Points(geo, mat);
        this.scene.add(this.rainSystem);
    }

    update(dt, time) {
        // Police siren alternation
        for (const s of this.sirenLights) {
            s.phase += dt * 9.5;
            const redOn = Math.sin(s.phase) > 0;
            s.redLight.intensity = redOn ? 28 : 2;
            s.blueLight.intensity = redOn ? 2 : 28;
        }

        // Fire barrel flicker
        for (const f of this.fireLights) {
            const flicker = Math.sin(time * 19) * 4 + Math.cos(time * 31) * 3;
            f.light.intensity = f.baseIntensity + flicker;
            f.mesh.scale.y = 0.9 + Math.sin(time * 23) * 0.18;
            f.mesh.rotation.y += dt * 4;
        }

        // Rotate ground pickups
        for (const p of this.groundPickups) {
            p.mesh.rotation.y += dt * 2.2;
        }

        // Smoothly expand fresh blood pools on wet asphalt
        for (const decal of this.bloodDecals) {
            if (decal.scale.x < (decal.userData.targetScale || 1.0)) {
                const next = Math.min(decal.userData.targetScale || 1.0, decal.scale.x + dt * 1.9);
                decal.scale.setScalar(next);
            }
        }

        // Rain drop animation
        if (this.rainSystem && this.rainSystem.visible) {
            const pos = this.rainSystem.geometry.attributes.position;
            for (let i = 0; i < pos.count; i++) {
                let y = pos.getY(i) - dt * 16.5;
                if (y < 0) y = 18;
                pos.setY(i, y);
            }
            pos.needsUpdate = true;
        }

        // Cannon barrel recoil recovery
        if (this.cannonBarrel && this.cannonRecoil > 0) {
            this.cannonRecoil = Math.max(0, this.cannonRecoil - dt * 1.6);
            this.cannonBarrel.position.z = -this.cannonRecoil;
        }

        // AI Traffic Cars cruising Open World avenues
        if (this.isOpenWorld) {
            for (const v of this.vehicles) {
                if (v.isPlayerDriven || !v.aiLoop || v.aiLoop.length === 0) continue;
                const wp = v.aiLoop[v.aiIdx % v.aiLoop.length];
                const dx = wp[0] - v.group.position.x;
                const dz = wp[1] - v.group.position.z;
                const dist = Math.hypot(dx, dz);
                if (dist < 2.2) {
                    v.aiIdx = (v.aiIdx + 1) % v.aiLoop.length;
                    continue;
                }
                const targetYaw = Math.atan2(dx, dz);
                let diff = targetYaw - v.group.rotation.y;
                while (diff > Math.PI) diff -= Math.PI * 2;
                while (diff < -Math.PI) diff += Math.PI * 2;
                v.group.rotation.y += diff * Math.min(1, dt * 4.5);
                const trafficSpd = 9.5;
                v.group.position.x += Math.sin(v.group.rotation.y) * trafficSpd * dt;
                v.group.position.z += Math.cos(v.group.rotation.y) * trafficSpd * dt;
                for (const w of v.wheels) w.rotation.x += trafficSpd * dt * 1.4;
            }
        }
    }
}
