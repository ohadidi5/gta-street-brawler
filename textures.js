import * as THREE from 'three';

/**
 * Procedural High-Resolution PBR Texture & Environment Map Generator
 * Creates realistic wet asphalt, brick walls, normal maps, roughness maps,
 * skin subsurface textures, fabric weave, and blood splatter decals.
 */
export class ProceduralTextures {
    static createEnvMap(renderer) {
        const pmrem = new THREE.PMREMGenerator(renderer);
        pmrem.compileEquirectangularShader();

        const envScene = new THREE.Scene();
        envScene.background = new THREE.Color(0x060a12);

        // Sky dome with Los Santos night city horizon glow
        const domeGeo = new THREE.SphereGeometry(50, 32, 16);
        const domeMat = new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true });
        const pos = domeGeo.attributes.position;
        const colors = [];
        for (let i = 0; i < pos.count; i++) {
            const y = pos.getY(i);
            const t = THREE.MathUtils.clamp((y + 10) / 60, 0, 1);
            const c = new THREE.Color().lerpColors(
                new THREE.Color(0x28182e), // Warm city smog horizon
                new THREE.Color(0x04070f), // Deep night zenith
                Math.pow(t, 0.65)
            );
            colors.push(c.r, c.g, c.b);
        }
        domeGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
        envScene.add(new THREE.Mesh(domeGeo, domeMat));

        // Bright emissive panels simulating streetlights, billboards & neon reflections on wet asphalt and car paint
        const neonColors = [0xff8833, 0x33bbff, 0xff2266, 0xffaa44, 0x44ffcc, 0xe2e8f0];
        for (let i = 0; i < 18; i++) {
            const angle = (i / 18) * Math.PI * 2;
            const panel = new THREE.Mesh(
                new THREE.PlaneGeometry(8, 4),
                new THREE.MeshBasicMaterial({
                    color: neonColors[i % neonColors.length],
                    side: THREE.DoubleSide
                })
            );
            panel.position.set(Math.cos(angle) * 26, 4 + (i % 4) * 3.5, Math.sin(angle) * 26);
            panel.lookAt(0, 1.5, 0);
            envScene.add(panel);
        }

        const envRT = pmrem.fromScene(envScene, 0.02);
        pmrem.dispose();
        return envRT.texture;
    }

    static createWetAsphaltPBR() {
        const size = 1024;
        // Diffuse / Albedo
        const diffCanvas = document.createElement('canvas');
        diffCanvas.width = diffCanvas.height = size;
        const dCtx = diffCanvas.getContext('2d');

        // Normal Map
        const normCanvas = document.createElement('canvas');
        normCanvas.width = normCanvas.height = size;
        const nCtx = normCanvas.getContext('2d');

        // Roughness Map (dark = wet mirror puddle, bright = rough dry asphalt)
        const roughCanvas = document.createElement('canvas');
        roughCanvas.width = roughCanvas.height = size;
        const rCtx = roughCanvas.getContext('2d');

        // Base dark asphalt
        dCtx.fillStyle = '#181b20';
        dCtx.fillRect(0, 0, size, size);

        rCtx.fillStyle = '#b8b8b8';
        rCtx.fillRect(0, 0, size, size);

        nCtx.fillStyle = 'rgb(128, 128, 255)';
        nCtx.fillRect(0, 0, size, size);

        // Puddle masks (low roughness, darker albedo, flat normal)
        const puddles = [
            { x: 240, y: 280, rx: 165, ry: 110 },
            { x: 740, y: 690, rx: 195, ry: 145 },
            { x: 520, y: 210, rx: 120, ry: 90 },
            { x: 210, y: 780, rx: 140, ry: 110 },
            { x: 820, y: 260, rx: 130, ry: 100 }
        ];

        // Aggregate grain
        const imgDataD = dCtx.getImageData(0, 0, size, size);
        const imgDataR = rCtx.getImageData(0, 0, size, size);
        const imgDataN = nCtx.getImageData(0, 0, size, size);
        const dArr = imgDataD.data;
        const rArr = imgDataR.data;
        const nArr = imgDataN.data;

        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const idx = (y * size + x) * 4;
                // High-frequency gravel noise
                const n1 = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
                const grain = (n1 - 0.5) * 26;

                // Puddle factor
                let puddleWeight = 0;
                for (let p = 0; p < puddles.length; p++) {
                    const pd = puddles[p];
                    const dx = (x - pd.x) / pd.rx;
                    const dy = (y - pd.y) / pd.ry;
                    const dist = Math.sqrt(dx * dx + dy * dy);
                    if (dist < 1.0) {
                        const w = Math.pow(1.0 - dist, 1.6);
                        if (w > puddleWeight) puddleWeight = w;
                    }
                }

                const baseVal = 24 + grain * (1 - puddleWeight * 0.85);
                dArr[idx] = THREE.MathUtils.clamp(baseVal, 8, 56);
                dArr[idx + 1] = THREE.MathUtils.clamp(baseVal + 2, 10, 58);
                dArr[idx + 2] = THREE.MathUtils.clamp(baseVal + 5, 12, 64);
                dArr[idx + 3] = 255;

                // Roughness: puddles are near 0.06 (glossy mirror), dry stone is ~0.78
                const roughVal = THREE.MathUtils.lerp(185 + grain * 1.4, 16, puddleWeight);
                rArr[idx] = rArr[idx + 1] = rArr[idx + 2] = THREE.MathUtils.clamp(roughVal, 12, 240);
                rArr[idx + 3] = 255;

                // Normal map perturbation
                const bumpStrength = (1 - puddleWeight * 0.92);
                const nx = 128 + grain * 1.7 * bumpStrength;
                const ny = 128 + ((n1 * 97) % 1 - 0.5) * 42 * bumpStrength;
                nArr[idx] = THREE.MathUtils.clamp(nx, 60, 195);
                nArr[idx + 1] = THREE.MathUtils.clamp(ny, 60, 195);
                nArr[idx + 2] = 255;
                nArr[idx + 3] = 255;
            }
        }

        dCtx.putImageData(imgDataD, 0, 0);
        rCtx.putImageData(imgDataR, 0, 0);
        nCtx.putImageData(imgDataN, 0, 0);

        // Paint faded yellow GTA double road lines and cracks
        dCtx.save();
        dCtx.strokeStyle = 'rgba(215, 165, 40, 0.55)';
        dCtx.lineWidth = 10;
        dCtx.beginPath();
        dCtx.moveTo(size * 0.485, 0);
        dCtx.lineTo(size * 0.485, size);
        dCtx.moveTo(size * 0.515, 0);
        dCtx.lineTo(size * 0.515, size);
        dCtx.stroke();

        // Asphalt cracks
        dCtx.strokeStyle = 'rgba(5, 6, 8, 0.85)';
        dCtx.lineWidth = 2.5;
        for (let c = 0; c < 12; c++) {
            let cx = Math.random() * size;
            let cy = Math.random() * size;
            dCtx.beginPath();
            dCtx.moveTo(cx, cy);
            for (let s = 0; s < 8; s++) {
                cx += (Math.random() - 0.5) * 45;
                cy += (Math.random() - 0.5) * 45;
                dCtx.lineTo(cx, cy);
            }
            dCtx.stroke();
        }
        dCtx.restore();

        const wrapTex = (canvas, isSRGB = false) => {
            const tex = new THREE.CanvasTexture(canvas);
            tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
            tex.repeat.set(5, 5);
            tex.anisotropy = 8;
            if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
            return tex;
        };

        return {
            map: wrapTex(diffCanvas, true),
            normalMap: wrapTex(normCanvas, false),
            roughnessMap: wrapTex(roughCanvas, false)
        };
    }

    static createBrickWallPBR() {
        const size = 1024;
        const diff = document.createElement('canvas');
        diff.width = diff.height = size;
        const ctx = diff.getContext('2d');

        const norm = document.createElement('canvas');
        norm.width = norm.height = size;
        const nCtx = norm.getContext('2d');

        const emis = document.createElement('canvas');
        emis.width = emis.height = size;
        const eCtx = emis.getContext('2d');

        ctx.fillStyle = '#2b2624';
        ctx.fillRect(0, 0, size, size);

        nCtx.fillStyle = 'rgb(128,128,255)';
        nCtx.fillRect(0, 0, size, size);

        eCtx.fillStyle = '#000000';
        eCtx.fillRect(0, 0, size, size);

        const rows = 32;
        const cols = 16;
        const bh = size / rows;
        const bw = size / cols;

        for (let r = 0; r < rows; r++) {
            const offset = (r % 2) * (bw * 0.5);
            for (let c = -1; c <= cols; c++) {
                const x = c * bw + offset;
                const y = r * bh;
                const shade = 48 + Math.floor(Math.random() * 38);
                const redTint = shade + 22 + Math.floor(Math.random() * 18);
                ctx.fillStyle = `rgb(${redTint}, ${shade}, ${shade - 6})`;
                ctx.fillRect(x + 2, y + 2, bw - 4, bh - 4);

                nCtx.fillStyle = 'rgb(128, 175, 255)';
                nCtx.fillRect(x + 2, y + 2, bw - 4, 2);
                nCtx.fillStyle = 'rgb(128, 80, 255)';
                nCtx.fillRect(x + 2, y + bh - 4, bw - 4, 2);
            }
        }

        // Concrete horizontal ledges
        ctx.fillStyle = '#3b3c40';
        ctx.fillRect(0, size * 0.48, size, 18);
        ctx.fillRect(0, size * 0.96, size, 24);

        // Realistic illuminated & dark Los Santos apartment/warehouse windows
        for (let wy = 90; wy < size - 160; wy += 240) {
            for (let wx = 60; wx < size - 80; wx += 180) {
                // Concrete frame
                ctx.fillStyle = '#1e2024';
                ctx.fillRect(wx - 8, wy - 8, 96, 136);
                nCtx.fillStyle = 'rgb(128, 128, 255)';
                nCtx.fillRect(wx - 8, wy - 8, 96, 136);

                const lit = Math.random() < 0.55;
                if (lit) {
                    const warm = Math.random() < 0.72;
                    ctx.fillStyle = warm ? '#fde68a' : '#7dd3fc';
                    ctx.fillRect(wx, wy, 80, 120);
                    eCtx.fillStyle = warm ? '#fbbf24' : '#38bdf8';
                    eCtx.fillRect(wx, wy, 80, 120);
                } else {
                    ctx.fillStyle = '#0c121e';
                    ctx.fillRect(wx, wy, 80, 120);
                }
                // Window mullions
                ctx.fillStyle = '#18181b';
                ctx.fillRect(wx + 37, wy, 6, 120);
                ctx.fillRect(wx, wy + 57, 80, 6);
                eCtx.fillStyle = '#000000';
                eCtx.fillRect(wx + 37, wy, 6, 120);
                eCtx.fillRect(wx, wy + 57, 80, 6);
            }
        }

        // Dirty urban grime gradient at the bottom
        const grad = ctx.createLinearGradient(0, 0, 0, size);
        grad.addColorStop(0, 'rgba(0,0,0,0.35)');
        grad.addColorStop(0.65, 'rgba(0,0,0,0.06)');
        grad.addColorStop(1, 'rgba(8,10,12,0.70)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);

        const map = new THREE.CanvasTexture(diff);
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.repeat.set(3, 1.5);
        map.colorSpace = THREE.SRGBColorSpace;

        const normalMap = new THREE.CanvasTexture(norm);
        normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
        normalMap.repeat.set(3, 1.5);

        const emissiveMap = new THREE.CanvasTexture(emis);
        emissiveMap.wrapS = emissiveMap.wrapT = THREE.RepeatWrapping;
        emissiveMap.repeat.set(3, 1.5);
        emissiveMap.colorSpace = THREE.SRGBColorSpace;

        return { map, normalMap, emissiveMap };
    }

    static createBloodDecalTexture() {
        const size = 512;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');

        const normCanvas = document.createElement('canvas');
        normCanvas.width = normCanvas.height = size;
        const nCtx = normCanvas.getContext('2d');
        nCtx.fillStyle = 'rgb(128, 128, 255)';
        nCtx.fillRect(0, 0, size, size);

        const cx = size / 2;
        const cy = size / 2;

        // Blender-style organic multi-lobe procedural blood pool using radial noise
        const img = ctx.createImageData(size, size);
        const nImg = nCtx.getImageData(0, 0, size, size);
        const d = img.data;
        const nd = nImg.data;

        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const dx = (x - cx) / (size * 0.42);
                const dy = (y - cy) / (size * 0.42);
                const ang = Math.atan2(dy, dx);
                const r = Math.sqrt(dx * dx + dy * dy);

                // Multi-frequency angular noise for realistic fluid puddle edge
                const edgeNoise =
                    0.16 * Math.sin(ang * 3.0 + 0.7) +
                    0.10 * Math.cos(ang * 7.0 - 1.3) +
                    0.06 * Math.sin(ang * 13.0 + 2.1) +
                    0.04 * Math.cos(ang * 21.0);

                const threshold = 0.62 + edgeNoise;
                const idx = (y * size + x) * 4;

                if (r < threshold) {
                    const edgeFactor = THREE.MathUtils.clamp((threshold - r) / 0.14, 0, 1);
                    const coreFactor = THREE.MathUtils.clamp(1.0 - r / threshold, 0, 1);

                    // Rich vivid crimson blood -> deeper arterial core (clearly visible on dark asphalt)
                    d[idx] = Math.round(THREE.MathUtils.lerp(195, 115, coreFactor));
                    d[idx + 1] = Math.round(THREE.MathUtils.lerp(12, 4, coreFactor));
                    d[idx + 2] = Math.round(THREE.MathUtils.lerp(18, 8, coreFactor));
                    d[idx + 3] = Math.round(edgeFactor * 250);

                    // Raised fluid meniscus normal along the puddle rim
                    const rimSlope = (1.0 - edgeFactor) * 48.0;
                    nd[idx] = THREE.MathUtils.clamp(128 - Math.cos(ang) * rimSlope, 60, 196);
                    nd[idx + 1] = THREE.MathUtils.clamp(128 - Math.sin(ang) * rimSlope, 60, 196);
                    nd[idx + 2] = 255;
                    nd[idx + 3] = 255;
                } else {
                    d[idx + 3] = 0;
                    nd[idx] = 128;
                    nd[idx + 1] = 128;
                    nd[idx + 2] = 255;
                    nd[idx + 3] = 255;
                }
            }
        }
        ctx.putImageData(img, 0, 0);
        nCtx.putImageData(nImg, 0, 0);

        // Satellite arterial droplets around main pool
        for (let i = 0; i < 28; i++) {
            const ang = Math.random() * Math.PI * 2;
            const dist = 120 + Math.random() * 115;
            const rad = 3 + Math.random() * 11;
            ctx.fillStyle = `rgba(${72 + Math.floor(Math.random() * 48)}, 2, 5, ${0.78 + Math.random() * 0.2})`;
            ctx.beginPath();
            ctx.ellipse(
                cx + Math.cos(ang) * dist,
                cy + Math.sin(ang) * dist,
                rad * 1.6,
                rad * 0.65,
                ang,
                0,
                Math.PI * 2
            );
            ctx.fill();
        }

        const map = new THREE.CanvasTexture(canvas);
        map.colorSpace = THREE.SRGBColorSpace;
        const normalMap = new THREE.CanvasTexture(normCanvas);
        return { map, normalMap };
    }

    static createClothNormalMap() {
        const size = 128;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext('2d');
        const img = ctx.createImageData(size, size);
        for (let y = 0; y < size; y++) {
            for (let x = 0; x < size; x++) {
                const i = (y * size + x) * 4;
                const wx = Math.sin(x * 1.57) * 18;
                const wy = Math.cos(y * 1.57) * 18;
                img.data[i] = 128 + wx;
                img.data[i + 1] = 128 + wy;
                img.data[i + 2] = 255;
                img.data[i + 3] = 255;
            }
        }
        ctx.putImageData(img, 0, 0);
        const tex = new THREE.CanvasTexture(canvas);
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(6, 6);
        return tex;
    }
}
