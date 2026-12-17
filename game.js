import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const UnityHDRPGradeShader = {
    uniforms: {
        tDiffuse: { value: null },
        aberration: { value: 0.0008 },
        vignette: { value: 0.22 },
        time: { value: 0.0 }
    },
    vertexShader: `
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
    `,
    fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float aberration;
        uniform float vignette;
        uniform float time;
        varying vec2 vUv;

        float rand(vec2 co) {
            return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
        }

        void main() {
            vec2 dir = vUv - vec2(0.5);
            float dist = length(dir);
            vec2 offset = dir * aberration;

            float r = texture2D(tDiffuse, vUv + offset).r;
            float g = texture2D(tDiffuse, vUv).g;
            float b = texture2D(tDiffuse, vUv - offset).b;
            vec3 col = vec3(r, g, b);

            // Photorealistic Filmic S-Curve & Shadow/Highlight Split-Toning
            col *= 1.16;
            col = mix(col, col * col * (3.0 - 2.0 * clamp(col, 0.0, 1.0)), 0.28);
            float luma = dot(col, vec3(0.299, 0.587, 0.114));
            vec3 shadowTint = vec3(0.94, 0.99, 1.08);
            vec3 highTint = vec3(1.07, 1.02, 0.94);
            col *= mix(shadowTint, highTint, smoothstep(0.08, 0.85, luma));

            // Subtle cinematic film grain (removes dark gradient banding)
            float grain = (rand(vUv + fract(time)) - 0.5) * 0.018;
            col += grain;

            // Cinematic outer edge vignette
            col *= 1.0 - smoothstep(0.52, 1.15, dist) * vignette;
            gl_FragColor = vec4(max(col, 0.0), 1.0);
        }
    `
};

import { ProceduralTextures } from './textures.js';
import { Fighter } from './fighter.js?v=58';
import { LosSantosWorld } from './world.js?v=66';
import { SoundEngine } from './audio.js';

class GTAStreetBrawlerGame {
    constructor() {
        this.container = document.getElementById('game-container');
        this.sound = new SoundEngine();

        // Core Three.js Scene, Camera & Renderer
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x050811);
        this.scene.fog = new THREE.FogExp2(0x070b14, 0.017);

        this.camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.15, 160);

        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            powerPreference: 'high-performance'
        });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.42;
        this.container.appendChild(this.renderer.domElement);

        // Post-Processing Composer (UnrealBloom for neon signs, police sirens, streetlights & sparks)
        this.composer = new EffectComposer(this.renderer);
        this.renderPass = new RenderPass(this.scene, this.camera);
        this.composer.addPass(this.renderPass);

        this.bloomPass = new UnrealBloomPass(
            new THREE.Vector2(window.innerWidth, window.innerHeight),
            0.44, // strength
            0.55, // smooth atmospheric radius
            0.72  // threshold
        );
        this.composer.addPass(this.bloomPass);

        this.hdrpPass = new ShaderPass(UnityHDRPGradeShader);
        this.composer.addPass(this.hdrpPass);

        const pr = this.renderer.getPixelRatio();
        this.smaaPass = new SMAAPass(window.innerWidth * pr, window.innerHeight * pr);
        this.composer.addPass(this.smaaPass);

        this.outputPass = new OutputPass();
        this.composer.addPass(this.outputPass);

        // Generate High-Resolution PBR Textures & HDR-style Night Environment Map
        this.envMap = ProceduralTextures.createEnvMap(this.renderer);
        this.scene.environment = this.envMap;

        this.textures = {
            asphalt: ProceduralTextures.createWetAsphaltPBR(),
            brick: ProceduralTextures.createBrickWallPBR(),
            bloodDecal: ProceduralTextures.createBloodDecalTexture(),
            clothNormal: ProceduralTextures.createClothNormalMap()
        };

        // Maximize anisotropic filtering for razor-sharp street & wall textures at grazing angles
        const maxAniso = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
        for (const tex of [
            this.textures.asphalt.map,
            this.textures.asphalt.normalMap,
            this.textures.asphalt.roughnessMap,
            this.textures.brick.map,
            this.textures.brick.normalMap,
            this.textures.brick.emissiveMap
        ]) {
            if (tex) tex.anisotropy = maxAniso;
        }

        // Build Los Santos Night Street Arena
        this.world = new LosSantosWorld(this.scene, this.textures);

        // Game State
        this.isRunning = false;
        this.isGameOver = false;
        this.clock = new THREE.Clock();
        this.elapsedTime = 0;

        // Time Dilation & Aiming Scope State
        this.timeScale = 1.0;
        this.hitStopTimer = 0;
        this.rageActive = false;
        this.rageCharge = 35; // 0 to 100
        this.isAimingScope = false; // Sniper / Slow-mo aim mode
        this.aimRaycaster = new THREE.Raycaster();

        // Wave, Wall Defense, Shop & Score Stats
        this.wallMaxHp = 300;
        this.wallHp = 300;
        this.wave = 1;
        this.bestWave = parseInt(localStorage.getItem('gta_brawler_best_wave') || '1', 10) || 1;
        this.kills = 0;
        this.cash = parseInt(localStorage.getItem('gta_brawler_coins') || '0', 10) || 0;
        this.isShopOpen = false;
        this.hasBouncingHit = localStorage.getItem('gta_brawler_bounce') === 'true';
        this.hasStunHit = localStorage.getItem('gta_brawler_stun') === 'true';
        this.hasArmor = localStorage.getItem('gta_brawler_armor') === 'true';
        this.activeAbilities = [];
        try {
            const savedList = JSON.parse(localStorage.getItem('gta_brawler_active_abilities') || 'null');
            if (Array.isArray(savedList)) {
                this.activeAbilities = savedList.filter(a =>
                    (a === 'bounce' && this.hasBouncingHit) || (a === 'stun' && this.hasStunHit)
                );
            }
        } catch (_) {}
        if (this.activeAbilities.length === 0) {
            const savedAbility = localStorage.getItem('gta_brawler_active_ability');
            if (savedAbility === 'bounce' && this.hasBouncingHit) this.activeAbilities = ['bounce'];
            else if (savedAbility === 'stun' && this.hasStunHit) this.activeAbilities = ['stun'];
            else if (this.hasBouncingHit) this.activeAbilities = ['bounce'];
            else if (this.hasStunHit) this.activeAbilities = ['stun'];
        }
        const maxAb = this.hasArmor ? 2 : 1;
        if (this.activeAbilities.length > maxAb) {
            this.activeAbilities = this.activeAbilities.slice(-maxAb);
        }
        this.hasDoubleRifle = localStorage.getItem('gta_brawler_double_rifle') === 'true';
        this.hasGuidedRifle = localStorage.getItem('gta_brawler_guided_rifle') === 'true';
        this.hasCannon = localStorage.getItem('gta_brawler_cannon') === 'true';
        this.isCannonEquipped = this.hasCannon && localStorage.getItem('gta_brawler_cannon_equipped') !== 'false';
        this.cannonTimer = 0;
        this.gameMode = 'waves'; // 'waves' | 'duel' | 'openworld'
        this.duelBoss = null;
        this.drivingCar = null;
        this.isBlockHeld = false;
        this.hasPistolOut = false;
        this.jewelryClerk = null;
        this.jewelryThreatTimer = 0;
        this.jewelryResetTimer = 0;
        this.combo = 0;
        this.maxCombo = 0;
        this.comboTimer = 0;
        this.wantedLevel = 1;
        this.waveTransitionTimer = 0;

        // Entities
        this.player = null;
        this.enemies = [];
        this.corpses = [];
        this.particles = [];
        this.lockedTarget = null;

        // Third-Person GTA Camera Rig
        this.camYaw = 0;
        this.camPitch = 0.24;
        this.camModeIndex = 0; // 0: GTA Action Close, 1: GTA Mid Combat, 2: Wide Street View
        this.camModes = [
            { dist: 3.85, height: 1.55, shoulder: 0.55, fov: 56 },
            { dist: 5.15, height: 1.95, shoulder: 0.35, fov: 60 },
            { dist: 7.0, height: 2.85, shoulder: 0.0, fov: 64 }
        ];
        this.camShake = 0;
        this.currentCamPos = new THREE.Vector3(0, 3, -5);
        this.currentCamLook = new THREE.Vector3(0, 1.3, 0);

        // Input State
        this.keys = {};
        this.isPointerLocked = false;
        this.bloodMode = 'brutal';

        // Radar Canvas (optional)
        this.radarCanvas = document.getElementById('radar-canvas');
        this.radarCtx = this.radarCanvas ? this.radarCanvas.getContext('2d') : null;

        this.setupPlayer();
        this.applyModeUI();
        this.bindEvents();
        this.spawnWave(1);

        // Start main render loop immediately so 3D city background is live behind menu
        this.animate();
    }

    setupPlayer() {
        if (this.player) {
            this.player.destroy();
        }
        const isDuel = this.gameMode === 'duel';
        const isOpen = this.gameMode === 'openworld';
        this.player = new Fighter(this.scene, {
            isPlayer: true,
            name: isOpen ? 'LOS SANTOS FREE-ROAM' : (isDuel ? 'STREET FIGHTER (YOU)' : 'FRANKLIN / WALL SNIPER'),
            x: 0,
            y: (isDuel || isOpen) ? 0 : 3.2,
            z: isOpen ? 6.0 : (isDuel ? 4.5 : 11.0),
            rotY: Math.PI,
            maxHp: isDuel ? 500 : (isOpen ? 300 : 150),
            maxStamina: (isDuel || isOpen) ? 120 : 100,
            speed: isOpen ? 6.5 : (isDuel ? 6.4 : 6.0),
            skinColor: 0x8d5524,
            topColor: 0x14171f,
            pantsColor: 0x1e293b,
            accentColor: 0xd97706,
            initialWeapon: (isDuel || isOpen) ? null : 'rifle'
        }, this.textures.clothNormal);
    }

    applyModeUI() {
        const isDuel = this.gameMode === 'duel';
        const isOpen = this.gameMode === 'openworld';
        const isMeleeMode = isDuel || isOpen;
        document.getElementById('duel-hud')?.classList.toggle('hidden', !isDuel);
        document.getElementById('duel-action-buttons')?.classList.toggle('hidden', !isMeleeMode);
        document.getElementById('btn-openworld-car')?.classList.toggle('hidden', !isOpen);
        document.getElementById('btn-openworld-gun')?.classList.toggle('hidden', !isOpen);
        document.getElementById('openworld-crosshair')?.classList.toggle('hidden', !(isOpen && this.hasPistolOut && !this.drivingCar));
        document.getElementById('heist-status-hud')?.classList.add('hidden');
        document.getElementById('radar-wrap')?.classList.toggle('hidden', !isOpen);
        if (!isOpen) {
            document.getElementById('car-prompt')?.classList.add('hidden');
            document.getElementById('car-speed-hud')?.classList.add('hidden');
        }
        document.getElementById('action-buttons')?.classList.toggle('hidden', isMeleeMode);
        document.getElementById('wave-badge')?.classList.toggle('hidden', isMeleeMode);
        document.getElementById('best-wave-badge')?.classList.toggle('hidden', isMeleeMode);
        document.getElementById('weapon-hud')?.classList.toggle('hidden', isMeleeMode);
        document.getElementById('wanted-stars')?.classList.toggle('hidden', isDuel);
        if (this.world) {
            this.world.setOpenWorldMode(isOpen);
            this.world.setCannonVisible(!isMeleeMode && this.hasCannon && this.isCannonEquipped);
        }
    }

    switchGameMode(mode) {
        if (this.drivingCar) {
            this.drivingCar.isPlayerDriven = false;
            this.drivingCar = null;
        }
        this.gameMode = (mode === 'duel' || mode === 'openworld') ? mode : 'waves';
        document.getElementById('mode-waves-btn')?.classList.toggle('active', this.gameMode === 'waves');
        document.getElementById('mode-duel-btn')?.classList.toggle('active', this.gameMode === 'duel');
        document.getElementById('mode-openworld-btn')?.classList.toggle('active', this.gameMode === 'openworld');
        for (const e of this.enemies) e.destroy();
        for (const c of this.corpses) c.destroy();
        if (this.jewelryClerk) { this.jewelryClerk.destroy(); this.jewelryClerk = null; }
        this.enemies = [];
        this.corpses = [];
        this.duelBoss = null;
        this.lockedTarget = null;
        this.hasPistolOut = false;
        this.jewelryThreatTimer = 0;
        this.jewelryResetTimer = 0;
        this.world.setJewelryRobbedVisual(false);
        this.setupPlayer();
        this.applyModeUI();
        if (this.gameMode === 'duel') {
            this.spawnDuelOpponent();
        } else if (this.gameMode === 'openworld') {
            this.spawnJewelryClerk();
        } else if (this.gameMode === 'waves') {
            this.spawnWave(1);
        }
        this.updateHUD();
    }

    spawnOpenWorldNPCs(targetCount = 12) {
        const spots = [
            [-6, -12], [8, -28], [-42, -8], [44, 10],
            [-12, 42], [14, -44], [-46, 36], [42, -38],
            [-4, -64], [8, 62], [-64, 6], [62, -6]
        ];
        let idx = 0;
        while (this.enemies.length < targetCount) {
            const sp = spots[idx % spots.length];
            const jx = sp[0] + (Math.random() - 0.5) * 6;
            const jz = sp[1] + (Math.random() - 0.5) * 6;
            const cfg = this.createBotArchetype(2, idx, jx, jz);
            const npc = new Fighter(this.scene, cfg, this.textures.clothNormal);
            this.enemies.push(npc);
            idx++;
        }
    }

    spawnDuelOpponent() {
        const boss = new Fighter(this.scene, {
            name: 'אלוף הרחוב (1v1 BOSS)',
            archetype: 'enforcer',
            x: 0,
            y: 0,
            z: -4.5,
            rotY: 0,
            scale: 1.12,
            maxHp: 625,
            maxStamina: 120,
            speed: 5.0,
            damageMult: 1.25,
            skinColor: 0xa16236,
            topColor: 0x7f1d1d,
            pantsColor: 0x18181b,
            accentColor: 0xf59e0b
        }, this.textures.clothNormal);
        this.enemies.push(boss);
        this.duelBoss = boss;
        const ann = document.getElementById('wave-announcement');
        const title = document.getElementById('wave-ann-title');
        const sub = document.getElementById('wave-ann-sub');
        if (ann && title && sub) {
            title.textContent = '1 ON 1 DUEL';
            sub.textContent = 'בוקס • בעיטה • דאש • התגוננות';
            ann.classList.remove('hidden');
            setTimeout(() => ann.classList.add('hidden'), 2400);
        }
    }

    spawnWave(waveNum) {
        this.wave = waveNum;
        if (this.wave > this.bestWave) {
            this.bestWave = this.wave;
            try { localStorage.setItem('gta_brawler_best_wave', String(this.bestWave)); } catch (_) {}
        }
        this.wantedLevel = Math.min(5, Math.ceil(waveNum / 1.5));
        this.updateWantedStars();

        // Announce wave on HUD
        const ann = document.getElementById('wave-announcement');
        const title = document.getElementById('wave-ann-title');
        const sub = document.getElementById('wave-ann-sub');
        const subtitles = [
            'CHAMBERLAIN HILLS STREET BRAWLERS',
            'DAVIS ALLEY KNIFE & BAT GANG',
            'VAGOS ENFORCERS & HEAVY BRUISERS',
            'LSPD TACTICAL RIOT SQUAD',
            'MAXIMUM WANTED: NO SURVIVORS'
        ];
        title.textContent = `WAVE ${waveNum}`;
        sub.textContent = subtitles[Math.min(subtitles.length - 1, waveNum - 1)];
        ann.classList.remove('hidden');
        setTimeout(() => ann.classList.add('hidden'), 2800);

        // Calculate enemy composition for this wave
        const totalBots = Math.min(10, 2 + waveNum);
        const spawnPoints = [
            [-13, -13], [13, -13], [0, -15],
            [-14, -4], [14, -4], [-7, -9], [7, -9]
        ];

        for (let i = 0; i < totalBots; i++) {
            const sp = spawnPoints[i % spawnPoints.length];
            const jitterX = sp[0] + (Math.random() - 0.5) * 3;
            const jitterZ = sp[1] + (Math.random() - 0.5) * 3;

            const botConfig = this.createBotArchetype(waveNum, i, jitterX, jitterZ);
            // +12% enemy HP per wave, +7% enemy movement speed per wave
            const hpWaveMult = Math.pow(1.12, waveNum - 1);
            const speedWaveMult = Math.pow(1.07, waveNum - 1);
            botConfig.maxHp = Math.round(botConfig.maxHp * hpWaveMult);
            botConfig.speed = botConfig.speed * speedWaveMult;
            const enemy = new Fighter(this.scene, botConfig, this.textures.clothNormal);
            enemy.wallSlotX = ((i + 0.5) / totalBots - 0.5) * 11.0 + (Math.random() - 0.5) * 1.2;
            this.enemies.push(enemy);
        }

        // Spawn fresh street weapon or health pickup every wave
        if (waveNum > 1) {
            const weaponTypes = ['bat', 'pipe', 'knife'];
            const wType = weaponTypes[waveNum % weaponTypes.length];
            this.world.spawnWeaponPickup(
                wType,
                new THREE.Vector3((Math.random() - 0.5) * 12, 0, (Math.random() - 0.5) * 10),
                14
            );
            this.world.spawnCashOrHealthPickup(
                'health',
                new THREE.Vector3((Math.random() - 0.5) * 10, 0, (Math.random() - 0.5) * 10)
            );
        }

        this.updateHUD();
    }

    createBotArchetype(waveNum, index, x, z) {
        const skins = [0xd2996c, 0x8d5524, 0xe0ac69, 0x5c3818, 0xc68642];
        const skinColor = skins[index % skins.length];

        // Archetype progression
        if (waveNum >= 4 && index % 4 === 0) {
            return {
                name: 'LSPD SWAT ENFORCER',
                archetype: 'swat',
                x, z,
                scale: 1.06,
                maxHp: 145,
                speed: 5.2,
                damageMult: 1.25,
                skinColor,
                topColor: 0x0f172a,
                pantsColor: 0x1e293b,
                accentColor: 0x38bdf8,
                initialWeapon: 'pipe'
            };
        }
        if (waveNum >= 2 && index % 3 === 1) {
            return {
                name: 'HEAVY BRUISER TANK',
                archetype: 'tank',
                x, z,
                scale: 1.16,
                maxHp: 165,
                speed: 4.1,
                damageMult: 1.35,
                skinColor,
                topColor: 0x3f3f46,
                pantsColor: 0x18181b,
                accentColor: 0xf59e0b
            };
        }
        if (waveNum >= 2 && index % 3 === 2) {
            const w = Math.random() < 0.55 ? 'bat' : 'knife';
            return {
                name: w === 'knife' ? 'CARTEL BLADE RUNNER' : 'BALLAS BAT SLUGGER',
                archetype: 'weapon',
                x, z,
                scale: 1.0,
                maxHp: 95,
                speed: 5.5,
                damageMult: 1.15,
                skinColor,
                topColor: w === 'knife' ? 0x7f1d1d : 0x581c87,
                pantsColor: 0x27272a,
                accentColor: 0xef4444,
                initialWeapon: w
            };
        }

        // Standard aggressive street brawler / rusher
        const hoodieColors = [0x7f1d1d, 0x14532d, 0x78350f, 0x312e81, 0x374151];
        return {
            name: index % 2 === 0 ? 'DAVIS STREET BRAWLER' : 'SOUTHSIDE RUSHER',
            archetype: index % 2 === 0 ? 'brawler' : 'rusher',
            x, z,
            scale: 1.0,
            maxHp: 85,
            speed: index % 2 === 0 ? 4.9 : 5.7,
            damageMult: 1.0 + waveNum * 0.05,
            skinColor,
            topColor: hoodieColors[index % hoodieColors.length],
            pantsColor: 0x1f242d,
            accentColor: 0xeab308
        };
    }

    bindEvents() {
        window.addEventListener('resize', () => {
            this.camera.aspect = window.innerWidth / window.innerHeight;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(window.innerWidth, window.innerHeight);
            this.composer.setSize(window.innerWidth, window.innerHeight);
        });

        window.addEventListener('keydown', (e) => {
            this.keys[e.code] = true;
            if (!this.isRunning || this.isGameOver) return;

            if (e.code === 'KeyQ' && !e.repeat) {
                if (this.gameMode === 'waves') this.toggleScopeAim();
                else if (this.gameMode === 'openworld') this.togglePistol();
            } else if (e.code === 'Digit1' && !e.repeat) {
                if (this.gameMode === 'openworld') this.togglePistol();
            } else if (e.code === 'KeyE' || e.code === 'KeyK') {
                this.triggerPlayerHeavyAttack();
            } else if (e.code === 'KeyJ') {
                this.triggerPlayerLightCombo();
            } else if (e.code === 'KeyL') {
                this.triggerPlayerDash();
            } else if (e.code === 'KeyF' && !e.repeat) {
                if (this.gameMode === 'openworld') {
                    this.toggleEnterExitCar();
                } else {
                    this.triggerPlayerGrapple();
                }
            } else if (e.code === 'KeyG') {
                this.tryPickupNearbyWeapon();
            } else if (e.code === 'KeyR') {
                this.toggleTrevorRage();
            } else if (e.code === 'KeyB' && !e.repeat) {
                this.toggleShop();
            } else if (e.code === 'KeyV') {
                this.cycleCameraMode();
            } else if (e.code === 'Space') {
                // If moving with WASD while tapping Space, perform directional dodge roll/step
                const moveVec = this.getPlayerMoveInputVector();
                if (moveVec.lengthSq() > 0.1) {
                    if (this.player.startDodge(moveVec)) {
                        this.sound.playWhoosh(1.25);
                    }
                } else {
                    this.player.startBlock();
                }
            }
        });

        window.addEventListener('keyup', (e) => {
            this.keys[e.code] = false;
            if (e.code === 'Space' && this.player && this.player.state === 'block') {
                this.player.state = 'idle';
            }
        });

        window.addEventListener('mousemove', (e) => {
            if (!this.isRunning || this.isGameOver) return;
            if (this.isPointerLocked || e.buttons === 1 || this.isAimingScope) {
                const sens = this.isAimingScope ? 0.0020 : 0.0028;
                this.camYaw -= e.movementX * sens;
                this.camPitch = THREE.MathUtils.clamp(
                    this.camPitch + e.movementY * sens * 0.85,
                    -0.45,
                    1.48 // Steep downward aim to snipe bots directly below the wall
                );
            }
        });

        window.addEventListener('mousedown', (e) => {
            if (!this.isRunning || this.isGameOver) return;
            // Ignore clicks on UI buttons
            if (e.target.tagName === 'BUTTON' || e.target.tagName === 'SELECT') return;

            if (!this.isPointerLocked && this.renderer.domElement.requestPointerLock) {
                try {
                    const p = this.renderer.domElement.requestPointerLock();
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } catch (_) {}
            }

            if (this.gameMode === 'duel' || this.gameMode === 'openworld') {
                if (this.drivingCar) return;
                if ((e.buttons & 3) === 3) {
                    // Left + Right click together = Dash
                    e.preventDefault();
                    this.triggerPlayerDash();
                    return;
                }
                if (e.button === 1) {
                    // Scroll wheel click = Kick
                    e.preventDefault();
                    this.triggerPlayerHeavyAttack();
                    return;
                }
            }

            if (e.button === 0) {
                this.triggerPlayerLightCombo();
            } else if (e.button === 2) {
                if (this.gameMode === 'duel' || this.gameMode === 'openworld') {
                    this.isBlockHeld = true;
                    if (this.player) this.player.startBlock();
                } else {
                    this.toggleScopeAim(); // Right click toggles scope slow-mo
                }
            }
        });

        window.addEventListener('mouseup', (e) => {
            if (e.button === 2 && (this.gameMode === 'duel' || this.gameMode === 'openworld')) {
                this.isBlockHeld = false;
                if (this.player && this.player.state === 'block') {
                    this.player.state = 'idle';
                }
            }
        });

        window.addEventListener('contextmenu', (e) => e.preventDefault());

        document.addEventListener('pointerlockchange', () => {
            this.isPointerLocked = document.pointerLockElement === this.renderer.domElement;
        });

        // Start & Restart UI buttons
        const startBtn = document.getElementById('btn-start-game');
        const handleStart = (e) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            try { this.sound.init(); } catch (_) {}

            const qualityEl = document.getElementById('graphics-quality');
            const quality = qualityEl ? qualityEl.value : 'high';
            const bloodEl = document.getElementById('blood-setting');
            this.bloodMode = bloodEl ? bloodEl.value : 'brutal';
            this.bloomPass.enabled = quality === 'ultra';
            if (this.world.rainSystem) {
                this.world.rainSystem.visible = quality === 'ultra';
            }

            const overlay = document.getElementById('start-overlay');
            if (overlay) {
                overlay.classList.add('hidden');
                overlay.style.display = 'none'; // Guarantee removal on mobile
            }
            this.isRunning = true;

            // Only attempt pointer lock on desktop, safely ignored on mobile
            if (this.renderer && this.renderer.domElement && this.renderer.domElement.requestPointerLock) {
                try {
                    const p = this.renderer.domElement.requestPointerLock();
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } catch (_) {}
            }
        };

        if (startBtn) {
            startBtn.addEventListener('click', handleStart);
            startBtn.addEventListener('touchstart', handleStart, { passive: false });
        }

        const restartBtn = document.getElementById('btn-restart');
        const handleRestart = (e) => {
            if (e) {
                e.preventDefault();
                e.stopPropagation();
            }
            this.restartGame();
        };
        if (restartBtn) {
            restartBtn.addEventListener('click', handleRestart);
            restartBtn.addEventListener('touchstart', handleRestart, { passive: false });
        }

        // Shop UI Buttons
        const openShopBtn = document.getElementById('btn-open-shop');
        const startShopBtn = document.getElementById('btn-start-shop');
        const gameoverShopBtn = document.getElementById('btn-gameover-shop');
        const closeShopBtn = document.getElementById('btn-close-shop');
        const buyBounceBtn = document.getElementById('btn-buy-bounce');
        const buyStunBtn = document.getElementById('btn-buy-stun');
        const buyDoubleRifleBtn = document.getElementById('btn-buy-double-rifle');
        const buyGuidedRifleBtn = document.getElementById('btn-buy-guided-rifle');
        const buyArmorBtn = document.getElementById('btn-buy-armor');
        const buyCannonBtn = document.getElementById('btn-buy-cannon');
        const tabAbilitiesBtn = document.getElementById('tab-abilities');
        const tabWeaponsBtn = document.getElementById('tab-weapons');
        const tabArmorsBtn = document.getElementById('tab-armors');
        const tabCannonsBtn = document.getElementById('tab-cannons');

        const handleOpenShop = (e) => {
            if (e) { e.preventDefault(); e.stopPropagation(); }
            this.toggleShop(true);
        };
        const handleCloseShop = (e) => {
            if (e) { e.preventDefault(); e.stopPropagation(); }
            this.toggleShop(false);
        };
        const handleBuyBounce = (e) => {
            if (e) { e.preventDefault(); e.stopPropagation(); }
            if (this.hasBouncingHit) {
                this.activateAbility('bounce');
                this.sound.playBlock(true);
                this.updateShopUI();
                return;
            }
            if (this.cash >= 150) {
                this.cash -= 150;
                this.hasBouncingHit = true;
                this.activateAbility('bounce');
                try {
                    localStorage.setItem('gta_brawler_coins', String(this.cash));
                    localStorage.setItem('gta_brawler_bounce', 'true');
                } catch (_) {}
                this.sound.playBlock(true);
                this.updateShopUI();
                this.updateHUD();
            }
        };
        const handleBuyStun = (e) => {
            if (e) { e.preventDefault(); e.stopPropagation(); }
            if (this.hasStunHit) {
                this.activateAbility('stun');
                this.sound.playBlock(true);
                this.updateShopUI();
                return;
            }
            if (this.cash >= 300) {
                this.cash -= 300;
                this.hasStunHit = true;
                this.activateAbility('stun');
                try {
                    localStorage.setItem('gta_brawler_coins', String(this.cash));
                    localStorage.setItem('gta_brawler_stun', 'true');
                } catch (_) {}
                this.sound.playBlock(true);
                this.updateShopUI();
                this.updateHUD();
            }
        };
        const handleBuyDoubleRifle = (e) => {
            if (e) { e.preventDefault(); e.stopPropagation(); }
            if (!this.hasDoubleRifle && this.cash >= 350) {
                this.cash -= 350;
                this.hasDoubleRifle = true;
                try {
                    localStorage.setItem('gta_brawler_coins', String(this.cash));
                    localStorage.setItem('gta_brawler_double_rifle', 'true');
                } catch (_) {}
                this.sound.playBlock(true);
                this.updateShopUI();
                this.updateWeaponHUD();
                this.updateHUD();
            }
        };
        const handleBuyGuidedRifle = (e) => {
            if (e) { e.preventDefault(); e.stopPropagation(); }
            if (!this.hasGuidedRifle && this.cash >= 150) {
                this.cash -= 150;
                this.hasGuidedRifle = true;
                try {
                    localStorage.setItem('gta_brawler_coins', String(this.cash));
                    localStorage.setItem('gta_brawler_guided_rifle', 'true');
                } catch (_) {}
                this.sound.playBlock(true);
                this.updateShopUI();
                this.updateHUD();
            }
        };
        const handleBuyArmor = (e) => {
            if (e) { e.preventDefault(); e.stopPropagation(); }
            if (!this.hasArmor && this.cash >= 300) {
                this.cash -= 300;
                this.hasArmor = true;
                try {
                    localStorage.setItem('gta_brawler_coins', String(this.cash));
                    localStorage.setItem('gta_brawler_armor', 'true');
                } catch (_) {}
                this.sound.playBlock(true);
                this.updateShopUI();
                this.updateHUD();
            }
        };
        const handleBuyCannon = (e) => {
            if (e) { e.preventDefault(); e.stopPropagation(); }
            if (this.hasCannon) {
                this.isCannonEquipped = !this.isCannonEquipped;
                this.world.setCannonVisible(this.isCannonEquipped);
                try {
                    localStorage.setItem('gta_brawler_cannon_equipped', String(this.isCannonEquipped));
                } catch (_) {}
                this.sound.playBlock(true);
                this.updateShopUI();
                return;
            }
            if (this.cash >= 550) {
                this.cash -= 550;
                this.hasCannon = true;
                this.isCannonEquipped = true;
                this.cannonTimer = 0.85; // Fires almost immediately after purchase
                this.world.setCannonVisible(true);
                try {
                    localStorage.setItem('gta_brawler_coins', String(this.cash));
                    localStorage.setItem('gta_brawler_cannon', 'true');
                    localStorage.setItem('gta_brawler_cannon_equipped', 'true');
                } catch (_) {}
                this.sound.playBlock(true);
                this.updateShopUI();
                this.updateHUD();
            }
        };
        const switchShopTab = (tab) => {
            const abPanel = document.getElementById('shop-tab-abilities');
            const wpPanel = document.getElementById('shop-tab-weapons');
            const arPanel = document.getElementById('shop-tab-armors');
            const cnPanel = document.getElementById('shop-tab-cannons');
            abPanel?.classList.toggle('hidden', tab !== 'abilities');
            wpPanel?.classList.toggle('hidden', tab !== 'weapons');
            arPanel?.classList.toggle('hidden', tab !== 'armors');
            cnPanel?.classList.toggle('hidden', tab !== 'cannons');
            tabAbilitiesBtn?.classList.toggle('active', tab === 'abilities');
            tabWeaponsBtn?.classList.toggle('active', tab === 'weapons');
            tabArmorsBtn?.classList.toggle('active', tab === 'armors');
            tabCannonsBtn?.classList.toggle('active', tab === 'cannons');
        };

        for (const btn of [openShopBtn, startShopBtn, gameoverShopBtn]) {
            if (btn) {
                btn.addEventListener('click', handleOpenShop);
                btn.addEventListener('touchstart', handleOpenShop, { passive: false });
            }
        }
        if (closeShopBtn) {
            closeShopBtn.addEventListener('click', handleCloseShop);
            closeShopBtn.addEventListener('touchstart', handleCloseShop, { passive: false });
        }
        if (buyBounceBtn) {
            buyBounceBtn.addEventListener('click', handleBuyBounce);
            buyBounceBtn.addEventListener('touchstart', handleBuyBounce, { passive: false });
        }
        if (buyStunBtn) {
            buyStunBtn.addEventListener('click', handleBuyStun);
            buyStunBtn.addEventListener('touchstart', handleBuyStun, { passive: false });
        }
        if (buyDoubleRifleBtn) {
            buyDoubleRifleBtn.addEventListener('click', handleBuyDoubleRifle);
            buyDoubleRifleBtn.addEventListener('touchstart', handleBuyDoubleRifle, { passive: false });
        }
        if (buyGuidedRifleBtn) {
            buyGuidedRifleBtn.addEventListener('click', handleBuyGuidedRifle);
            buyGuidedRifleBtn.addEventListener('touchstart', handleBuyGuidedRifle, { passive: false });
        }
        if (buyArmorBtn) {
            buyArmorBtn.addEventListener('click', handleBuyArmor);
            buyArmorBtn.addEventListener('touchstart', handleBuyArmor, { passive: false });
        }
        if (buyCannonBtn) {
            buyCannonBtn.addEventListener('click', handleBuyCannon);
            buyCannonBtn.addEventListener('touchstart', handleBuyCannon, { passive: false });
        }
        if (tabAbilitiesBtn) {
            tabAbilitiesBtn.addEventListener('click', () => switchShopTab('abilities'));
            tabAbilitiesBtn.addEventListener('touchstart', (e) => { e.preventDefault(); switchShopTab('abilities'); }, { passive: false });
        }
        if (tabWeaponsBtn) {
            tabWeaponsBtn.addEventListener('click', () => switchShopTab('weapons'));
            tabWeaponsBtn.addEventListener('touchstart', (e) => { e.preventDefault(); switchShopTab('weapons'); }, { passive: false });
        }
        if (tabArmorsBtn) {
            tabArmorsBtn.addEventListener('click', () => switchShopTab('armors'));
            tabArmorsBtn.addEventListener('touchstart', (e) => { e.preventDefault(); switchShopTab('armors'); }, { passive: false });
        }
        const modeWavesBtn = document.getElementById('mode-waves-btn');
        const modeDuelBtn = document.getElementById('mode-duel-btn');
        const modeOpenBtn = document.getElementById('mode-openworld-btn');
        if (modeWavesBtn) modeWavesBtn.addEventListener('click', () => this.switchGameMode('waves'));
        if (modeDuelBtn) modeDuelBtn.addEventListener('click', () => this.switchGameMode('duel'));
        if (modeOpenBtn) modeOpenBtn.addEventListener('click', () => this.switchGameMode('openworld'));

        const openCarBtn = document.getElementById('btn-openworld-car');
        if (openCarBtn) {
            const fn = (e) => { e.preventDefault(); e.stopPropagation(); this.sound.init(); this.toggleEnterExitCar(); };
            openCarBtn.addEventListener('click', fn);
            openCarBtn.addEventListener('touchstart', fn, { passive: false });
        }
        const openGunBtn = document.getElementById('btn-openworld-gun');
        if (openGunBtn) {
            const fn = (e) => { e.preventDefault(); e.stopPropagation(); this.sound.init(); this.togglePistol(); };
            openGunBtn.addEventListener('click', fn);
            openGunBtn.addEventListener('touchstart', fn, { passive: false });
        }

        // 1v1 Action Buttons (Punch, Kick, Dash, Block)
        const duelPunchBtn = document.getElementById('btn-duel-punch');
        const duelKickBtn = document.getElementById('btn-duel-kick');
        const duelDashBtn = document.getElementById('btn-duel-dash');
        const duelBlockBtn = document.getElementById('btn-duel-block');
        if (duelPunchBtn) {
            const fn = (e) => { e.preventDefault(); e.stopPropagation(); this.sound.init(); this.triggerPlayerLightCombo(); };
            duelPunchBtn.addEventListener('click', fn);
            duelPunchBtn.addEventListener('touchstart', fn, { passive: false });
        }
        if (duelKickBtn) {
            const fn = (e) => { e.preventDefault(); e.stopPropagation(); this.sound.init(); this.triggerPlayerHeavyAttack(); };
            duelKickBtn.addEventListener('click', fn);
            duelKickBtn.addEventListener('touchstart', fn, { passive: false });
        }
        if (duelDashBtn) {
            const fn = (e) => { e.preventDefault(); e.stopPropagation(); this.sound.init(); this.triggerPlayerDash(); };
            duelDashBtn.addEventListener('click', fn);
            duelDashBtn.addEventListener('touchstart', fn, { passive: false });
        }
        if (duelBlockBtn) {
            const startBlk = (e) => {
                e.preventDefault(); e.stopPropagation();
                this.sound.init();
                this.isBlockHeld = true;
                if (this.player && this.player.startBlock()) {
                    duelBlockBtn.classList.add('active');
                }
            };
            const endBlk = (e) => {
                e.preventDefault(); e.stopPropagation();
                this.isBlockHeld = false;
                duelBlockBtn.classList.remove('active');
                if (this.player && this.player.state === 'block') {
                    this.player.state = 'idle';
                }
            };
            duelBlockBtn.addEventListener('mousedown', startBlk);
            duelBlockBtn.addEventListener('mouseup', endBlk);
            duelBlockBtn.addEventListener('mouseleave', endBlk);
            duelBlockBtn.addEventListener('touchstart', startBlk, { passive: false });
            duelBlockBtn.addEventListener('touchend', endBlk, { passive: false });
        }
        if (tabCannonsBtn) {
            tabCannonsBtn.addEventListener('click', () => switchShopTab('cannons'));
            tabCannonsBtn.addEventListener('touchstart', (e) => { e.preventDefault(); switchShopTab('cannons'); }, { passive: false });
        }

        // Mobile Touch Joystick and Action Buttons
        this.touchMoveVector = new THREE.Vector2();
        this.initMobileControls();
    }

    initMobileControls() {
        const joyZone = document.getElementById('joystick-zone');
        const stick = document.getElementById('joystick-stick');
        if (!joyZone || !stick) return;

        let touchId = null;
        let startX = 0, startY = 0;
        const maxDist = 45;

        joyZone.addEventListener('touchstart', (e) => {
            if (touchId !== null) return;
            const t = e.changedTouches[0];
            touchId = t.identifier;
            const rect = joyZone.getBoundingClientRect();
            startX = rect.left + rect.width / 2;
            startY = rect.top + rect.height / 2;
        }, { passive: false });

        const moveHandler = (e) => {
            if (touchId === null) return;
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i];
                if (t.identifier === touchId) {
                    let dx = t.clientX - startX;
                    let dy = t.clientY - startY;
                    const dist = Math.sqrt(dx * dx + dy * dy);
                    if (dist > maxDist) {
                        dx = (dx / dist) * maxDist;
                        dy = (dy / dist) * maxDist;
                    }
                    stick.style.transform = `translate(${dx}px, ${dy}px)`;
                    this.touchMoveVector.set(dx / maxDist, dy / maxDist);
                    e.preventDefault();
                    break;
                }
            }
        };

        const endHandler = (e) => {
            if (touchId === null) return;
            for (let i = 0; i < e.changedTouches.length; i++) {
                if (e.changedTouches[i].identifier === touchId) {
                    touchId = null;
                    stick.style.transform = `translate(0px, 0px)`;
                    this.touchMoveVector.set(0, 0);
                    break;
                }
            }
        };

        window.addEventListener('touchmove', moveHandler, { passive: false });
        window.addEventListener('touchend', endHandler);
        window.addEventListener('touchcancel', endHandler);

        // Mobile Action buttons
        const btnStrike = document.getElementById('btn-touch-strike');
        const btnAim = document.getElementById('btn-touch-aim');

        const handleStrike = (e) => {
            if (e) { e.preventDefault(); e.stopPropagation(); }
            this.sound.init();
            if (!this.isRunning) this.isRunning = true;
            this.triggerPlayerLightCombo();
        };

        const handleAim = (e) => {
            if (e) { e.preventDefault(); e.stopPropagation(); }
            this.sound.init();
            this.toggleScopeAim();
        };

        if (btnStrike) {
            btnStrike.addEventListener('touchstart', handleStrike, { passive: false });
            btnStrike.addEventListener('click', handleStrike);
        }
        if (btnAim) {
            btnAim.addEventListener('touchstart', handleAim, { passive: false });
            btnAim.addEventListener('click', handleAim);
        }

        // Touch drag on screen to aim camera/crosshair on mobile
        let camTouchId = null;
        let lastCamX = 0;
        let lastCamY = 0;
        const canvasEl = this.renderer.domElement;

        canvasEl.addEventListener('touchstart', (e) => {
            if (!this.isRunning || this.isGameOver) return;
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i];
                if (camTouchId === null) {
                    camTouchId = t.identifier;
                    lastCamX = t.clientX;
                    lastCamY = t.clientY;
                    break;
                }
            }
        }, { passive: true });

        canvasEl.addEventListener('touchmove', (e) => {
            if (camTouchId === null || !this.isRunning || this.isGameOver) return;
            for (let i = 0; i < e.changedTouches.length; i++) {
                const t = e.changedTouches[i];
                if (t.identifier === camTouchId) {
                    const dx = t.clientX - lastCamX;
                    const dy = t.clientY - lastCamY;
                    lastCamX = t.clientX;
                    lastCamY = t.clientY;
                    const sens = this.isAimingScope ? 0.0022 : 0.0045;
                    this.camYaw -= dx * sens;
                    this.camPitch = THREE.MathUtils.clamp(
                        this.camPitch + dy * sens * 0.8,
                        -0.45,
                        1.48
                    );
                    e.preventDefault();
                    break;
                }
            }
        }, { passive: false });

        const endCamTouch = (e) => {
            if (camTouchId === null) return;
            for (let i = 0; i < e.changedTouches.length; i++) {
                if (e.changedTouches[i].identifier === camTouchId) {
                    camTouchId = null;
                    break;
                }
            }
        };
        canvasEl.addEventListener('touchend', endCamTouch);
        canvasEl.addEventListener('touchcancel', endCamTouch);
    }

    cycleCameraMode() {
        this.camModeIndex = (this.camModeIndex + 1) % this.camModes.length;
        const mode = this.camModes[this.camModeIndex];
        this.camera.fov = mode.fov;
        this.camera.updateProjectionMatrix();
    }

    toggleTrevorRage() {
        if (this.rageActive) {
            this.rageActive = false;
            document.getElementById('adrenaline-overlay').style.opacity = '0';
            document.body.classList.remove('cinematic-active');
            return;
        }
        if (this.gameMode === 'duel') return;
        if (this.rageCharge >= 30) {
            this.rageActive = true;
            document.getElementById('adrenaline-overlay').style.opacity = '1';
            document.body.classList.add('cinematic-active');
            this.spawnFloatingMarker(this.player.position, 'TREVOR RAGE MODE!', 'crit');
            this.sound.playHit('heavy');
        }
    }

    getNearestLivingEnemy(maxDist = 14) {
        let best = null;
        let bestDist = maxDist;
        for (const e of this.enemies) {
            if (e.state === 'dead') continue;
            const d = e.position.distanceTo(this.player.position);
            if (d < bestDist) {
                bestDist = d;
                best = e;
            }
        }
        return best;
    }

    snapPlayerAimToTarget(maxSnapRange = 3.8) {
        const target = this.getNearestLivingEnemy(maxSnapRange);
        if (target) {
            this.lockedTarget = target;
            const dx = target.position.x - this.player.position.x;
            const dz = target.position.z - this.player.position.z;
            this.player.targetRotationY = Math.atan2(dx, dz);
            this.player.rotationY = this.player.targetRotationY;
            this.player.root.rotation.y = this.player.rotationY;
        }
    }

    toggleScopeAim() {
        this.isAimingScope = !this.isAimingScope;
        const scopeEl = document.getElementById('scope-overlay');
        const aimBtn = document.getElementById('btn-touch-aim');
        const strikeBtn = document.getElementById('btn-touch-strike');

        if (this.isAimingScope) {
            if (scopeEl) {
                scopeEl.classList.remove('hidden');
                scopeEl.style.display = 'flex';
            }
            if (aimBtn) aimBtn.classList.add('active');
            if (strikeBtn) strikeBtn.style.opacity = '1';

            // Switch to 1st-Person Sniper View
            if (this.player && this.player.root) {
                this.player.root.visible = false;
            }
            this.camera.fov = 24; // Sniper scope zoom
            this.camera.updateProjectionMatrix();
        } else {
            if (scopeEl) {
                scopeEl.classList.add('hidden');
                scopeEl.style.display = 'none';
            }
            if (aimBtn) aimBtn.classList.remove('active');
            if (strikeBtn) strikeBtn.style.opacity = '0.4';

            // Return to 3rd-Person View
            if (this.player && this.player.root) {
                this.player.root.visible = true;
            }
            const mode = this.camModes[this.camModeIndex];
            this.camera.fov = mode.fov;
            this.camera.updateProjectionMatrix();
        }
    }

    getCrosshairHitInfo() {
        // Cast exact ray from center red dot (0, 0 in NDC) against tight human body hitboxes
        this.aimRaycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
        const ray = this.aimRaycaster.ray;

        let bestResult = null;
        let closestDist = Infinity;

        for (const enemy of this.enemies) {
            if (!enemy || enemy.state === 'dead') continue;
            const s = enemy.scale || 1.0;

            // Tight anatomically-sized spheres along the standing enemy body (head, chest, pelvis, legs)
            const bodyParts = [
                { isHead: true,  y: 1.56 * s, r: 0.24 * s }, // Head (2x Headshot)
                { isHead: false, y: 1.18 * s, r: 0.32 * s }, // Chest / Shoulders
                { isHead: false, y: 0.80 * s, r: 0.28 * s }, // Waist / Pelvis
                { isHead: false, y: 0.42 * s, r: 0.26 * s }  // Legs
            ];

            let hitEnemy = false;
            let hitHead = false;
            let hitDist = Infinity;

            for (const part of bodyParts) {
                const pt = new THREE.Vector3(enemy.position.x, enemy.position.y + part.y, enemy.position.z);
                const distToRay = ray.distanceToPoint(pt);
                const distFromCam = ray.origin.distanceTo(pt);
                if (distToRay <= part.r && distFromCam < 50) {
                    hitEnemy = true;
                    if (part.isHead) hitHead = true;
                    if (distFromCam < hitDist) hitDist = distFromCam;
                }
            }

            if (hitEnemy && hitDist < closestDist) {
                closestDist = hitDist;
                bestResult = { enemy, isHead: hitHead };
            }
        }

        // Aim-assist near-miss forgiveness when "נשק מכוון" (Guided Rifle) is owned
        if (!bestResult && this.hasGuidedRifle) {
            let bestNearEnemy = null;
            let bestNearHead = false;
            let bestNearMargin = 0.65; // Max near-miss distance in meters outside hitbox
            for (const enemy of this.enemies) {
                if (!enemy || enemy.state === 'dead') continue;
                const s = enemy.scale || 1.0;
                const bodyParts = [
                    { isHead: true,  y: 1.56 * s, r: 0.24 * s },
                    { isHead: false, y: 1.18 * s, r: 0.32 * s },
                    { isHead: false, y: 0.80 * s, r: 0.28 * s },
                    { isHead: false, y: 0.42 * s, r: 0.26 * s }
                ];
                for (const part of bodyParts) {
                    const pt = new THREE.Vector3(enemy.position.x, enemy.position.y + part.y, enemy.position.z);
                    const distToRay = ray.distanceToPoint(pt);
                    const distFromCam = ray.origin.distanceTo(pt);
                    const margin = distToRay - part.r;
                    if (margin <= bestNearMargin && distFromCam < 50) {
                        bestNearMargin = margin;
                        bestNearEnemy = enemy;
                        bestNearHead = part.isHead;
                    }
                }
            }
            if (bestNearEnemy) {
                bestResult = { enemy: bestNearEnemy, isHead: bestNearHead };
            }
        }

        return bestResult;
    }

    getCrosshairTarget() {
        const info = this.getCrosshairHitInfo();
        return info ? info.enemy : null;
    }

    triggerPlayerDash() {
        if (!this.player || this.player.state === 'dead') return;
        let moveVec = this.getPlayerMoveInputVector();
        if (moveVec.lengthSq() < 0.05) {
            if (this.gameMode === 'duel' && this.duelBoss && this.duelBoss.state !== 'dead') {
                moveVec = new THREE.Vector3().subVectors(this.duelBoss.position, this.player.position).setY(0).normalize();
            } else {
                moveVec = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
            }
        }
        if (this.player.startDodge(moveVec)) {
            this.sound.playWhoosh(1.25);
        }
    }

    triggerPlayerLightCombo() {
        if (!this.player || this.player.state === 'dead' || this.drivingCar) return;

        if (this.gameMode === 'openworld' && this.hasPistolOut) {
            this.fireOpenWorldPistol();
            return;
        }

        if (this.gameMode === 'duel' || this.gameMode === 'openworld') {
            this.snapPlayerAimToTarget(3.8);
            const comboTypes = ['jab', 'cross', 'uppercut'];
            const atkType = comboTypes[this.player.comboStep % comboTypes.length];
            if (this.player.startAttack(atkType)) {
                this.player.comboStep = (this.player.comboStep + 1) % comboTypes.length;
                this.player.comboResetTimer = 1.1;
                this.sound.playWhoosh(1.0);
            }
            return;
        }

        // Cannot shoot unless inside sniper scope mode!
        if (!this.isAimingScope) {
            return;
        }

        // Player must aim red dot directly onto enemy mesh to hit!
        const hitInfo = this.getCrosshairHitInfo();
        const crosshairTarget = hitInfo ? hitInfo.enemy : null;
        this.pendingGunTarget = crosshairTarget;
        this.pendingGunHeadshot = hitInfo ? hitInfo.isHead : false;

        if (crosshairTarget) {
            this.lockedTarget = crosshairTarget;
            // Align player facing to shot
            const dx = crosshairTarget.position.x - this.player.position.x;
            const dz = crosshairTarget.position.z - this.player.position.z;
            this.player.targetRotationY = Math.atan2(dx, dz);
            this.player.rotationY = this.player.targetRotationY;
            this.player.root.rotation.y = this.player.rotationY;
        } else {
            this.lockedTarget = null;
        }

        if (this.player.startAttack('shoot')) {
            this.sound.playGunshot();
            this.camShake = 0.10; // Crisp micro-shake per bullet
            this.spawnMuzzleFlash();

            // If Crosshair is NOT on target, player fires a miss into the street!
            if (!crosshairTarget) {
                this.spawnFloatingMarker(this.player.position, 'MISSED! (COULD NOT HIT)', '');
            }

            // Double Rifle: fires a 2nd bullet automatically on every click at 0 extra ammo cost!
            if (this.hasDoubleRifle) {
                setTimeout(() => {
                    this.fireSecondDoubleRifleShot();
                }, 130);
            }
        }
    }

    fireSecondDoubleRifleShot() {
        if (!this.isRunning || this.isGameOver || this.isShopOpen) return;
        if (!this.player || this.player.state === 'dead' || !this.isAimingScope) return;

        const hitInfo = this.getCrosshairHitInfo();
        const target = hitInfo ? hitInfo.enemy : null;
        const isHeadshot = hitInfo ? hitInfo.isHead : false;

        this.sound.playGunshot();
        this.camShake = 0.10; // Second distinct micro-shake for 2nd bullet
        this.spawnMuzzleFlash();

        if (!target || target.state === 'dead') return;

        let dmg = 48 * (this.rageActive ? 1.65 : 1.0) * (isHeadshot ? 2.0 : 1.0);
        const dir = new THREE.Vector3().subVectors(target.position, this.player.position).setY(0).normalize();
        const kb = dir.clone().multiplyScalar(6.2);
        const res = target.applyDamage(dmg, kb, { knockdown: true, guardBreak: true });

        if (!res.hit) return;
        this.sound.playHit('heavy');
        const bloodOrigin = target.position.clone().add(new THREE.Vector3(0, (isHeadshot ? 1.56 : 1.15) * (target.scale || 1), 0));
        this.spawnBloodSpray(bloodOrigin, dir, 10);
        this.world.addBloodDecal(target.position);

        const label = isHeadshot
            ? (res.killed ? `HEADSHOT x2! -${res.damageDealt}` : `HEADSHOT x2 -${res.damageDealt}`)
            : `DOUBLE! -${res.damageDealt}`;
        this.spawnFloatingMarker(target.position, label, 'crit');

        if (res.killed) {
            this.onEnemyKilled(target);
        }

        // Apply Stun Hit (only if stun ability is active and not in 1v1 duel)
        if (this.isAbilityEffective('stun')) {
            target.applyStun(1.6);
            this.spawnSparks(target.position.clone().add(new THREE.Vector3(0, 1.35, 0)), 10, 0xa855f7);
        }

        if (this.isAbilityEffective('bounce')) {
            let nearestBounce = null;
            let bestBounceDist = 10.0;
            for (const other of this.enemies) {
                if (!other || other === target || other.state === 'dead') continue;
                const bd = other.position.distanceTo(target.position);
                if (bd < bestBounceDist) {
                    bestBounceDist = bd;
                    nearestBounce = other;
                }
            }
            if (nearestBounce) {
                this.spawnBounceArc(target.position, nearestBounce.position);
                const kbB = new THREE.Vector3().subVectors(nearestBounce.position, target.position).setY(0).normalize().multiplyScalar(3.5);
                const resB = nearestBounce.applyDamage(dmg * 0.5, kbB, { knockdown: false, guardBreak: true });
                if (resB.hit) {
                    this.spawnBloodSpray(nearestBounce.position.clone().add(new THREE.Vector3(0, 1.15, 0)), kbB, 8);
                    this.spawnFloatingMarker(nearestBounce.position, `פגיעה מקפצת! -${resB.damageDealt}`, 'crit');
                    if (resB.killed) this.onEnemyKilled(nearestBounce);
                }
            }
        }
    }

    triggerPlayerHeavyAttack() {
        if (!this.player || this.player.state === 'dead') return;
        this.snapPlayerAimToTarget(3.9);
        if (this.player.startAttack('kick')) {
            this.sound.playWhoosh(0.75);
        }
    }

    triggerPlayerGrapple() {
        if (!this.player || this.player.state === 'dead') return;
        this.snapPlayerAimToTarget(3.2);
        if (this.player.startAttack('grapple_throw')) {
            this.sound.playWhoosh(0.7);
        }
    }

    tryPickupNearbyWeapon() {
        if (!this.player || this.player.state === 'dead') return;
        let closestIdx = -1;
        let closestDist = 2.4;

        for (let i = 0; i < this.world.groundPickups.length; i++) {
            const p = this.world.groundPickups[i];
            if (p.kind !== 'weapon') continue;
            const d = p.position.distanceTo(this.player.position);
            if (d < closestDist) {
                closestDist = d;
                closestIdx = i;
            }
        }

        if (closestIdx !== -1) {
            const pickup = this.world.groundPickups[closestIdx];
            // If player already holds a weapon, drop it on the street
            const old = this.player.dropWeapon();
            if (old) {
                this.world.spawnWeaponPickup(old.type, this.player.position, old.durability);
            }

            this.player.equipWeapon(pickup.type, pickup.durability);
            this.scene.remove(pickup.mesh);
            this.world.groundPickups.splice(closestIdx, 1);

            const names = {
                bat: 'אלת בייסבול מעץ (WOODEN BAT)',
                pipe: 'צינור פלדה כבד (STEEL PIPE)',
                knife: 'סכין קרב (COMBAT KNIFE)'
            };
            this.spawnFloatingMarker(this.player.position, `EQUIPPED: ${pickup.type.toUpperCase()}`, 'counter');
            this.sound.playBlock(true);
            this.updateWeaponHUD(names[pickup.type]);
        }
    }

    getPlayerMoveInputVector() {
        const forward = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
        const right = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw)).normalize();
        const move = new THREE.Vector3();

        if (this.keys['KeyW'] || this.keys['ArrowUp']) move.add(forward);
        if (this.keys['KeyS'] || this.keys['ArrowDown']) move.sub(forward);
        if (this.keys['KeyD'] || this.keys['ArrowRight']) move.add(right);
        if (this.keys['KeyA'] || this.keys['ArrowLeft']) move.sub(right);

        // Add mobile joystick input
        if (this.touchMoveVector && this.touchMoveVector.lengthSq() > 0.01) {
            move.addScaledVector(right, this.touchMoveVector.x);
            move.addScaledVector(forward, -this.touchMoveVector.y);
        }

        if (move.lengthSq() > 0.001) move.normalize();
        return move;
    }

    spawnJewelryClerk() {
        if (this.jewelryClerk) {
            this.jewelryClerk.destroy();
            this.jewelryClerk = null;
        }
        if (!this.world || !this.world.jewelryStore) return;
        const cp = this.world.jewelryStore.clerkPos;
        this.jewelryClerk = new Fighter(this.scene, {
            name: 'מוכר תכשיטים',
            archetype: 'brawler',
            x: cp.x,
            y: 0,
            z: cp.z,
            rotY: 0,
            scale: 1.0,
            maxHp: 100,
            speed: 0,
            damageMult: 0,
            skinColor: 0xd9a077,
            topColor: 0x0f172a,
            pantsColor: 0x1e293b,
            accentColor: 0x38bdf8
        }, this.textures.clothNormal);
    }

    togglePistol() {
        if (this.gameMode !== 'openworld' || this.drivingCar || !this.player || this.player.state === 'dead') return;
        this.hasPistolOut = !this.hasPistolOut;
        const btn = document.getElementById('btn-openworld-gun');
        const ch = document.getElementById('openworld-crosshair');
        if (btn) {
            btn.classList.toggle('active', this.hasPistolOut);
            btn.textContent = this.hasPistolOut ? '🔫 החזר אקדח (1)' : '🔫 אקדח (1)';
        }
        if (ch) ch.classList.toggle('hidden', !this.hasPistolOut);
        this.sound.playBlock(true);
        this.spawnFloatingMarker(this.player.position, this.hasPistolOut ? '🔫 שלפת אקדח!' : 'החזרת אקדח', '');
    }

    fireOpenWorldPistol() {
        if (!this.player || this.player.state === 'dead' || !this.hasPistolOut) return;
        this.sound.playGunshot();
        this.camShake = 0.08;
        this.spawnMuzzleFlash();

        // Face camera direction
        const lookDir = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
        this.player.targetRotationY = Math.atan2(lookDir.x, lookDir.z);
        this.player.rotationY = this.player.targetRotationY;
        this.player.root.rotation.y = this.player.rotationY;
        this.player.startAttack('shoot');

        // Check if aiming at the Jewelry Store Clerk!
        if (this.jewelryClerk && this.jewelryClerk.state !== 'dead') {
            this.aimRaycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
            const clerkPt = this.jewelryClerk.position.clone().add(new THREE.Vector3(0, 1.15, 0));
            const distToRay = this.aimRaycaster.ray.distanceToPoint(clerkPt);
            const distFromPlayer = this.player.position.distanceTo(this.jewelryClerk.position);
            if (distToRay < 1.1 && distFromPlayer < 16) {
                const kb = lookDir.clone().multiplyScalar(5.0);
                const res = this.jewelryClerk.applyDamage(150, kb, { knockdown: true, guardBreak: true });
                this.spawnBloodSpray(clerkPt, lookDir, 14);
                this.spawnFloatingMarker(this.jewelryClerk.position, `💥 -${res.damageDealt}`, 'crit');
                if (this.world.jewelryStore && !this.world.jewelryStore.robbed) {
                    this.completeJewelryHeist('shot');
                }
            }
        }
    }

    updateJewelryHeist(dt) {
        if (this.gameMode !== 'openworld' || !this.world || !this.world.jewelryStore) return;
        const store = this.world.jewelryStore;
        const hudEl = document.getElementById('heist-status-hud');

        if (store.robbed) {
            if (hudEl) hudEl.classList.add('hidden');
            this.jewelryResetTimer -= dt;
            if (this.jewelryResetTimer <= 0) {
                this.world.setJewelryRobbedVisual(false);
                this.jewelryThreatTimer = 0;
                this.spawnJewelryClerk();
            }
            return;
        }

        if (!this.jewelryClerk || this.jewelryClerk.state === 'dead') {
            if (hudEl) hudEl.classList.add('hidden');
            return;
        }

        const dist = this.player.position.distanceTo(this.jewelryClerk.position);
        if (dist < 9.5 && !this.drivingCar) {
            if (this.hasPistolOut) {
                const toClerk = new THREE.Vector3().subVectors(this.jewelryClerk.position, this.player.position).setY(0).normalize();
                const camFwd = new THREE.Vector3(-Math.sin(this.camYaw), 0, -Math.cos(this.camYaw)).normalize();
                const aimingAtClerk = camFwd.dot(toClerk) > 0.55;
                if (aimingAtClerk) {
                    this.jewelryThreatTimer += dt;
                    this.jewelryClerk.state = 'hitstun';
                    this.jewelryClerk.stateTimer = 0;
                    const pct = Math.min(100, Math.round((this.jewelryThreatTimer / 0.85) * 100));
                    if (hudEl) {
                        hudEl.textContent = `😨 המוכר מאוים! שמור כוונת על המוכר... (${pct}%)`;
                        hudEl.classList.remove('hidden');
                    }
                    if (this.jewelryThreatTimer >= 0.85) {
                        this.completeJewelryHeist('threat');
                    }
                } else if (hudEl) {
                    this.jewelryThreatTimer = Math.max(0, this.jewelryThreatTimer - dt);
                    hudEl.textContent = '💎 כוון את האקדח על המוכר או ירה בו כדי לשדוד!';
                    hudEl.classList.remove('hidden');
                }
            } else {
                this.jewelryThreatTimer = 0;
                if (hudEl) {
                    hudEl.textContent = '💎 שלוף אקדח (לחץ 1) כדי לאיים על המוכר ולשדוד!';
                    hudEl.classList.remove('hidden');
                }
            }
        } else {
            this.jewelryThreatTimer = 0;
            if (hudEl) hudEl.classList.add('hidden');
        }
    }

    completeJewelryHeist(method) {
        if (!this.world || !this.world.jewelryStore || this.world.jewelryStore.robbed) return;
        this.world.setJewelryRobbedVisual(true);
        this.jewelryResetTimer = 35.0;
        this.cash += 250;
        try { localStorage.setItem('gta_brawler_coins', String(this.cash)); } catch (_) {}
        this.wantedLevel = Math.min(5, Math.max(this.wantedLevel, method === 'shot' ? 4 : 3));
        this.updateWantedStars();
        this.sound.playBlock(true);
        this.spawnSparks(this.world.jewelryStore.clerkPos.clone().add(new THREE.Vector3(0, 1.2, 1.5)), 24, 0x38bdf8);
        this.spawnFloatingMarker(
            this.player.position,
            method === 'shot' ? '💎 שדדת את התכשיטים! +250 🪙' : '😨 המוכר נכנע! +250 🪙',
            'crit'
        );
        document.getElementById('heist-status-hud')?.classList.add('hidden');
        this.updateHUD();
    }

    getNearestCar(maxDist = 4.5) {
        if (!this.world || !this.world.vehicles || !this.player) return null;
        let best = null;
        let bestD = maxDist;
        for (const car of this.world.vehicles) {
            const d = car.group.position.distanceTo(this.player.position);
            if (d < bestD) {
                bestD = d;
                best = car;
            }
        }
        return best;
    }

    toggleEnterExitCar() {
        if (this.gameMode !== 'openworld' || !this.player || this.player.state === 'dead') return;
        if (this.drivingCar) {
            const car = this.drivingCar;
            car.isPlayerDriven = false;
            car.speed = 0;
            this.drivingCar = null;
            const exitOffset = new THREE.Vector3(-Math.cos(car.group.rotation.y) * 2.1, 0, Math.sin(car.group.rotation.y) * 2.1);
            this.player.position.copy(car.group.position).add(exitOffset);
            this.player.position.y = 0;
            this.player.velocity.set(0, 0, 0);
            this.player.root.visible = true;
            this.sound.playBlock(true);
            return;
        }
        const nearest = this.getNearestCar(4.6);
        if (nearest) {
            this.drivingCar = nearest;
            nearest.isPlayerDriven = true;
            nearest.aiLoop = null; // Hijacked from traffic!
            this.player.root.visible = false;
            this.player.velocity.set(0, 0, 0);
            this.sound.playBlock(true);
            this.spawnFloatingMarker(nearest.group.position, '🚗 נכנסת לרכב!', 'counter');
            if (nearest.isPolice) {
                this.wantedLevel = Math.min(5, Math.max(this.wantedLevel, 2));
                this.updateWantedStars();
            }
        }
    }

    updateDriving(dt) {
        const car = this.drivingCar;
        if (!car) return;

        let throttle = 0;
        if (this.keys['KeyW'] || this.keys['ArrowUp']) throttle += 1;
        if (this.keys['KeyS'] || this.keys['ArrowDown']) throttle -= 1;
        if (this.touchMoveVector.lengthSq() > 0.04) throttle -= this.touchMoveVector.y;

        let steerInput = 0;
        if (this.keys['KeyA'] || this.keys['ArrowLeft']) steerInput += 1;
        if (this.keys['KeyD'] || this.keys['ArrowRight']) steerInput -= 1;
        if (this.touchMoveVector.lengthSq() > 0.04) steerInput -= this.touchMoveVector.x;

        const braking = !!this.keys['Space'];
        if (braking) {
            car.speed *= Math.max(0, 1 - dt * 6.5);
        } else if (throttle > 0) {
            car.speed = Math.min(28, car.speed + throttle * 20 * dt);
        } else if (throttle < 0) {
            car.speed = Math.max(-11, car.speed + throttle * 16 * dt);
        } else {
            car.speed *= Math.max(0, 1 - dt * 2.2);
        }

        if (Math.abs(car.speed) > 0.35) {
            const steerDir = car.speed >= 0 ? 1 : -1;
            const turnRate = 2.45 * Math.min(1, Math.abs(car.speed) / 6.0);
            car.group.rotation.y += steerInput * turnRate * steerDir * dt;
        }

        const fwdX = Math.sin(car.group.rotation.y);
        const fwdZ = Math.cos(car.group.rotation.y);
        let nextX = THREE.MathUtils.clamp(car.group.position.x + fwdX * car.speed * dt, -90, 90);
        let nextZ = THREE.MathUtils.clamp(car.group.position.z + fwdZ * car.speed * dt, -90, 90);

        // Building obstacle collisions
        for (const ob of this.world.openWorldObstacles) {
            const hw = (ob.halfW || 9) + 1.4;
            const hd = (ob.halfD || 9) + 1.4;
            if (Math.abs(nextX - ob.x) < hw && Math.abs(nextZ - ob.z) < hd) {
                const penX = hw - Math.abs(nextX - ob.x);
                const penZ = hd - Math.abs(nextZ - ob.z);
                if (penX < penZ) nextX = ob.x + (nextX >= ob.x ? hw : -hw);
                else nextZ = ob.z + (nextZ >= ob.z ? hd : -hd);
                car.speed *= -0.35;
            }
        }

        car.group.position.set(nextX, 0, nextZ);
        for (const w of car.wheels) w.rotation.x += car.speed * dt * 1.6;
        this.player.position.copy(car.group.position);

        // Car vs Enemy/NPC impact!
        if (Math.abs(car.speed) > 4.5) {
            for (const bot of this.enemies) {
                if (!bot || bot.state === 'dead') continue;
                const d = bot.position.distanceTo(car.group.position);
                if (d < 2.35) {
                    const kb = new THREE.Vector3(fwdX, 0, fwdZ).multiplyScalar(Math.min(14, Math.abs(car.speed) * 0.8));
                    const res = bot.applyDamage(120, kb, { knockdown: true, guardBreak: true });
                    if (res.hit) {
                        this.sound.playHit('heavy');
                        this.camShake = Math.min(0.28, this.camShake + 0.14);
                        this.spawnBloodSpray(bot.position.clone().add(new THREE.Vector3(0, 1.0, 0)), kb, 14);
                        this.spawnFloatingMarker(bot.position, `💥 -${res.damageDealt}`, 'crit');
                        if (res.killed) {
                            this.onEnemyKilled(bot);
                            this.wantedLevel = Math.min(5, Math.max(this.wantedLevel, 1) + (Math.random() < 0.35 ? 1 : 0));
                            this.updateWantedStars();
                        }
                    }
                }
            }
        }
    }

    updatePlayerControl(dt) {
        const p = this.player;
        if (!p || p.state === 'dead') return;

        // Auto-collect cash & medkits on the street
        for (let i = this.world.groundPickups.length - 1; i >= 0; i--) {
            const item = this.world.groundPickups[i];
            if (item.kind === 'weapon') continue;
            if (item.position.distanceTo(p.position) < 1.35) {
                if (item.kind === 'cash') {
                    const amount = 45 + Math.floor(Math.random() * 65);
                    this.cash += amount;
                    this.spawnFloatingMarker(p.position, `+$${amount}`, 'counter');
                } else if (item.kind === 'health') {
                    p.hp = Math.min(p.maxHp, p.hp + 45);
                    this.spawnFloatingMarker(p.position, '+45 HP MEDKIT', 'counter');
                }
                this.scene.remove(item.mesh);
                this.world.groundPickups.splice(i, 1);
                this.sound.playBlock(true);
            }
        }

        // Hold Space or Right-Click/Block button to block (respecting 6s max block duration)
        if (this.keys['Space'] || this.isBlockHeld) {
            p.startBlock();
        }

        if (p.state === 'idle' || p.state === 'move') {
            const move = this.getPlayerMoveInputVector();
            if (move.lengthSq() > 0.01) {
                const isSprinting = (this.keys['ShiftLeft'] || this.keys['ShiftRight']) && p.stamina > 5;
                const spd = p.speed * (isSprinting ? 1.42 : 1.0) * (this.rageActive ? 1.2 : 1.0);
                if (isSprinting) {
                    p.stamina = Math.max(0, p.stamina - dt * 16);
                }
                p.velocity.x = THREE.MathUtils.lerp(p.velocity.x, move.x * spd, dt * 12);
                p.velocity.z = THREE.MathUtils.lerp(p.velocity.z, move.z * spd, dt * 12);
                p.targetRotationY = Math.atan2(move.x, move.z);
                p.state = 'move';
            } else {
                p.state = 'idle';
            }
        }
    }

    updateEnemiesAI(dt) {
        if (!this.player) return;

        const wallAttackZ = 9.05;

        for (const bot of this.enemies) {
            if (bot.state === 'dead') continue;
            if (bot.stunTimer > 0) {
                bot.velocity.x *= Math.max(0, 1 - dt * 15);
                bot.velocity.z *= Math.max(0, 1 - dt * 15);
                continue;
            }

            if (this.gameMode === 'duel') {
                const toPlayer = new THREE.Vector3().subVectors(this.player.position, bot.position);
                toPlayer.y = 0;
                const dist = toPlayer.length();
                const dir = dist > 0.001 ? toPlayer.clone().divideScalar(dist) : new THREE.Vector3(0, 0, 1);

                if (bot.state === 'idle' || bot.state === 'move') {
                    bot.targetRotationY = Math.atan2(dir.x, dir.z);
                }

                bot.aiDecisionTimer -= dt;
                if (bot.aiDecisionTimer <= 0) {
                    bot.aiDecisionTimer = 0.35 + Math.random() * 0.40;
                    if (bot.state === 'block') bot.state = 'idle';
                }

                if (bot.state !== 'idle' && bot.state !== 'move') continue;

                if (dist <= 2.15) {
                    if (bot.aiDecisionTimer <= 0.16) {
                        bot.aiDecisionTimer = 0.71 + Math.random() * 0.45;
                        const r = Math.random();
                        if (r < 0.18) {
                            bot.state = 'block';
                            bot.stateTimer = 0;
                        } else if (r < 0.55) {
                            bot.startAttack('jab');
                            this.sound.playWhoosh(1.0);
                        } else if (r < 0.80) {
                            bot.startAttack('cross');
                            this.sound.playWhoosh(0.95);
                        } else {
                            bot.startAttack('kick');
                            this.sound.playWhoosh(0.75);
                        }
                    } else {
                        bot.state = 'idle';
                    }
                } else {
                    bot.velocity.x = THREE.MathUtils.lerp(bot.velocity.x, dir.x * bot.speed, dt * 9);
                    bot.velocity.z = THREE.MathUtils.lerp(bot.velocity.z, dir.z * bot.speed, dt * 9);
                    bot.state = 'move';
                }
                continue;
            }

            if (this.gameMode === 'openworld') {
                const toPlayer = new THREE.Vector3().subVectors(this.player.position, bot.position);
                toPlayer.y = 0;
                const dist = toPlayer.length();
                const dir = dist > 0.001 ? toPlayer.clone().divideScalar(dist) : new THREE.Vector3(0, 0, 1);

                if (bot.state === 'idle' || bot.state === 'move') {
                    bot.targetRotationY = Math.atan2(dir.x, dir.z);
                }
                bot.aiDecisionTimer -= dt;
                if (bot.aiDecisionTimer <= 0) {
                    bot.aiDecisionTimer = 0.45 + Math.random() * 0.5;
                }
                if (bot.state !== 'idle' && bot.state !== 'move') continue;

                if (dist <= 2.15 && !this.drivingCar) {
                    if (bot.aiDecisionTimer <= 0.16) {
                        bot.aiDecisionTimer = 0.85 + Math.random() * 0.5;
                        bot.startAttack(Math.random() < 0.5 ? 'jab' : 'cross');
                        this.sound.playWhoosh(0.95);
                    } else {
                        bot.state = 'idle';
                    }
                } else if (dist < 26) {
                    bot.velocity.x = THREE.MathUtils.lerp(bot.velocity.x, dir.x * bot.speed * 0.85, dt * 8);
                    bot.velocity.z = THREE.MathUtils.lerp(bot.velocity.z, dir.z * bot.speed * 0.85, dt * 8);
                    bot.state = 'move';
                } else {
                    bot.state = 'idle';
                }
                continue;
            }

            const slotX = THREE.MathUtils.clamp(bot.wallSlotX ?? 0, -6.2, 6.2);
            const targetPos = new THREE.Vector3(slotX, 0, wallAttackZ);
            const toWall = new THREE.Vector3().subVectors(targetPos, bot.position);
            toWall.y = 0;
            const distToSpot = toWall.length();
            const dir = distToSpot > 0.001 ? toWall.clone().divideScalar(distToSpot) : new THREE.Vector3(0, 0, 1);

            const atWall = bot.position.z >= 8.65 && Math.abs(bot.position.x) <= 6.8;

            // Face wall (+Z) when attacking wall, or face movement target while charging
            if (bot.state === 'idle' || bot.state === 'move') {
                bot.targetRotationY = atWall ? 0 : Math.atan2(dir.x, dir.z);
            }

            bot.aiDecisionTimer -= dt;
            if (bot.aiDecisionTimer <= 0) {
                bot.aiDecisionTimer = 0.35 + Math.random() * 0.45;
            }

            if (bot.state !== 'idle' && bot.state !== 'move') continue;

            if (atWall) {
                // In range of the defense wall — attack the wall!
                if (bot.aiDecisionTimer <= 0.18) {
                    bot.aiDecisionTimer = 0.72 + Math.random() * 0.55;
                    if (bot.weapon) {
                        bot.startAttack('weapon_swing');
                        this.sound.playWhoosh(0.88);
                    } else {
                        const r = Math.random();
                        if (r < 0.45) {
                            bot.startAttack('jab');
                            this.sound.playWhoosh(1.0);
                        } else if (r < 0.80) {
                            bot.startAttack('cross');
                            this.sound.playWhoosh(0.95);
                        } else {
                            bot.startAttack('kick');
                            this.sound.playWhoosh(0.75);
                        }
                    }
                } else {
                    bot.state = 'idle';
                }
            } else {
                // Charge across the street toward the defense wall
                const effSpeed = bot.speed;
                bot.velocity.x = THREE.MathUtils.lerp(bot.velocity.x, dir.x * effSpeed, dt * 9);
                bot.velocity.z = THREE.MathUtils.lerp(bot.velocity.z, dir.z * effSpeed, dt * 9);
                bot.state = 'move';
            }
        }

        // Prevent enemies from stacking on the exact same coordinate
        const allFighters = [this.player, ...this.enemies.filter(e => e.state !== 'dead')];
        for (let i = 0; i < allFighters.length; i++) {
            for (let j = i + 1; j < allFighters.length; j++) {
                const a = allFighters[i];
                const b = allFighters[j];
                const dx = b.position.x - a.position.x;
                const dz = b.position.z - a.position.z;
                const minSep = 0.76;
                const dSq = dx * dx + dz * dz;
                if (dSq < minSep * minSep && dSq > 0.0001) {
                    const d = Math.sqrt(dSq);
                    const push = (minSep - d) * 0.5 / d;
                    a.position.x -= dx * push;
                    a.position.z -= dz * push;
                    b.position.x += dx * push;
                    b.position.z += dz * push;
                }
            }
        }
    }

    resolveCombatHits() {
        const activeFighters = [this.player, ...this.enemies];

        for (const attacker of activeFighters) {
            if (!attacker || attacker.state !== 'attack' || !attacker.currentAttack) continue;
            if (attacker.attackHitTriggered) continue;
            if (attacker.stateTimer < attacker.currentAttack.hitTime) continue;

            attacker.attackHitTriggered = true;
            const atk = attacker.currentAttack;
            const attFwd = new THREE.Vector3(Math.sin(attacker.rotationY), 0, Math.cos(attacker.rotationY));

            const isMeleeMode = this.gameMode === 'duel' || this.gameMode === 'openworld';
            const potentialTargets = attacker.isPlayer
                ? this.enemies
                : (isMeleeMode && !this.drivingCar ? [this.player] : []);

            // Enemy bots at the defense wall strike the wall itself instead of the player (waves mode only)
            if (!attacker.isPlayer && !isMeleeMode) {
                if (attacker.position.z >= 8.2 && Math.abs(attacker.position.x) <= 7.0) {
                    const wallDmg = atk.damage * attacker.damageMult * 0.65;
                    const hitPos = attacker.getAttackWorldOrigin();
                    hitPos.z = Math.max(hitPos.z, 9.65);
                    this.damageWall(wallDmg, hitPos);
                }
                continue;
            }

            let connectedAny = false;

            for (const target of potentialTargets) {
                if (!target || target.state === 'dead') continue;

                // For rifle gunfire from player, ONLY hit the exact enemy under the red dot
                if (attacker.isPlayer && atk.isGun) {
                    if (!this.pendingGunTarget || target !== this.pendingGunTarget) {
                        continue; // Red dot was not on this target
                    }
                }

                const toTarget = new THREE.Vector3().subVectors(target.position, attacker.position);
                toTarget.y = 0;
                const dist = toTarget.length();
                if (dist > atk.range) continue;

                const dir = dist > 0.001 ? toTarget.clone().divideScalar(dist) : attFwd.clone();
                const dot = attFwd.dot(dir);
                if (!atk.isGun && dot < 0.20) continue; // Melee target must be inside forward strike cone

                // Calculate damage & knockback (2x damage on accurate Headshot!)
                let dmg = atk.damage * attacker.damageMult;
                const isHeadshot = attacker.isPlayer && atk.isGun && this.pendingGunHeadshot;
                if (isHeadshot) {
                    dmg *= 2.0;
                }
                if (attacker.isPlayer && this.rageActive) {
                    dmg *= 1.65;
                }

                const kb = dir.clone().multiplyScalar(atk.knockback * (this.rageActive && attacker.isPlayer ? 1.35 : 1.0));
                const res = target.applyDamage(dmg, kb, {
                    knockdown: atk.knockdown || (attacker.isPlayer && this.rageActive && atk.isHeavy),
                    guardBreak: atk.guardBreak
                });

                if (res.dodged) {
                    this.spawnFloatingMarker(target.position, 'DODGED!', 'counter');
                    continue;
                }

                if (!res.hit) continue;
                connectedAny = true;

                const hitPos = attacker.getAttackWorldOrigin();

                if (res.blocked) {
                    this.sound.playBlock(res.parried);
                    this.spawnSparks(hitPos, res.parried ? 18 : 9, res.parried ? 0x38ef7d : 0xfbbf24);

                    if (res.parried && target.isPlayer) {
                        // GTA Counter-Stun! Slow down time briefly and stun attacker
                        attacker.state = 'hitstun';
                        attacker.stateTimer = -0.25;
                        this.hitStopTimer = 0.07;
                        this.rageCharge = Math.min(100, this.rageCharge + 14);
                        this.spawnFloatingMarker(target.position, 'PERFECT COUNTER!', 'counter');
                    } else {
                        this.spawnFloatingMarker(target.position, 'BLOCKED', '');
                    }
                    continue;
                }

                // Direct unblocked flesh/bone hit!
                if (atk.isGun) {
                    this.sound.playHit('heavy');
                } else {
                    const soundKind = attacker.weapon
                        ? (attacker.weapon.type === 'knife' ? 'knife' : 'pipe')
                        : (atk.isHeavy ? 'heavy' : 'punch');
                    this.sound.playHit(soundKind);
                }

                // Degrade melee weapon durability (rifle has unlimited ammo)
                if (attacker.weapon && !atk.isGun) {
                    attacker.weapon.durability--;
                    if (attacker.weapon.durability <= 0) {
                        attacker.dropWeapon();
                        this.spawnFloatingMarker(attacker.position, 'WEAPON SHATTERED!', 'crit');
                        if (attacker.isPlayer) this.updateWeaponHUD();
                    } else if (attacker.isPlayer) {
                        this.updateWeaponHUD();
                    }
                }

                // Blood spray particles at the hit enemy's body/head (never in front of sniper scope!)
                const bloodOrigin = atk.isGun
                    ? target.position.clone().add(new THREE.Vector3(0, (isHeadshot ? 1.56 : 1.15) * (target.scale || 1), 0))
                    : hitPos;
                const bloodCount = atk.isGun ? 10 : (this.bloodMode === 'brutal' ? 18 : 10);
                this.spawnBloodSpray(bloodOrigin, dir, bloodCount);
                if (this.bloodMode === 'brutal' || atk.isHeavy || res.killed) {
                    this.world.addBloodDecal(target.position);
                }

                // Check if victim slammed into a car or burning barrel for bonus environmental damage
                this.checkEnvironmentalSlam(target);

                // Camera shake & Hit-Stop freeze frames for visceral crunch
                this.camShake = Math.min(0.45, this.camShake + (atk.isHeavy ? 0.28 : 0.14));
                if (atk.isHeavy || res.killed) {
                    this.hitStopTimer = res.killed ? 0.095 : 0.055;
                }

                if (attacker.isPlayer) {
                    this.lockedTarget = target;
                    this.combo++;
                    this.maxCombo = Math.max(this.maxCombo, this.combo);
                    this.comboTimer = 3.2;
                    if (!this.rageActive) {
                        this.rageCharge = Math.min(100, this.rageCharge + (atk.isHeavy ? 10 : 6));
                    }

                    const label = isHeadshot
                        ? (res.killed ? `HEADSHOT KO! x2 -${res.damageDealt}` : `HEADSHOT! x2 -${res.damageDealt}`)
                        : (res.killed
                            ? `KO! -${res.damageDealt}`
                            : (atk.isHeavy ? `${atk.name}! -${res.damageDealt}` : `-${res.damageDealt}`));
                    this.spawnFloatingMarker(target.position, label, (isHeadshot || atk.isHeavy || res.killed) ? 'crit' : '');

                    if (res.killed) {
                        this.onEnemyKilled(target);
                    }

                    // Bouncing Hit Ability: bounce exact same damage to nearest nearby enemy
                    // Apply Stun Hit (only if stun ability is active and not in 1v1 duel)
        if (this.isAbilityEffective('stun')) {
            target.applyStun(1.6);
            this.spawnSparks(target.position.clone().add(new THREE.Vector3(0, 1.35, 0)), 10, 0xa855f7);
        }

        if (this.isAbilityEffective('bounce')) {
                        let nearestBounce = null;
                        let bestBounceDist = 10.0; // Jump radius in meters
                        for (const other of this.enemies) {
                            if (!other || other === target || other.state === 'dead') continue;
                            const bd = other.position.distanceTo(target.position);
                            if (bd < bestBounceDist) {
                                bestBounceDist = bd;
                                nearestBounce = other;
                            }
                        }
                        if (nearestBounce) {
                            this.spawnBounceArc(target.position, nearestBounce.position);
                            const kbB = new THREE.Vector3()
                                .subVectors(nearestBounce.position, target.position)
                                .setY(0)
                                .normalize()
                                .multiplyScalar(3.5);
                            const bounceDmg = dmg * 0.5;
                            const resB = nearestBounce.applyDamage(bounceDmg, kbB, { knockdown: false, guardBreak: true });
                            if (resB.hit) {
                                this.spawnBloodSpray(
                                    nearestBounce.position.clone().add(new THREE.Vector3(0, 1.15, 0)),
                                    kbB,
                                    8
                                );
                                this.spawnFloatingMarker(nearestBounce.position, `פגיעה מקפצת! -${resB.damageDealt}`, 'crit');
                                if (resB.killed) {
                                    this.onEnemyKilled(nearestBounce);
                                }
                            }
                        }
                    }
                } else if (target.isPlayer) {
                    // Player took a direct hit: flash red blood vignette & reset combo
                    this.combo = 0;
                    const overlay = document.getElementById('damage-overlay');
                    overlay.style.opacity = '0.9';
                    setTimeout(() => {
                        if (!this.isGameOver) overlay.style.opacity = '0';
                    }, 220);

                    this.spawnFloatingMarker(this.player.position, `-${res.damageDealt}`, 'crit');

                    if (res.killed) {
                        this.triggerPlayerWasted();
                    }
                }
            }
        }
    }

    checkEnvironmentalSlam(victim) {
        for (const obs of this.world.bounds.obstacles) {
            const dx = victim.position.x - obs.x;
            const dz = victim.position.z - obs.z;
            const dist = Math.sqrt(dx * dx + dz * dz);
            if (dist < obs.radius + 0.85 && victim.velocity.length() > 3.2) {
                const bonus = obs.isHazard ? 22 : 15;
                victim.hp = Math.max(0, victim.hp - bonus);
                this.spawnSparks(victim.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 22, 0xff8800);
                const msg = obs.isHazard ? `FIRE BARREL BURN! -${bonus}` : `CAR HOOD SLAM! -${bonus}`;
                this.spawnFloatingMarker(victim.position, msg, 'crit');
                if (victim.hp <= 0 && victim.state !== 'dead') {
                    victim.enterRagdollDeath(victim.velocity);
                    if (!victim.isPlayer) this.onEnemyKilled(victim);
                    else this.triggerPlayerWasted();
                }
                break;
            }
        }
    }

    onEnemyKilled(enemy) {
        this.kills++;
        this.cash += 5; // 5 coins per enemy kill
        try { localStorage.setItem('gta_brawler_coins', String(this.cash)); } catch (_) {}
        this.spawnFloatingMarker(enemy.position, '+5 🪙', 'counter');

        // Move to corpses array so ragdoll stays on the asphalt for realism
        this.corpses.push(enemy);
        if (this.corpses.length > 14) {
            const old = this.corpses.shift();
            old.destroy();
        }
    }

    canOpenShop() {
        // Shop can ONLY be opened before battle (!isRunning), after battle (isGameOver), or between waves (no living bots)
        if (!this.isRunning || this.isGameOver) return true;
        const aliveCount = this.enemies.filter(e => e && e.state !== 'dead').length;
        return aliveCount === 0;
    }

    toggleShop(forceState) {
        const wantOpen = typeof forceState === 'boolean' ? forceState : !this.isShopOpen;
        if (wantOpen && !this.canOpenShop()) {
            this.spawnFloatingMarker(this.player.position, '🔒 חנות זמינה רק לפני או אחרי הקרב!', '');
            return;
        }
        this.isShopOpen = wantOpen;
        const overlay = document.getElementById('shop-overlay');
        if (this.isShopOpen) {
            if (document.pointerLockElement) document.exitPointerLock();
            this.updateShopUI();
            if (overlay) overlay.classList.remove('hidden');
        } else {
            if (overlay) overlay.classList.add('hidden');
        }
    }

    isAbilityActive(name) {
        return Array.isArray(this.activeAbilities) && this.activeAbilities.includes(name);
    }

    isAbilityEffective(name) {
        return this.gameMode !== 'duel' && this.isAbilityActive(name);
    }

    activateAbility(name) {
        if (!Array.isArray(this.activeAbilities)) this.activeAbilities = [];
        if (this.activeAbilities.includes(name)) return;
        const maxActive = this.hasArmor ? 2 : 1;
        while (this.activeAbilities.length >= maxActive) {
            this.activeAbilities.shift();
        }
        this.activeAbilities.push(name);
        try {
            localStorage.setItem('gta_brawler_active_abilities', JSON.stringify(this.activeAbilities));
        } catch (_) {}
    }

    updateShopUI() {
        const coinsEl = document.getElementById('shop-coins');
        if (coinsEl) coinsEl.textContent = this.cash;
        const noteEl = document.getElementById('shop-abilities-note');
        if (noteEl) {
            noteEl.textContent = this.hasArmor
                ? '🛡️ שיריון מופעל! ניתן להפעיל עד 2 יכולות במקביל'
                : '⚠️ ניתן להפעיל יכולת אחת בלבד בכל פעם';
        }
        const buyBtn = document.getElementById('btn-buy-bounce');
        if (buyBtn) {
            if (this.hasBouncingHit) {
                if (this.isAbilityActive('bounce')) {
                    buyBtn.textContent = 'מופעל ✓';
                    buyBtn.disabled = true;
                    buyBtn.classList.add('owned');
                    buyBtn.classList.remove('equip');
                } else {
                    buyBtn.textContent = 'הפעל';
                    buyBtn.disabled = false;
                    buyBtn.classList.remove('owned');
                    buyBtn.classList.add('equip');
                }
            } else {
                buyBtn.classList.remove('owned', 'equip');
                buyBtn.textContent = this.cash >= 150 ? 'קנה (150 🪙)' : 'חסר מטבעות (150 🪙)';
                buyBtn.disabled = this.cash < 150;
            }
        }
        const buyStunBtn = document.getElementById('btn-buy-stun');
        if (buyStunBtn) {
            if (this.hasStunHit) {
                if (this.isAbilityActive('stun')) {
                    buyStunBtn.textContent = 'מופעל ✓';
                    buyStunBtn.disabled = true;
                    buyStunBtn.classList.add('owned');
                    buyStunBtn.classList.remove('equip');
                } else {
                    buyStunBtn.textContent = 'הפעל';
                    buyStunBtn.disabled = false;
                    buyStunBtn.classList.remove('owned');
                    buyStunBtn.classList.add('equip');
                }
            } else {
                buyStunBtn.classList.remove('owned', 'equip');
                buyStunBtn.textContent = this.cash >= 300 ? 'קנה (300 🪙)' : 'חסר מטבעות (300 🪙)';
                buyStunBtn.disabled = this.cash < 300;
            }
        }
        const buyDoubleBtn = document.getElementById('btn-buy-double-rifle');
        if (buyDoubleBtn) {
            if (this.hasDoubleRifle) {
                buyDoubleBtn.textContent = 'נרכש ✓';
                buyDoubleBtn.disabled = true;
                buyDoubleBtn.classList.add('owned');
            } else {
                buyDoubleBtn.classList.remove('owned');
                buyDoubleBtn.textContent = this.cash >= 350 ? 'קנה (350 🪙)' : 'חסר מטבעות (350 🪙)';
                buyDoubleBtn.disabled = this.cash < 350;
            }
        }
        const buyGuidedBtn = document.getElementById('btn-buy-guided-rifle');
        if (buyGuidedBtn) {
            if (this.hasGuidedRifle) {
                buyGuidedBtn.textContent = 'נרכש ✓';
                buyGuidedBtn.disabled = true;
                buyGuidedBtn.classList.add('owned');
            } else {
                buyGuidedBtn.classList.remove('owned');
                buyGuidedBtn.textContent = this.cash >= 150 ? 'קנה (150 🪙)' : 'חסר מטבעות (150 🪙)';
                buyGuidedBtn.disabled = this.cash < 150;
            }
        }
        const buyArmorBtn = document.getElementById('btn-buy-armor');
        if (buyArmorBtn) {
            if (this.hasArmor) {
                buyArmorBtn.textContent = 'נרכש ✓';
                buyArmorBtn.disabled = true;
                buyArmorBtn.classList.add('owned');
            } else {
                buyArmorBtn.classList.remove('owned');
                buyArmorBtn.textContent = this.cash >= 300 ? 'קנה (300 🪙)' : 'חסר מטבעות (300 🪙)';
                buyArmorBtn.disabled = this.cash < 300;
            }
        }
        const buyCannonBtn = document.getElementById('btn-buy-cannon');
        if (buyCannonBtn) {
            if (this.hasCannon) {
                buyCannonBtn.disabled = false;
                if (this.isCannonEquipped) {
                    buyCannonBtn.textContent = 'הורד תותח';
                    buyCannonBtn.classList.add('owned');
                    buyCannonBtn.classList.remove('equip');
                } else {
                    buyCannonBtn.textContent = 'שים תותח';
                    buyCannonBtn.classList.remove('owned');
                    buyCannonBtn.classList.add('equip');
                }
            } else {
                buyCannonBtn.classList.remove('owned', 'equip');
                buyCannonBtn.textContent = this.cash >= 550 ? 'קנה (550 🪙)' : 'חסר מטבעות (550 🪙)';
                buyCannonBtn.disabled = this.cash < 550;
            }
        }
    }

    spawnBounceArc(posA, posB) {
        const start = posA.clone().add(new THREE.Vector3(0, 1.2, 0));
        const end = posB.clone().add(new THREE.Vector3(0, 1.2, 0));
        const mid = start.clone().lerp(end, 0.5);
        mid.y += 0.55;
        const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
        const geo = new THREE.TubeGeometry(curve, 12, 0.035, 6, false);
        const mat = new THREE.MeshBasicMaterial({ color: 0xfbbf24 });
        const arc = new THREE.Mesh(geo, mat);
        this.scene.add(arc);
        setTimeout(() => {
            this.scene.remove(arc);
            geo.dispose();
            mat.dispose();
        }, 180);
    }

    damageWall(amount, hitOrigin) {
        if (this.isGameOver) return;

        this.wallHp = Math.max(0, this.wallHp - amount);
        this.world.updateWallDamageVisual(this.wallHp / this.wallMaxHp);
        this.sound.playBlock(false);
        this.spawnSparks(hitOrigin, 10, 0xd97706);
        this.camShake = Math.min(0.28, this.camShake + 0.08);
        this.spawnFloatingMarker(hitOrigin, `-${Math.round(amount)} WALL`, 'crit');

        if (this.wallHp <= 0) {
            this.world.collapseDefenseWall();
            this.spawnSparks(new THREE.Vector3(0, 2.5, 10.0), 45, 0xff5500);
            this.camShake = 0.65;
            if (this.player) {
                this.player.hp = 0;
                this.player.enterRagdollDeath(new THREE.Vector3(0, 2.0, -3.5));
            }
            this.triggerPlayerWasted('החומה נהרסה ונפלת בקרב!');
        }
    }

    triggerPlayerWasted(subMsg) {
        if (this.isGameOver) return;
        this.isGameOver = true;
        if (this.isAimingScope) {
            this.toggleScopeAim();
        }
        this.timeScale = 0.25; // Classic GTA V Wasted slow-motion camera pull
        this.sound.playWasted();

        if (document.pointerLockElement) {
            document.exitPointerLock();
        }

        const titleEl = document.getElementById('wasted-text');
        if (titleEl) {
            titleEl.textContent = 'GAME OVER';
            titleEl.style.color = '';
        }
        const subEl = document.getElementById('wasted-sub');
        if (subEl) subEl.textContent = subMsg || (this.gameMode === 'duel' ? 'הובסת בקרב 1 על 1!' : 'החומה נהרסה ונפלת בקרב');

        document.getElementById('damage-overlay').style.opacity = '0.95';
        document.getElementById('final-wave').textContent = this.wave;
        document.getElementById('final-kills').textContent = this.kills;
        document.getElementById('final-combo').textContent = `x${this.maxCombo}`;
        document.getElementById('final-cash').textContent = `🪙 ${this.cash}`;
        document.getElementById('wasted-overlay').classList.remove('hidden');
    }

    triggerDuelVictory() {
        if (this.isGameOver) return;
        this.isGameOver = true;
        this.cash += 150;
        try { localStorage.setItem('gta_brawler_coins', String(this.cash)); } catch (_) {}
        this.sound.playBlock(true);

        if (document.pointerLockElement) {
            document.exitPointerLock();
        }

        const titleEl = document.getElementById('wasted-text');
        if (titleEl) {
            titleEl.textContent = '🏆 ניצחת ב-1 על 1!';
            titleEl.style.color = '#38ef7d';
        }
        const subEl = document.getElementById('wasted-sub');
        if (subEl) subEl.textContent = 'ניצחת את אלוף הרחוב וזכית ב-+150 מטבעות!';

        document.getElementById('final-wave').textContent = '1v1';
        document.getElementById('final-kills').textContent = this.kills;
        document.getElementById('final-combo').textContent = `x${this.maxCombo}`;
        document.getElementById('final-cash').textContent = `🪙 ${this.cash}`;
        document.getElementById('wasted-overlay').classList.remove('hidden');
        this.updateHUD();
    }

    restartGame() {
        this.isGameOver = false;
        this.isAimingScope = false;
        this.isShopOpen = false;
        document.getElementById('shop-overlay')?.classList.add('hidden');
        this.wallHp = this.wallMaxHp;
        this.world.resetDefenseWall();
        this.camYaw = 0;
        const scopeEl = document.getElementById('scope-overlay');
        if (scopeEl) {
            scopeEl.classList.add('hidden');
            scopeEl.style.display = 'none';
        }
        this.timeScale = 1.0;
        this.rageActive = false;
        this.rageCharge = 35;
        this.wave = 1;
        this.bestWave = parseInt(localStorage.getItem('gta_brawler_best_wave') || '1', 10) || 1;
        this.kills = 0;
        this.combo = 0;
        this.maxCombo = 0;

        document.getElementById('wasted-overlay').classList.add('hidden');
        document.getElementById('damage-overlay').style.opacity = '0';
        document.getElementById('adrenaline-overlay').style.opacity = '0';
        document.body.classList.remove('cinematic-active');

        for (const e of this.enemies) e.destroy();
        for (const c of this.corpses) c.destroy();
        if (this.jewelryClerk) { this.jewelryClerk.destroy(); this.jewelryClerk = null; }
        this.enemies = [];
        this.corpses = [];
        this.duelBoss = null;
        this.lockedTarget = null;
        this.hasPistolOut = false;
        this.jewelryThreatTimer = 0;
        this.jewelryResetTimer = 0;
        this.world.setJewelryRobbedVisual(false);

        if (this.drivingCar) {
            this.drivingCar.isPlayerDriven = false;
            this.drivingCar.speed = 0;
            this.drivingCar = null;
        }
        this.setupPlayer();
        this.applyModeUI();
        this.updateWeaponHUD();
        if (this.gameMode === 'duel') {
            this.spawnDuelOpponent();
        } else if (this.gameMode === 'openworld') {
            this.spawnJewelryClerk();
        } else if (this.gameMode === 'waves') {
            this.spawnWave(1);
        }

        if (this.renderer.domElement.requestPointerLock) {
            this.renderer.domElement.requestPointerLock();
        }
    }

    spawnMuzzleFlash() {
        if (!this.player) return;
        const origin = this.player.getAttackWorldOrigin();
        const flashLight = new THREE.PointLight(0xffaa22, 22, 9, 2);
        flashLight.position.copy(origin);
        this.scene.add(flashLight);

        setTimeout(() => {
            this.scene.remove(flashLight);
        }, 55);

        // Keep 1st-person sniper scope completely unobstructed when aiming
        if (!this.isAimingScope) {
            const flashGeo = new THREE.SphereGeometry(0.14, 8, 8);
            const flashMat = new THREE.MeshBasicMaterial({ color: 0xfff0aa });
            const flashMesh = new THREE.Mesh(flashGeo, flashMat);
            flashMesh.position.copy(origin);
            this.scene.add(flashMesh);
            setTimeout(() => this.scene.remove(flashMesh), 55);

            const fwd = new THREE.Vector3(Math.sin(this.player.rotationY), 0, Math.cos(this.player.rotationY));
            this.spawnSparks(origin.clone().addScaledVector(fwd, 0.5), 6, 0xffe066);
        }
    }

    spawnBloodSpray(origin, dir, count = 12) {
        // Blender-style glossy physical liquid blood droplets + fine impact mist
        const dropGeo = new THREE.SphereGeometry(0.026, 6, 6);
        const darkBloodMat = new THREE.MeshPhysicalMaterial({
            color: 0x5c0205,
            roughness: 0.05,
            metalness: 0.05,
            clearcoat: 1.0,
            clearcoatRoughness: 0.04
        });
        const freshBloodMat = new THREE.MeshPhysicalMaterial({
            color: 0x8f060b,
            roughness: 0.06,
            metalness: 0.04,
            clearcoat: 1.0,
            clearcoatRoughness: 0.05
        });

        for (let i = 0; i < count; i++) {
            const drop = new THREE.Mesh(dropGeo, Math.random() < 0.55 ? darkBloodMat : freshBloodMat);
            drop.position.copy(origin);
            drop.scale.set(0.8 + Math.random() * 0.6, 0.8 + Math.random() * 0.6, 1.5 + Math.random() * 1.1);
            const vel = new THREE.Vector3(
                dir.x * (1.8 + Math.random() * 3.8) + (Math.random() - 0.5) * 2.8,
                1.0 + Math.random() * 3.0,
                dir.z * (1.8 + Math.random() * 3.8) + (Math.random() - 0.5) * 2.8
            );
            drop.lookAt(origin.clone().add(vel));
            this.scene.add(drop);
            this.particles.push({
                mesh: drop,
                vel,
                life: 0.75 + Math.random() * 0.35,
                isBlood: true,
                canMakePuddle: i < 3
            });
        }

        // Subtle volumetric blood mist puff at impact point
        const mistGeo = new THREE.SphereGeometry(0.16, 8, 8);
        const mistMat = new THREE.MeshBasicMaterial({
            color: 0x7f0509,
            transparent: true,
            opacity: 0.32,
            depthWrite: false
        });
        const mist = new THREE.Mesh(mistGeo, mistMat);
        mist.position.copy(origin);
        this.scene.add(mist);
        this.particles.push({ mesh: mist, vel: dir.clone().multiplyScalar(0.8), life: 0.22 });
    }

    spawnSparks(origin, count = 12, colorHex = 0xfbbf24) {
        const geo = new THREE.BoxGeometry(0.04, 0.04, 0.12);
        const mat = new THREE.MeshBasicMaterial({ color: colorHex });
        for (let i = 0; i < count; i++) {
            const spark = new THREE.Mesh(geo, mat);
            spark.position.copy(origin);
            const vel = new THREE.Vector3(
                (Math.random() - 0.5) * 7,
                1.5 + Math.random() * 4.5,
                (Math.random() - 0.5) * 7
            );
            this.scene.add(spark);
            this.particles.push({ mesh: spark, vel, life: 0.28 + Math.random() * 0.2 });
        }
    }

    updateParticles(dt) {
        for (let i = this.particles.length - 1; i >= 0; i--) {
            const pt = this.particles[i];
            pt.life -= dt;
            if (pt.life <= 0) {
                this.scene.remove(pt.mesh);
                this.particles.splice(i, 1);
                continue;
            }
            pt.vel.y -= 14.5 * dt;
            pt.mesh.position.addScaledVector(pt.vel, dt);
            if (pt.mesh.position.y <= 0.032) {
                if (pt.isBlood) {
                    // When blood droplet hits the floor, turn it into an expanding glossy blood puddle!
                    if (pt.canMakePuddle) {
                        this.world.addBloodDecal(pt.mesh.position, 0.85 + Math.random() * 0.55);
                    }
                    this.scene.remove(pt.mesh);
                    this.particles.splice(i, 1);
                    continue;
                }
                pt.mesh.position.y = 0.032;
                pt.vel.multiplyScalar(0.3);
            }
        }
    }

    spawnFloatingMarker(worldPos, text, styleClass = '') {
        const container = document.getElementById('floating-markers');
        if (!container) return;
        const proj = worldPos.clone().add(new THREE.Vector3(0, 1.85, 0)).project(this.camera);
        if (proj.z > 1) return;

        const x = (proj.x * 0.5 + 0.5) * window.innerWidth;
        const y = (-proj.y * 0.5 + 0.5) * window.innerHeight;

        const el = document.createElement('div');
        el.className = `hit-marker ${styleClass}`;
        el.textContent = text;
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
        container.appendChild(el);
        setTimeout(() => el.remove(), 780);
    }

    updateCamera(dt) {
        if (!this.player) return;

        if (this.isGameOver) {
            // GTA V Wasted slow aerial rise and tilt over fallen player
            this.camYaw += dt * 0.35;
            const targetPos = new THREE.Vector3(
                this.player.position.x + Math.sin(this.camYaw) * 4.5,
                4.8,
                this.player.position.z + Math.cos(this.camYaw) * 4.5
            );
            this.currentCamPos.lerp(targetPos, dt * 2.5);
            this.camera.position.copy(this.currentCamPos);
            this.camera.lookAt(this.player.position.x, 0.4, this.player.position.z);
            return;
        }

        if (this.isAimingScope) {
            // 1st-Person Sniper Camera at eye level
            const eyePos = this.player.position.clone().add(new THREE.Vector3(0, 1.56, 0));
            const lookDir = new THREE.Vector3(
                -Math.sin(this.camYaw) * Math.cos(this.camPitch),
                -Math.sin(this.camPitch),
                -Math.cos(this.camYaw) * Math.cos(this.camPitch)
            ).normalize();

            this.currentCamPos.copy(eyePos);
            this.camera.position.copy(eyePos);
            const lookTarget = eyePos.clone().addScaledVector(lookDir, 25);

            const lensEl = document.querySelector('#scope-overlay .scope-lens');
            if (this.camShake > 0.001) {
                // Real angular recoil kick on lookTarget + subtle scope lens shake
                lookTarget.x += (Math.random() - 0.5) * this.camShake * 3.4;
                lookTarget.y += (Math.random() * 0.8 + 0.2) * this.camShake * 2.8;
                if (lensEl) {
                    const sx = (Math.random() - 0.5) * this.camShake * 65;
                    const sy = -Math.random() * this.camShake * 55;
                    lensEl.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
                }
                this.camShake = Math.max(0, this.camShake - dt * 1.6);
            } else if (lensEl) {
                lensEl.style.transform = 'translate(0px, 0px)';
            }

            this.currentCamLook.copy(lookTarget);
            this.camera.lookAt(lookTarget);
            return;
        }

        const mode = this.camModes[this.camModeIndex];
        const camTargetPos = this.drivingCar ? this.drivingCar.group.position : this.player.position;
        if (this.drivingCar) {
            const carYaw = this.drivingCar.group.rotation.y;
            const behindX = -Math.sin(carYaw) * 7.6;
            const behindZ = -Math.cos(carYaw) * 7.6;
            const desiredCarCam = new THREE.Vector3(
                camTargetPos.x + behindX,
                3.1,
                camTargetPos.z + behindZ
            );
            this.currentCamPos.lerp(desiredCarCam, Math.min(1, dt * 8));
            const lookAhead = new THREE.Vector3(
                camTargetPos.x + Math.sin(carYaw) * 4.5,
                1.2,
                camTargetPos.z + Math.cos(carYaw) * 4.5
            );
            this.currentCamLook.lerp(lookAhead, Math.min(1, dt * 10));
            this.camera.position.copy(this.currentCamPos);
            this.camera.lookAt(this.currentCamLook);
            return;
        }

        const back = new THREE.Vector3(Math.sin(this.camYaw), 0, Math.cos(this.camYaw));
        const right = new THREE.Vector3(Math.cos(this.camYaw), 0, -Math.sin(this.camYaw));

        const desiredPos = camTargetPos.clone()
            .addScaledVector(back, mode.dist * Math.cos(this.camPitch))
            .addScaledVector(right, mode.shoulder);
        desiredPos.y = camTargetPos.y + mode.height + Math.sin(this.camPitch) * mode.dist;

        // Clamp camera inside street walls (only in small arena modes)
        if (this.gameMode !== 'openworld') {
            desiredPos.x = THREE.MathUtils.clamp(desiredPos.x, -19.2, 19.2);
            desiredPos.z = THREE.MathUtils.clamp(desiredPos.z, -19.2, 19.2);
        }
        desiredPos.y = Math.max(0.65, desiredPos.y);

        this.currentCamPos.lerp(desiredPos, Math.min(1, dt * 16));

        const desiredLook = this.player.position.clone().add(new THREE.Vector3(0, 1.35, 0));
        this.currentCamLook.lerp(desiredLook, Math.min(1, dt * 18));

        this.camera.position.copy(this.currentCamPos);

        // Apply visceral camera shake on impact
        if (this.camShake > 0.001) {
            this.camera.position.x += (Math.random() - 0.5) * this.camShake;
            this.camera.position.y += (Math.random() - 0.5) * this.camShake;
            this.camShake = Math.max(0, this.camShake - dt * 1.4);
        }

        this.camera.lookAt(this.currentCamLook);
    }

    updateWantedStars() {
        const stars = document.querySelectorAll('#wanted-stars .star');
        stars.forEach((s, idx) => {
            if (idx < this.wantedLevel) s.classList.add('active');
            else s.classList.remove('active');
        });
    }

    updateWeaponHUD(customName) {
        const iconEl = document.getElementById('weapon-icon');
        const nameEl = document.getElementById('weapon-name');
        const ammoEl = document.getElementById('weapon-ammo-badge');
        const durWrap = document.getElementById('weapon-durability-wrap');
        const durFill = document.getElementById('weapon-durability-fill');

        if (!this.player || !this.player.weapon) {
            iconEl.textContent = '🔫';
            nameEl.textContent = this.hasDoubleRifle ? 'רובה כפול (DOUBLE RIFLE)' : 'רובה סער (ASSAULT RIFLE)';
            if (ammoEl) ammoEl.classList.remove('hidden');
            durWrap.classList.add('hidden');
            return;
        }

        const w = this.player.weapon;
        const icons = { rifle: '🔫', bat: '🏏', pipe: '🔧', knife: '🔪' };
        const names = {
            rifle: this.hasDoubleRifle ? 'רובה כפול (DOUBLE RIFLE)' : 'רובה סער (ASSAULT RIFLE)',
            bat: 'אלת בייסבול מעץ (WOODEN BAT)',
            pipe: 'צינור פלדה כבד (STEEL PIPE)',
            knife: 'סכין קרב (COMBAT KNIFE)'
        };
        iconEl.textContent = icons[w.type] || '🏏';
        nameEl.textContent = customName || names[w.type];
        if (w.type === 'rifle') {
            if (ammoEl) ammoEl.classList.remove('hidden');
            durWrap.classList.add('hidden');
        } else {
            if (ammoEl) ammoEl.classList.add('hidden');
            durWrap.classList.remove('hidden');
            durFill.style.width = `${Math.max(0, (w.durability / w.maxDurability) * 100)}%`;
        }
    }

    updateHUD() {
        if (!this.player) return;

        // Wall Integrity (Health) or Player HP in 1v1 Duel / Open World Mode
        const hpPct = (this.gameMode === 'duel' || this.gameMode === 'openworld')
            ? Math.max(0, (this.player.hp / this.player.maxHp) * 100)
            : Math.max(0, (this.wallHp / this.wallMaxHp) * 100);
        const hpFill = document.getElementById('hp-fill');
        hpFill.style.width = `${hpPct}%`;
        if (hpPct < 30) hpFill.classList.add('low-hp');
        else hpFill.classList.remove('low-hp');

        if (this.gameMode === 'openworld') {
            const promptEl = document.getElementById('car-prompt');
            const speedEl = document.getElementById('car-speed-hud');
            const speedValEl = document.getElementById('car-speed-val');
            if (this.drivingCar) {
                promptEl?.classList.add('hidden');
                speedEl?.classList.remove('hidden');
                if (speedValEl) speedValEl.textContent = Math.round(Math.abs(this.drivingCar.speed) * 3.6);
            } else {
                speedEl?.classList.add('hidden');
                const nearCar = this.getNearestCar(4.6);
                promptEl?.classList.toggle('hidden', !nearCar || !this.isRunning);
            }
        }

        if (this.gameMode === 'duel') {
            const pFill = document.getElementById('duel-player-hp-fill');
            const pText = document.getElementById('duel-player-hp-text');
            if (pFill) pFill.style.width = `${Math.max(0, (this.player.hp / this.player.maxHp) * 100)}%`;
            if (pText) pText.textContent = `${Math.max(0, Math.round(this.player.hp))} / ${this.player.maxHp}`;

            const boss = this.duelBoss;
            const bFill = document.getElementById('duel-boss-hp-fill');
            const bText = document.getElementById('duel-boss-hp-text');
            const bHp = boss ? Math.max(0, Math.round(boss.hp)) : 0;
            const bMax = boss ? boss.maxHp : 500;
            if (bFill) bFill.style.width = `${Math.max(0, (bHp / bMax) * 100)}%`;
            if (bText) bText.textContent = `${bHp} / ${bMax}`;
        }

        const stamPct = Math.max(0, (this.player.stamina / this.player.maxStamina) * 100);
        document.getElementById('stamina-fill').style.width = `${stamPct}%`;
        document.getElementById('special-fill').style.width = `${this.rageCharge}%`;

        document.getElementById('cash-value').textContent = this.cash.toLocaleString();
        document.getElementById('wave-number').textContent = this.wave;
        document.getElementById('kills-number').textContent = this.kills;
        const bestWaveEl = document.getElementById('best-wave-value');
        if (bestWaveEl) bestWaveEl.textContent = this.bestWave;

        const openShopBtn = document.getElementById('btn-open-shop');
        if (openShopBtn) {
            const allowed = this.canOpenShop();
            openShopBtn.disabled = !allowed;
            openShopBtn.textContent = allowed ? '🛒 חנות (B)' : '🔒 חנות (אחרי הקרב)';
        }

        // Combo Banner
        const comboBanner = document.getElementById('combo-banner');
        if (this.combo >= 2) {
            comboBanner.classList.remove('hidden');
            document.getElementById('combo-count').textContent = `x${this.combo}`;
        } else {
            comboBanner.classList.add('hidden');
        }

        // Update Crosshair on-target color
        const crosshairEl = document.getElementById('crosshair');
        if (crosshairEl) {
            const currentAimed = this.getCrosshairTarget();
            if (currentAimed) {
                crosshairEl.classList.add('on-target');
            } else {
                crosshairEl.classList.remove('on-target');
            }
        }

        // 3D Target Lock-on Reticle
        const reticle = document.getElementById('lock-reticle');
        if (this.lockedTarget && this.lockedTarget.state !== 'dead' && !this.isGameOver) {
            const chestWorld = this.lockedTarget.position.clone().add(new THREE.Vector3(0, 1.35, 0));
            const proj = chestWorld.project(this.camera);
            if (proj.z < 1) {
                reticle.classList.remove('hidden');
                const sx = (proj.x * 0.5 + 0.5) * window.innerWidth;
                const sy = (-proj.y * 0.5 + 0.5) * window.innerHeight;
                reticle.style.left = `${sx}px`;
                reticle.style.top = `${sy}px`;
                document.getElementById('target-name').textContent = this.lockedTarget.name;
                const tPct = Math.max(0, (this.lockedTarget.hp / this.lockedTarget.maxHp) * 100);
                document.getElementById('target-hp-fill').style.width = `${tPct}%`;
            } else {
                reticle.classList.add('hidden');
            }
        } else {
            reticle.classList.add('hidden');
        }

        this.drawGTARadar();
    }

    drawGTARadar() {
        if (!this.radarCtx || !this.radarCanvas) return;
        const ctx = this.radarCtx;
        const w = this.radarCanvas.width;
        const h = this.radarCanvas.height;
        ctx.clearRect(0, 0, w, h);

        // Dark satellite road grid background
        ctx.fillStyle = '#0e151f';
        ctx.fillRect(0, 0, w, h);

        const cx = w / 2;
        const cy = h / 2;
        const scale = 3.8;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(this.camYaw);

        // Street asphalt block relative to player
        const px = this.player.position.x;
        const pz = this.player.position.z;

        ctx.fillStyle = '#1d2736';
        ctx.strokeStyle = 'rgba(255, 183, 3, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.fillRect((-18 - px) * scale, (-18 - pz) * scale, 36 * scale, 36 * scale);
        ctx.strokeRect((-18 - px) * scale, (-18 - pz) * scale, 36 * scale, 36 * scale);

        // Parked Vehicles on Radar
        ctx.fillStyle = '#475569';
        for (const obs of this.world.bounds.obstacles) {
            const ox = (obs.x - px) * scale;
            const oz = (obs.z - pz) * scale;
            ctx.beginPath();
            ctx.arc(ox, oz, obs.radius * scale * 0.7, 0, Math.PI * 2);
            ctx.fill();
        }

        // Ground Weapon & Health Pickups
        for (const item of this.world.groundPickups) {
            const ix = (item.position.x - px) * scale;
            const iz = (item.position.z - pz) * scale;
            ctx.fillStyle = item.kind === 'health' ? '#22c55e' : '#fbbf24';
            ctx.fillRect(ix - 2.5, iz - 2.5, 5, 5);
        }

        // Jewelry Store Blip in Open World
        if (this.gameMode === 'openworld' && this.world.jewelryStore && !this.world.jewelryStore.robbed) {
            const jx = (this.world.jewelryStore.x - px) * scale;
            const jz = (this.world.jewelryStore.z - pz) * scale;
            ctx.fillStyle = '#38bdf8';
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(jx, jz - 6);
            ctx.lineTo(jx + 6, jz);
            ctx.lineTo(jx, jz + 6);
            ctx.lineTo(jx - 6, jz);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
        }

        // Enemy Red Blips (GTA V Radar style)
        for (const e of this.enemies) {
            if (e.state === 'dead') continue;
            const ex = (e.position.x - px) * scale;
            const ez = (e.position.z - pz) * scale;
            ctx.fillStyle = '#ef4444';
            ctx.strokeStyle = '#000';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(ex, ez, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        }

        ctx.restore();

        // Player white directional arrow at radar center
        ctx.save();
        ctx.translate(cx, cy);
        const relPlayerRot = this.player.rotationY - this.camYaw;
        ctx.rotate(-relPlayerRot + Math.PI);
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, -7);
        ctx.lineTo(5.5, 6);
        ctx.lineTo(0, 3);
        ctx.lineTo(-5.5, 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    spawnCannonTracer(startPos, endPos) {
        const curve = new THREE.LineCurve3(startPos, endPos);
        const geo = new THREE.TubeGeometry(curve, 1, 0.028, 6, false);
        const mat = new THREE.MeshBasicMaterial({ color: 0xffb703 });
        const beam = new THREE.Mesh(geo, mat);
        this.scene.add(beam);
        setTimeout(() => {
            this.scene.remove(beam);
            geo.dispose();
            mat.dispose();
        }, 90);
    }

    updateCannon(dt) {
        if (!this.hasCannon || !this.isCannonEquipped || !this.world) return;
        const cannonPos = this.world.getCannonWorldPos();

        let nearestEnemy = null;
        let bestDist = Infinity;
        for (const bot of this.enemies) {
            if (!bot || bot.state === 'dead') continue;
            const d = bot.position.distanceTo(cannonPos);
            if (d < bestDist) {
                bestDist = d;
                nearestEnemy = bot;
            }
        }

        if (!nearestEnemy) {
            this.cannonTimer = Math.min(this.cannonTimer, 0.99);
            return;
        }

        const headPos = nearestEnemy.position.clone().add(new THREE.Vector3(0, 1.56 * (nearestEnemy.scale || 1), 0));
        this.world.aimCannonAt(headPos);

        this.cannonTimer += dt;
        if (this.cannonTimer >= 1.0) {
            this.cannonTimer -= 1.0;
            this.world.triggerCannonRecoil();
            this.sound.playGunshot();

            const muzzlePos = this.world.getCannonMuzzleWorldPos();
            this.spawnSparks(muzzlePos, 8, 0xfbbf24);
            this.spawnCannonTracer(muzzlePos, headPos);

            const dmg = 48 * 2.0; // 100% Headshot
            const kb = new THREE.Vector3().subVectors(nearestEnemy.position, cannonPos).setY(0).normalize().multiplyScalar(6.2);
            const res = nearestEnemy.applyDamage(dmg, kb, { knockdown: false, guardBreak: true });

            if (res.hit) {
                this.spawnBloodSpray(headPos, kb, 12);
                const label = res.killed ? `🎯 HEADSHOT KO! -${res.damageDealt}` : `🎯 HEADSHOT! -${res.damageDealt}`;
                this.spawnFloatingMarker(nearestEnemy.position, label, 'crit');
                if (res.killed) {
                    this.onEnemyKilled(nearestEnemy);
                }
            }
        }
    }

    animate() {
        requestAnimationFrame(() => this.animate());

        const delta = this.clock.getDelta();
        const rawDt = Math.min(0.05, delta);
        const realDt = Math.min(0.25, delta);
        this.elapsedTime += rawDt;

        // Hit-Stop micro-freeze on heavy punches
        if (this.hitStopTimer > 0) {
            this.hitStopTimer -= rawDt;
            this.updateCamera(rawDt * 0.25);
            if (this.hdrpPass && this.hdrpPass.uniforms) {
            this.hdrpPass.uniforms.aberration.value = this.isAimingScope ? 0.0024 : 0.0008;
            this.hdrpPass.uniforms.time.value = this.elapsedTime;
        }
        this.composer.render();
            return;
        }

        // Time Dilation: Scope Aiming Slow-Motion or Rage Mode
        if (this.isAimingScope && !this.isGameOver) {
            this.timeScale = 0.28; // Visceral sniper slow-mo
        } else if (this.rageActive && !this.isGameOver) {
            this.timeScale = 0.52;
            this.rageCharge = Math.max(0, this.rageCharge - rawDt * 18);
            if (this.rageCharge <= 0) {
                this.toggleTrevorRage();
            }
        } else if (!this.isGameOver) {
            this.timeScale = 1.0;
        }

        const dt = rawDt * this.timeScale;

        this.world.update(dt, this.elapsedTime);

        if (this.isRunning) {
            if (!this.isGameOver && !this.isShopOpen) {
                if (this.drivingCar) {
                    this.updateDriving(dt);
                } else {
                    this.updatePlayerControl(dt);
                }
                this.updateEnemiesAI(dt);
                if (this.gameMode === 'waves') this.updateCannon(dt);
                if (this.gameMode === 'openworld') this.updateJewelryHeist(dt);
                this.resolveCombatHits();
            }

            if (this.comboTimer > 0 && !this.isShopOpen) {
                this.comboTimer -= rawDt;
                if (this.comboTimer <= 0) this.combo = 0;
            }

            if (!this.isShopOpen) {
                const activeArenaBounds = this.gameMode === 'openworld' ? this.world.openWorldBounds : this.world.bounds;
                // Update player on defense wall (or street arena in 1v1 duel / openworld / game over)
                const playerBounds = (this.isGameOver || this.gameMode === 'duel' || this.gameMode === 'openworld') ? activeArenaBounds : this.world.wallBounds;
                this.player.update(dt, playerBounds, realDt);
                if (this.jewelryClerk) {
                    this.jewelryClerk.update(dt, activeArenaBounds, realDt);
                }

                let aliveEnemies = 0;
                for (let i = this.enemies.length - 1; i >= 0; i--) {
                    const e = this.enemies[i];
                    e.update(dt, activeArenaBounds, realDt);
                    if (e.state !== 'dead') {
                        aliveEnemies++;
                    } else {
                        // Remove from active enemy list (already tracked in this.corpses)
                        this.enemies.splice(i, 1);
                    }
                }

                for (const c of this.corpses) {
                    c.update(dt, activeArenaBounds);
                }

                // Check if wave cleared or 1v1 boss defeated (no enemies in open world)
                if (this.gameMode !== 'openworld' && aliveEnemies === 0 && !this.isGameOver) {
                    if (this.gameMode === 'duel') {
                        this.triggerDuelVictory();
                    } else {
                        this.waveTransitionTimer += rawDt;
                        if (this.waveTransitionTimer > 2.0) {
                            this.waveTransitionTimer = 0;
                            // Repair defense wall slightly between waves
                            this.wallHp = Math.min(this.wallMaxHp, this.wallHp + 45);
                            this.world.updateWallDamageVisual(this.wallHp / this.wallMaxHp);
                            this.spawnWave(this.wave + 1);
                        }
                    }
                }
            }
        } else {
            // Orbit cinematic preview camera around street fighter while on start screen
            this.camYaw += rawDt * 0.25;
            const previewBounds = (this.gameMode === 'duel' || this.gameMode === 'openworld')
                ? (this.gameMode === 'openworld' ? this.world.openWorldBounds : this.world.bounds)
                : this.world.wallBounds;
            this.player.update(dt, previewBounds);
            for (const e of this.enemies) e.update(dt * 0.2, previewBounds);
        }

        this.updateParticles(dt);
        this.updateCamera(rawDt);
        this.updateHUD();
        if (this.hdrpPass && this.hdrpPass.uniforms) {
            this.hdrpPass.uniforms.aberration.value = this.isAimingScope ? 0.0024 : 0.0008;
            this.hdrpPass.uniforms.time.value = this.elapsedTime;
        }
        this.composer.render();
    }
}

if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => {
        window.gtaGame = new GTAStreetBrawlerGame();
    });
} else {
    window.gtaGame = new GTAStreetBrawlerGame();
}
