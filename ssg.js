class SecureSeedGenerator {
    static SEED_HEX_LENGTH = 96; 

    static bytesToHex(bytes) {
        return Array.from(bytes)
            .map(b => b.toString(16).padStart(2, "0"))
            .join("");
    }

    static zeroize(arr) {
        if (arr && (arr instanceof Uint8Array || arr instanceof Uint16Array || arr instanceof Uint32Array)) {
            arr.fill(0);
        }
    }

    static healthCheck(bytes) {
        if (bytes.length < 512) return false;

        let cur = 1;
        for (let i = 1; i < bytes.length; i++) {
            if (bytes[i] === bytes[i - 1]) {
                if (++cur > 28) return false;
            } else {
                cur = 1;
            }
        }

        let ones = 0;
        const sample = Math.min(bytes.length, 4096);
        for (let i = 0; i < sample; i++) {
            let b = bytes[i];
            ones += (b & 1) + ((b >> 1) & 1) + ((b >> 2) & 1) + ((b >> 3) & 1) +
                    ((b >> 4) & 1) + ((b >> 5) & 1) + ((b >> 6) & 1) + ((b >> 7) & 1);
        }
        const ratio = ones / (sample * 8);
        if (ratio < 0.42 || ratio > 0.58) return false;

        const freq = new Uint32Array(256);
        const len = Math.min(bytes.length, 1024);
        for (let i = 0; i < len; i++) freq[bytes[i]]++;
        let chi2 = 0;
        const expected = len / 256;
        for (let i = 0; i < 256; i++) {
            const d = freq[i] - expected;
            chi2 += (d * d) / expected;
        }
        if (chi2 > 380) return false;

        return true;
    }

    
    static async collectGPU() {
        try {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 256;
            const gl = canvas.getContext("webgl", {
                antialias: false,
                preserveDrawingBuffer: false,
                powerPreference: "high-performance"
            });
            if (!gl) return new Uint8Array(0);

            const vs = gl.createShader(gl.VERTEX_SHADER);
            gl.shaderSource(vs, `attribute vec2 p; void main(){gl_Position=vec4(p,0,1);}`);
            gl.compileShader(vs);

            const fs = gl.createShader(gl.FRAGMENT_SHADER);
            gl.shaderSource(fs, `
                precision highp float;
                uniform float u_time;
                uniform float u_entropy1;
                uniform float u_entropy2;
                uniform float u_entropy3;
                uniform vec2  u_seed;

                float hash(vec2 p) {
                    p = fract(p * vec2(123.34, 456.21));
                    p += dot(p, p + 45.32);
                    return fract(p.x * p.y);
                }

                void main() {
                    vec2 uv = gl_FragCoord.xy / 256.0;
                    vec2 p = uv * 7.0 
                           + u_seed 
                           + vec2(u_entropy1, u_entropy2) * 0.01
                           + vec2(u_time * 0.0007, u_entropy3 * 0.001);

                    float n = hash(p);
                    n = hash(vec2(n + u_time * 0.001, n * 13.7 + u_entropy1));
                    n = hash(vec2(n * 31.1 + u_entropy2, n + u_entropy3));

                    for (int i = 0; i < 6; i++) {
                        n = fract(n * 17.13 + hash(p + float(i) * 0.13));
                    }

                    gl_FragColor = vec4(
                        n,
                        fract(n * 13.7 + u_entropy1),
                        fract(n * 31.1 + u_entropy2),
                        fract(n * 57.3 + u_entropy3)
                    );
                }
            `);
            gl.compileShader(fs);

            const prog = gl.createProgram();
            gl.attachShader(prog, vs);
            gl.attachShader(prog, fs);
            gl.linkProgram(prog);
            gl.useProgram(prog);

            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(prog, "p");
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

            const uTime  = gl.getUniformLocation(prog, "u_time");
            const uEnt1  = gl.getUniformLocation(prog, "u_entropy1");
            const uEnt2  = gl.getUniformLocation(prog, "u_entropy2");
            const uEnt3  = gl.getUniformLocation(prog, "u_entropy3");
            const uSeed  = gl.getUniformLocation(prog, "u_seed");

            const frames = [];
            for (let i = 0; i < 6; i++) {
                const t0 = performance.now();
                const ent1 = t0 * 12.9898;
                const ent2 = (t0 % 1) * 1e6 + (Date.now() % 10000);
                const ent3 = performance.now() * 78.233;
                const seedX = (t0 * 45.32) % 100;
                const seedY = (t0 * 67.89) % 100;

                gl.uniform1f(uTime, t0);
                gl.uniform1f(uEnt1, ent1);
                gl.uniform1f(uEnt2, ent2);
                gl.uniform1f(uEnt3, ent3);
                gl.uniform2f(uSeed, seedX, seedY);

                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                gl.finish();
                const t1 = performance.now();

                const pixels = new Uint8Array(256 * 256 * 4);
                gl.readPixels(0, 0, 256, 256, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

                const slice = pixels.subarray(0, 1536);
                const timing = new Uint8Array(new Float64Array([t1 - t0, t1, ent1, ent3]).buffer);

                const combined = new Uint8Array(slice.length + timing.length);
                combined.set(slice);
                combined.set(timing, slice.length);
                frames.push(combined);
            }

            const totalLen = frames.reduce((s, f) => s + f.length, 0);
            const out = new Uint8Array(totalLen);
            let offset = 0;
            for (const f of frames) {
                out.set(f, offset);
                offset += f.length;
            }
            return out;
        } catch {
            return new Uint8Array(0);
        }
    }

    
    static async collectAudio(ms = 400) {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return new Uint8Array(0);

            const ctx = new AudioCtx();
            if (ctx.state === "suspended") {
                await ctx.resume();
            }

            const analyser = ctx.createAnalyser();
            analyser.fftSize = 4096;
            analyser.smoothingTimeConstant = 0;

            const bufferSize = Math.floor(ctx.sampleRate * 0.5);
            const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
            const data = noiseBuffer.getChannelData(0);

            const tBase = performance.now();
            for (let i = 0; i < bufferSize; i++) {
                data[i] = Math.sin(i * 0.0007 + tBase * 0.001) * 0.00035;
            }

            const noise = ctx.createBufferSource();
            noise.buffer = noiseBuffer;
            noise.loop = true;

            const gain = ctx.createGain();
            gain.gain.value = 0.7;

            noise.connect(gain);
            gain.connect(analyser);

            noise.start();

            const freqData = new Uint8Array(analyser.frequencyBinCount);
            const timeData = new Uint8Array(analyser.fftSize);
            const samples = [];
            const start = performance.now();

            while (performance.now() - start < ms) {
                analyser.getByteFrequencyData(freqData);
                analyser.getByteTimeDomainData(timeData);

                samples.push(...timeData.subarray(0, 320));
                samples.push(...freqData.subarray(0, 80));

                samples.push(
                    ...(new Uint8Array(new Float64Array([
                        performance.now(),
                        (performance.now() % 1) * 1e6
                    ]).buffer))
                );

                await new Promise(r => setTimeout(r, 3));
            }

            noise.stop();
            await ctx.close();
            return new Uint8Array(samples);
        } catch (err) {
            console.warn("Audio entropy collection failed:", err);
            return new Uint8Array(0);
        }
    }

    
    static collectUserInput(opts = {}) {
        const {
            mandatory = false,
            minEvents = mandatory ? 120 : 40,
            minTimeMs = mandatory ? 3500 : 1800,
            maxTimeMs = mandatory ? 12000 : 4000,
            minDistance = mandatory ? 600 : 0
        } = opts;

        return new Promise(resolve => {
            const events = [];
            let totalDistance = 0;
            let lastX = null, lastY = null;
            const positions = new Set();
            const startTime = performance.now();
            let finished = false;

            const cleanup = () => {
                document.removeEventListener("pointermove", handler);
                document.removeEventListener("mousemove", handler);
                document.removeEventListener("touchmove", handler);
            };

            const finish = (usedFallback = false) => {
                if (finished) return;
                finished = true;
                cleanup();
                resolve({
                    data: events.join("|"),
                    usedFallback,
                    stats: {
                        events: events.length,
                        distance: Math.round(totalDistance),
                        uniquePositions: positions.size,
                        durationMs: Math.round(performance.now() - startTime)
                    }
                });
            };

            const handler = e => {
                const p = e.touches ? e.touches[0] : e;
                const x = p.clientX | 0;
                const y = p.clientY | 0;

                if (lastX !== null) {
                    const dx = x - lastX;
                    const dy = y - lastY;
                    totalDistance += Math.sqrt(dx * dx + dy * dy);
                }
                lastX = x;
                lastY = y;
                positions.add(`${x >> 3},${y >> 3}`); 

                events.push(
                    `${x},${y},${e.timeStamp|0},${performance.now()},` +
                    `${p.pressure||0},${e.pointerType||0},${e.movementX||0},${e.movementY||0}`
                );
            };

            document.addEventListener("pointermove", handler, { passive: true });
            document.addEventListener("mousemove", handler, { passive: true });
            document.addEventListener("touchmove", handler, { passive: true });

            
            const checker = setInterval(() => {
                const elapsed = performance.now() - startTime;
                const enoughEvents = events.length >= minEvents;
                const enoughTime = elapsed >= minTimeMs;
                const enoughDistance = totalDistance >= minDistance;

                if (enoughEvents && enoughTime && enoughDistance) {
                    clearInterval(checker);
                    
                    setTimeout(() => finish(false), 400);
                }

                if (elapsed >= maxTimeMs) {
                    clearInterval(checker);
                    if (mandatory && (events.length < minEvents || totalDistance < minDistance)) {
                        
                        finish(true); 
                    } else {
                        finish(false);
                    }
                }
            }, 150);

            
            setTimeout(() => {
                clearInterval(checker);
                if (!finished) {
                    if (mandatory && events.length < minEvents) {
                        finish(true);
                    } else {
                        finish(false);
                    }
                }
            }, maxTimeMs + 500);
        });
    }

    
    static collectCPUJitter(samples = 3072) {
        const out = [];
        const arr = new Float64Array(64);
        let dummy = 0;

        const randInt = (min, max) => {
            const r = (performance.now() * 12.9898 + dummy * 78.233) % 1;
            return min + Math.floor(r * (max - min + 1));
        };

        for (let i = 0; i < samples; i++) {
            const t1 = performance.now();
            const loadA = randInt(18, 80);
            const loadB = randInt(10, 28);
            const loadC = randInt(8, 22);
            let x = t1;

            for (let j = 0; j < loadA; j++) {
                x = Math.sin(x + j) * Math.cos(i - j);
                x = (x * 1.0000001 + j) % 1000;
                dummy ^= (j * i) | (dummy << 1);
            }
            for (let k = 0; k < loadB; k++) {
                arr[k % 64] = x + k * i;
                x += arr[(k * 7) % 64];
            }
            for (let m = 0; m < loadC; m++) {
                if ((dummy + m + i) & 1) {
                    x = Math.sqrt(Math.abs(x) + 0.0001);
                } else {
                    x = Math.exp(x * 0.00001);
                }
                dummy = (dummy * 1103515245 + 12345) & 0x7fffffff;
            }

            const t2 = performance.now();
            out.push((t2 - t1) * 1e6, x, dummy, t2);
        }

        const finalLoad = randInt(1500, 4000);
        const t3 = performance.now();
        let y = 0;
        for (let n = 0; n < finalLoad; n++) {
            y += Math.sin(n * t3) * Math.cos(n);
            if ((n & 15) === 0) dummy ^= n;
        }
        out.push((performance.now() - t3) * 1e6, y, finalLoad);

        return out.join("|");
    }

    static async generateMaxSeed(maxRetries = 5, options = {}) {
        const mandatoryUserInput = !!options.mandatoryUserInput;
        const start = performance.now();

        for (let attempt = 0; attempt < maxRetries; attempt++) {
            const pool = crypto.getRandomValues(new Uint8Array(4096));

            const inject = (data) => {
                let bytes;
                if (typeof data === "string") {
                    bytes = new TextEncoder().encode(data);
                } else if (data instanceof Uint8Array) {
                    bytes = data;
                } else {
                    return;
                }
                for (let i = 0; i < bytes.length && i < pool.length; i++) {
                    pool[i] ^= bytes[i];
                }
            };

            const userOpts = {
                mandatory: mandatoryUserInput,
                minEvents: options.minEvents,
                minTimeMs: options.minTimeMs,
                maxTimeMs: options.maxTimeMs,
                minDistance: options.minDistance
            };

            const [gpu, audio, user, jitter] = await Promise.all([
                this.collectGPU(),
                this.collectAudio(400),
                this.collectUserInput(userOpts),
                Promise.resolve(this.collectCPUJitter(3072))
            ]);

            
            if (mandatoryUserInput && user.usedFallback) {
                console.warn(`Mandatory user input not satisfied (attempt ${attempt + 1})`, user.stats);
                this.zeroize(pool);
                continue;
            }

            inject(gpu);
            inject(audio);
            inject(user.data);
            inject(jitter);
            inject(`d:${location.origin}|t:${Date.now()}|p:${performance.now()}`);

            if (!this.healthCheck(pool)) {
                console.warn(`Health check failed (attempt ${attempt + 1})`);
                this.zeroize(pool);
                continue;
            }

            const master = new Uint8Array(
                await crypto.subtle.digest("SHA-384", pool)
            );
            this.zeroize(pool);

            const hkdfKey = await crypto.subtle.importKey(
                "raw", master,
                { name: "HKDF", hash: "SHA-384" },
                false, ["deriveBits"]
            );

            const seed = new Uint8Array(
                await crypto.subtle.deriveBits({
                    name: "HKDF",
                    salt: new TextEncoder().encode("SecureSeedGenerator-v2|Offline"),
                    info: new TextEncoder().encode("AnneAcc-Seed-v21|384"),
                    hash: "SHA-384"
                }, hkdfKey, this.SEED_HEX_LENGTH * 4)
            );

            this.zeroize(master);

            return {
                seed: this.bytesToHex(seed),
                length: this.SEED_HEX_LENGTH,
                bits: this.SEED_HEX_LENGTH * 4,
                source: mandatoryUserInput ? "hardened_hybrid_v2_max_mandatory" : "hardened_hybrid_v2_max",
                entropyEstimate: "high (OS + GPU + Audio + User/Timing + CPU)",
                healthCheckPassed: true,
                retriesUsed: attempt + 1,
                generationTimeSeconds: +((performance.now() - start) / 1000).toFixed(2),
                sourceBreakdown: {
                    gpu: gpu.length > 0,
                    audio: audio.length > 0,
                    userInput: !user.usedFallback,
                    mandatoryUserInput,
                    userStats: user.stats,
                    cpuJitter: true,
                    osBase: true
                }
            };
        }

        console.warn("All retries exhausted – using robust fallback");
        return this.fallbackGenerate(start);
    }

    static async fallbackGenerate(startTime = performance.now()) {
        const pool = crypto.getRandomValues(new Uint8Array(4096));

        const inject = (data) => {
            let bytes;
            if (typeof data === "string") {
                bytes = new TextEncoder().encode(data);
            } else if (data instanceof Uint8Array) {
                bytes = data;
            } else {
                return;
            }
            for (let i = 0; i < bytes.length && i < pool.length; i++) {
                pool[i] ^= bytes[i];
            }
        };

        inject(this.collectCPUJitter(4096));
        inject(`fallback|${Date.now()}|${performance.now()}|${navigator.hardwareConcurrency || 0}`);

        const master = new Uint8Array(
            await crypto.subtle.digest("SHA-384", pool)
        );
        this.zeroize(pool);

        const hkdfKey = await crypto.subtle.importKey(
            "raw", master,
            { name: "HKDF", hash: "SHA-384" },
            false, ["deriveBits"]
        );

        const seed = new Uint8Array(
            await crypto.subtle.deriveBits({
                name: "HKDF",
                salt: new TextEncoder().encode("SecureSeedGenerator-v2|Fallback"),
                info: new TextEncoder().encode("AnneAcc-Seed-v21|Fallback"),
                hash: "SHA-384"
            }, hkdfKey, this.SEED_HEX_LENGTH * 4)
        );

        this.zeroize(master);

        return {
            seed: this.bytesToHex(seed),
            length: this.SEED_HEX_LENGTH,
            bits: this.SEED_HEX_LENGTH * 4,
            source: "hardened_fallback",
            entropyEstimate: "medium-high (OS + heavy jitter)",
            healthCheckPassed: false,
            retriesUsed: 0,
            generationTimeSeconds: +((performance.now() - startTime) / 1000).toFixed(2)
        };
    }

     /**
     * @param {Object|boolean} [options]
     *
     * Examples:
     *   generateAutoSeed()
     *   generateAutoSeed(true)
     *   generateAutoSeed({ mandatoryUserInput: true })
     *   generateAutoSeed({
     *     mandatoryUserInput: true,
     *     minEvents: 150,
     *     minTimeMs: 4000,
     *     maxTimeMs: 15000,
     *     minDistance: 800
     *   })
     */
    
    static async generateAutoSeed(options = {}) {
        let opts = {};
        if (typeof options === "boolean") {
            opts.mandatoryUserInput = options;
        } else if (options && typeof options === "object") {
            opts = { ...options };
        }

        return this.generateMaxSeed(5, opts);
    }
}
