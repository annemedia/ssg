# ssg
Secure Seed Generator

This is a top-tier pure-JavaScript hybrid entropy harvester. With mandatory genuine user input enforced, on a fully air-gapped machine with a fresh OS and clean browser, it provides excellent practical security for cold-storage seed and key generation and is suitable for high-value use. It remains a software-based collector (not a true or certified TRNG) and retains the inherent limitations of running inside a browser, but the combination of sources, hardening, and guaranteed human entropy makes the practical attack surface extremely small under those conditions.

The design mixes five independent entropy sources into a large pool via XOR, then extracts a 384-bit seed with SHA-384 + HKDF:

1. OS CSPRNG (crypto.getRandomValues) as the strong base
2. GPU rendering noise and scheduling jitter (WebGL with timing-derived uniforms, multiple frames)
3. Audio ADC noise (time-domain + frequency-domain sampling of a near-silent signal)
4. CPU micro-architectural jitter (variable-load loops hitting FPU, integer units, branches, and cache)
5. Mandatory real human pointer/touch movement (enforced minimum events, minimum time, and minimum travel distance)

Statistical health checks (long-run detection, bit-balance, chi-squared) reject suspicious pools and force retries. Critical buffers are zeroized after use.

When mandatory user input is enabled, automated generation is simply blocked.

While it cannot substitute a proper hardware RNG when absolute assurance is required, for real-world air-gapped cold storage the perceived gap is much smaller than most arguments imply.

