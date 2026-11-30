/**
 * Procedural Web Audio Synthesizer for GTA Street Combat
 * Synthesizes bone-crunching punches, heavy kicks, metal pipe clangs, knife slashes,
 * block thuds, slow-motion adrenaline bass drops, and GTA V "WASTED" boom.
 */
export class SoundEngine {
    constructor() {
        this.ctx = null;
    }

    init() {
        if (!this.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (AudioCtx) {
                this.ctx = new AudioCtx();
            }
        }
        if (this.ctx && this.ctx.state === 'suspended') {
            this.ctx.resume();
        }
    }

    playGunshot() {
        if (!this.ctx) return;
        const now = this.ctx.currentTime;

        // Gunshot punchy low-end explosion
        const osc = this.ctx.createOscillator();
        const oscGain = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.exponentialRampToValueAtTime(32, now + 0.22);
        oscGain.gain.setValueAtTime(0.85, now);
        oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
        osc.connect(oscGain);
        oscGain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.24);

        // High crack transient
        const dur = 0.28;
        const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * dur, this.ctx.sampleRate);
        const chan = buf.getChannelData(0);
        for (let i = 0; i < chan.length; i++) {
            chan[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.04));
        }
        const noise = this.ctx.createBufferSource();
        noise.buffer = buf;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.value = 850;
        const noiseGain = this.ctx.createGain();
        noiseGain.gain.setValueAtTime(0.65, now);
        noiseGain.gain.exponentialRampToValueAtTime(0.01, now + dur);
        noise.connect(filter);
        filter.connect(noiseGain);
        noiseGain.connect(this.ctx.destination);
        noise.start(now);
    }

    playWhoosh(pitch = 1.0) {
        if (!this.ctx) return;
        const now = this.ctx.currentTime;
        const bufferSize = this.ctx.sampleRate * 0.16;
        const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufferSize) * Math.PI);
        }

        const noise = this.ctx.createBufferSource();
        noise.buffer = buffer;

        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(380 * pitch, now);
        filter.frequency.exponentialRampToValueAtTime(140 * pitch, now + 0.15);
        filter.Q.value = 2.2;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.24, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.15);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(this.ctx.destination);
        noise.start(now);
    }

    playHit(type = 'punch') {
        if (!this.ctx) return;
        const now = this.ctx.currentTime;

        // Low meaty sub-bass impact thud
        const osc = this.ctx.createOscillator();
        const oscGain = this.ctx.createGain();
        osc.type = type === 'heavy' || type === 'pipe' ? 'triangle' : 'sine';

        const startFreq = type === 'heavy' ? 145 : (type === 'knife' ? 280 : 175);
        osc.frequency.setValueAtTime(startFreq, now);
        osc.frequency.exponentialRampToValueAtTime(34, now + 0.18);

        oscGain.gain.setValueAtTime(type === 'heavy' ? 0.7 : 0.52, now);
        oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

        osc.connect(oscGain);
        oscGain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.2);

        // High-frequency flesh slap / bone crunch transient
        const dur = 0.11;
        const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * dur, this.ctx.sampleRate);
        const chan = buf.getChannelData(0);
        for (let i = 0; i < chan.length; i++) {
            chan[i] = (Math.random() * 2 - 1) * Math.exp(-i / (this.ctx.sampleRate * 0.03));
        }

        const snap = this.ctx.createBufferSource();
        snap.buffer = buf;

        const filter = this.ctx.createBiquadFilter();
        filter.type = type === 'knife' ? 'highpass' : 'bandpass';
        filter.frequency.value = type === 'knife' ? 2200 : 1150;

        const snapGain = this.ctx.createGain();
        snapGain.gain.setValueAtTime(0.42, now);
        snapGain.gain.exponentialRampToValueAtTime(0.01, now + dur);

        snap.connect(filter);
        filter.connect(snapGain);
        snapGain.connect(this.ctx.destination);
        snap.start(now);

        // Metallic ring if pipe or knife
        if (type === 'pipe' || type === 'knife') {
            const metalOsc = this.ctx.createOscillator();
            const metalGain = this.ctx.createGain();
            metalOsc.type = 'square';
            metalOsc.frequency.setValueAtTime(type === 'pipe' ? 880 : 1640, now);
            metalOsc.frequency.exponentialRampToValueAtTime(420, now + 0.22);
            metalGain.gain.setValueAtTime(0.14, now);
            metalGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
            metalOsc.connect(metalGain);
            metalGain.connect(this.ctx.destination);
            metalOsc.start(now);
            metalOsc.stop(now + 0.23);
        }
    }

    playBlock(isParry = false) {
        if (!this.ctx) return;
        const now = this.ctx.currentTime;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = isParry ? 'sawtooth' : 'sine';
        osc.frequency.setValueAtTime(isParry ? 520 : 120, now);
        osc.frequency.exponentialRampToValueAtTime(isParry ? 880 : 55, now + 0.14);
        gain.gain.setValueAtTime(0.35, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 0.16);
    }

    playWasted() {
        if (!this.ctx) return;
        const now = this.ctx.currentTime;
        // Classic GTA V heavy low-end cinematic boom + metallic thud
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(92, now);
        osc.frequency.exponentialRampToValueAtTime(24, now + 1.4);

        const lpf = this.ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.setValueAtTime(240, now);
        lpf.frequency.exponentialRampToValueAtTime(55, now + 1.4);

        gain.gain.setValueAtTime(0.75, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 1.45);

        osc.connect(lpf);
        lpf.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + 1.5);
    }
}
