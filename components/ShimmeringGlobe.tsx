'use client';

import React, { useEffect, useRef } from 'react';

interface GlobeDot {
  lat: number;
  lon: number;
  size: number;
  brightness: number;
  phase: number;
  speed: number;
  isCoastal: boolean;
}

interface ProxyHub {
  name: string;
  lat: number;
  lon: number;
  accent: 'cyan' | 'orange';
  pulseOffset: number;
}

interface RelayArc {
  from: number;
  to: number;
  speed: number;
  offset: number;
}

// Major global proxy hubs that actively blink across the globe
const PROXY_HUBS: ProxyHub[] = [
  { name: 'New York', lat: 40.71, lon: -74.0, accent: 'orange', pulseOffset: 0.0 },
  { name: 'Ashburn', lat: 39.04, lon: -77.49, accent: 'cyan', pulseOffset: 0.7 },
  { name: 'Miami', lat: 25.76, lon: -80.19, accent: 'cyan', pulseOffset: 1.4 },
  { name: 'San Francisco', lat: 37.77, lon: -122.42, accent: 'orange', pulseOffset: 2.1 },
  { name: 'Toronto', lat: 43.65, lon: -79.38, accent: 'cyan', pulseOffset: 2.8 },
  { name: 'São Paulo', lat: -23.55, lon: -46.63, accent: 'orange', pulseOffset: 3.5 },
  { name: 'Bogotá', lat: 4.71, lon: -74.07, accent: 'cyan', pulseOffset: 4.2 },
  { name: 'London', lat: 51.51, lon: -0.13, accent: 'orange', pulseOffset: 0.4 },
  { name: 'Frankfurt', lat: 50.11, lon: 8.68, accent: 'cyan', pulseOffset: 1.2 },
  { name: 'Amsterdam', lat: 52.37, lon: 4.9, accent: 'cyan', pulseOffset: 1.9 },
  { name: 'Madrid', lat: 40.42, lon: -3.7, accent: 'cyan', pulseOffset: 2.6 },
  { name: 'Lagos', lat: 6.52, lon: 3.38, accent: 'orange', pulseOffset: 3.1 },
  { name: 'Johannesburg', lat: -26.2, lon: 28.04, accent: 'cyan', pulseOffset: 3.9 },
  { name: 'Dubai', lat: 25.2, lon: 55.27, accent: 'cyan', pulseOffset: 4.6 },
  { name: 'Mumbai', lat: 19.08, lon: 72.88, accent: 'orange', pulseOffset: 5.1 },
  { name: 'Singapore', lat: 1.35, lon: 103.82, accent: 'orange', pulseOffset: 0.9 },
  { name: 'Tokyo', lat: 35.68, lon: 139.69, accent: 'cyan', pulseOffset: 1.7 },
  { name: 'Sydney', lat: -33.87, lon: 151.21, accent: 'cyan', pulseOffset: 2.4 },
];

const RELAY_ARCS: RelayArc[] = [
  { from: 0, to: 7, speed: 0.22, offset: 0.0 },
  { from: 7, to: 8, speed: 0.28, offset: 0.3 },
  { from: 1, to: 5, speed: 0.19, offset: 0.5 },
  { from: 8, to: 11, speed: 0.24, offset: 0.7 },
  { from: 11, to: 15, speed: 0.2, offset: 0.2 },
  { from: 15, to: 16, speed: 0.26, offset: 0.6 },
  { from: 3, to: 16, speed: 0.17, offset: 0.85 },
  { from: 7, to: 14, speed: 0.21, offset: 0.45 },
];

// Deterministic PRNG so continent dot clusters look realistic and consistent every frame
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Compact landmask approximation (rectangular & elliptical continental regions)
function isLand(lat: number, lon: number): { land: boolean; coastal: boolean } {
  const regions: Array<[number, number, number, number, number]> = [
    // [latMin, latMax, lonMin, lonMax, densityWeight]
    // North America
    [48, 69, -140, -60, 0.92],
    [30, 50, -125, -67, 1.0],
    [18, 32, -112, -82, 0.88],
    [8, 20, -94, -77, 0.82],
    [60, 76, -54, -20, 0.75], // Greenland
    // South America
    [-5, 11, -80, -50, 0.95],
    [-24, -4, -78, -35, 1.0],
    [-42, -23, -73, -53, 0.88],
    [-55, -41, -74, -64, 0.82],
    // Europe
    [36, 48, -10, 28, 0.96],
    [47, 60, -8, 40, 1.0],
    [59, 70, 5, 34, 0.85],
    // Africa
    [14, 36, -17, 36, 0.96],
    [-6, 15, -16, 48, 0.95],
    [-34, -5, 12, 40, 0.92],
    [-25, -12, 43, 50, 0.85], // Madagascar
    // Asia & Middle East
    [14, 38, 36, 62, 0.92],
    [8, 35, 68, 92, 0.98], // India
    [20, 52, 92, 128, 1.0], // East Asia
    [50, 72, 40, 145, 0.85], // Northern Asia
    [31, 44, 130, 145, 0.95], // Japan
    [-8, 18, 96, 126, 0.88], // SE Asia
    // Australia & NZ
    [-38, -12, 114, 153, 0.95],
    [-46, -34, 166, 178, 0.85],
  ];

  for (const [latMin, latMax, lonMin, lonMax] of regions) {
    if (lat >= latMin && lat <= latMax && lon >= lonMin && lon <= lonMax) {
      // Soft elliptical edge shaping for organic continental contours
      const latMid = (latMin + latMax) / 2;
      const lonMid = (lonMin + lonMax) / 2;
      const latRad = (latMax - latMin) / 2;
      const lonRad = (lonMax - lonMin) / 2;
      const d =
        Math.pow((lat - latMid) / (latRad * 1.18), 2) +
        Math.pow((lon - lonMid) / (lonRad * 1.18), 2);
      if (d <= 1.0) {
        return { land: true, coastal: d > 0.62 };
      }
    }
  }
  return { land: false, coastal: false };
}

function buildGlobeDots(): GlobeDot[] {
  const rand = mulberry32(20261216);
  const dots: GlobeDot[] = [];

  // 1. Fibonacci sphere distribution for even surface coverage
  const totalSamples = 6400;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < totalSamples; i += 1) {
    const y = 1 - (i / (totalSamples - 1)) * 2;
    const theta = goldenAngle * i;
    const lat = Math.asin(y) * (180 / Math.PI);
    const lon = ((((theta * 180) / Math.PI) % 360) + 540) % 360 - 180;
    const { land, coastal } = isLand(lat, lon);

    if (land) {
      dots.push({
        lat: lat + (rand() - 0.5) * 0.9,
        lon: lon + (rand() - 0.5) * 1.1,
        size: coastal ? 1.15 + rand() * 0.9 : 0.8 + rand() * 0.85,
        brightness: coastal ? 0.68 + rand() * 0.32 : 0.38 + rand() * 0.45,
        phase: rand() * Math.PI * 2,
        speed: 0.7 + rand() * 1.8,
        isCoastal: coastal,
      });
    } else if (rand() < 0.065) {
      // Sparse faint ocean grid dots so curved globe silhouette stays crisp
      dots.push({
        lat,
        lon,
        size: 0.65,
        brightness: 0.14 + rand() * 0.1,
        phase: rand() * Math.PI * 2,
        speed: 0.4 + rand() * 0.6,
        isCoastal: false,
      });
    }
  }

  // 2. Dense sparkling city light clusters around each proxy hub (matches reference aesthetic)
  for (const hub of PROXY_HUBS) {
    for (let k = 0; k < 22; k += 1) {
      const spread = 1.2 + rand() * 4.5;
      const angle = rand() * Math.PI * 2;
      dots.push({
        lat: Math.max(-85, Math.min(85, hub.lat + Math.sin(angle) * spread)),
        lon: hub.lon + Math.cos(angle) * spread * 1.2,
        size: 0.9 + rand() * 1.15,
        brightness: 0.6 + rand() * 0.4,
        phase: rand() * Math.PI * 2,
        speed: 1.2 + rand() * 2.2,
        isCoastal: true,
      });
    }
  }

  return dots;
}

const DEG2RAD = Math.PI / 180;

function projectPoint(
  latDeg: number,
  lonDeg: number,
  rotLon: number,
  tiltLat: number,
  cx: number,
  cy: number,
  radius: number
): { x: number; y: number; z: number } {
  const lat = latDeg * DEG2RAD;
  const lon = lonDeg * DEG2RAD + rotLon;

  const cosLat = Math.cos(lat);
  const x0 = cosLat * Math.sin(lon);
  const y0 = Math.sin(lat);
  const z0 = cosLat * Math.cos(lon);

  const cosT = Math.cos(tiltLat);
  const sinT = Math.sin(tiltLat);
  const y1 = y0 * cosT - z0 * sinT;
  const z1 = y0 * sinT + z0 * cosT;

  return {
    x: cx + x0 * radius,
    y: cy - y1 * radius,
    z: z1,
  };
}

interface ShimmeringGlobeProps {
  darkMode: boolean;
}

export default function ShimmeringGlobe({ darkMode }: ShimmeringGlobeProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const darkRef = useRef(darkMode);

  useEffect(() => {
    darkRef.current = darkMode;
  }, [darkMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dots = buildGlobeDots();
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    const tiltLat = 16 * DEG2RAD;
    const startTs = performance.now();

    const drawFrame = (now: number) => {
      const elapsedSec = (now - startTs) / 1000;
      const rotLon = 0.85 + (reducedMotion ? 0 : elapsedSec * 0.085);
      const isDark = darkRef.current;

      ctx.clearRect(0, 0, width, height);

      // Half-globe framing positioned along the left horizon (inspired by reference image)
      const isNarrow = width < 768;
      const radius = isNarrow
        ? Math.min(width * 0.72, height * 0.44)
        : Math.min(width * 0.44, height * 0.64);
      const cx = isNarrow ? width * 0.12 : width * 0.14;
      const cy = isNarrow ? height * 0.34 : height * 0.5;

      // 1. Subtle deep-space ambient sphere glow & limb halo
      const haloGrad = ctx.createRadialGradient(
        cx + radius * 0.25,
        cy - radius * 0.15,
        radius * 0.65,
        cx,
        cy,
        radius * 1.18
      );
      if (isDark) {
        haloGrad.addColorStop(0, 'rgba(14, 165, 233, 0.04)');
        haloGrad.addColorStop(0.76, 'rgba(56, 189, 248, 0.11)');
        haloGrad.addColorStop(0.88, 'rgba(125, 211, 252, 0.16)');
        haloGrad.addColorStop(1, 'rgba(5, 11, 20, 0)');
      } else {
        haloGrad.addColorStop(0, 'rgba(14, 165, 233, 0.02)');
        haloGrad.addColorStop(0.8, 'rgba(14, 165, 233, 0.07)');
        haloGrad.addColorStop(1, 'rgba(248, 250, 252, 0)');
      }
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.18, 0, Math.PI * 2);
      ctx.fill();

      // 2. Dark translucent sphere body with crisp atmospheric rim
      const bodyGrad = ctx.createRadialGradient(
        cx - radius * 0.35,
        cy - radius * 0.2,
        radius * 0.1,
        cx,
        cy,
        radius
      );
      if (isDark) {
        bodyGrad.addColorStop(0, 'rgba(7, 15, 29, 0.55)');
        bodyGrad.addColorStop(0.82, 'rgba(8, 21, 40, 0.72)');
        bodyGrad.addColorStop(0.96, 'rgba(56, 189, 248, 0.28)');
        bodyGrad.addColorStop(1, 'rgba(186, 230, 253, 0.52)');
      } else {
        bodyGrad.addColorStop(0, 'rgba(226, 232, 240, 0.24)');
        bodyGrad.addColorStop(0.88, 'rgba(186, 230, 253, 0.22)');
        bodyGrad.addColorStop(1, 'rgba(14, 165, 233, 0.32)');
      }
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      // 3. Shimmering dotted continents & coastlines
      for (let i = 0; i < dots.length; i += 1) {
        const d = dots[i];
        const p = projectPoint(d.lat, d.lon, rotLon, tiltLat, cx, cy, radius);
        if (p.z < -0.08) continue;

        const depthFactor = Math.max(0, Math.min(1, (p.z + 0.08) / 1.08));
        // Fresnel rim glow intensifies dots near the curved horizon edge
        const rimBoost = Math.pow(1 - Math.abs(p.z), 2.4) * 0.55;
        const shimmer = reducedMotion
          ? 0.85
          : 0.65 + 0.35 * Math.sin(elapsedSec * d.speed + d.phase);
        const alpha = Math.min(
          0.95,
          (d.brightness * depthFactor * shimmer + rimBoost * d.brightness) * (isDark ? 0.92 : 0.42)
        );
        if (alpha < 0.04) continue;

        const dotRadius = d.size * (0.65 + depthFactor * 0.45);
        if (isDark) {
          ctx.fillStyle =
            d.isCoastal && shimmer > 0.88
              ? `rgba(224, 242, 254, ${alpha.toFixed(3)})`
              : `rgba(96, 198, 255, ${alpha.toFixed(3)})`;
        } else {
          ctx.fillStyle = d.isCoastal
            ? `rgba(2, 132, 199, ${alpha.toFixed(3)})`
            : `rgba(56, 189, 248, ${(alpha * 0.8).toFixed(3)})`;
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, dotRadius, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Curved animated relay arcs hopping between visible global hubs
      const projectedHubs = PROXY_HUBS.map((hub) => ({
        hub,
        ...projectPoint(hub.lat, hub.lon, rotLon, tiltLat, cx, cy, radius),
      }));

      for (const arc of RELAY_ARCS) {
        const a = projectedHubs[arc.from];
        const b = projectedHubs[arc.to];
        if (a.z < 0.05 || b.z < 0.05) continue;

        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        const dx = midX - cx;
        const dy = midY - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const lift = radius * 0.14;
        const ctrlX = midX + (dx / dist) * lift;
        const ctrlY = midY + (dy / dist) * lift;

        const visibility = Math.min(a.z, b.z);
        ctx.strokeStyle = isDark
          ? `rgba(56, 189, 248, ${(0.22 * visibility).toFixed(3)})`
          : `rgba(14, 165, 233, ${(0.18 * visibility).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(ctrlX, ctrlY, b.x, b.y);
        ctx.stroke();

        // Animated light packet traveling along the relay hop
        if (!reducedMotion) {
          const t = (elapsedSec * arc.speed + arc.offset) % 1;
          const inv = 1 - t;
          const px = inv * inv * a.x + 2 * inv * t * ctrlX + t * t * b.x;
          const py = inv * inv * a.y + 2 * inv * t * ctrlY + t * t * b.y;
          ctx.fillStyle = isDark
            ? `rgba(249, 115, 22, ${(0.95 * visibility).toFixed(3)})`
            : `rgba(234, 88, 12, ${(0.75 * visibility).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Blinking global proxy node beacons with expanding pulse rings
      for (const item of projectedHubs) {
        if (item.z < 0.06) continue;
        const vis = Math.min(1, item.z * 1.35);
        const cycle = reducedMotion ? 0.35 : (elapsedSec * 0.65 + item.hub.pulseOffset) % 1;
        const ringRadius = 3 + cycle * 15;
        const ringAlpha = (1 - cycle) * vis * (isDark ? 0.72 : 0.45);
        const isOrange = item.hub.accent === 'orange';

        // Expanding pulse ring
        ctx.strokeStyle = isOrange
          ? `rgba(249, 115, 22, ${ringAlpha.toFixed(3)})`
          : `rgba(125, 211, 252, ${ringAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(item.x, item.y, ringRadius, 0, Math.PI * 2);
        ctx.stroke();

        // Soft beacon glow
        const coreBlink = reducedMotion
          ? 0.9
          : 0.65 + 0.35 * Math.sin(elapsedSec * 3.4 + item.hub.pulseOffset * 2);
        const glowGrad = ctx.createRadialGradient(
          item.x,
          item.y,
          0.5,
          item.x,
          item.y,
          7.5
        );
        if (isOrange) {
          glowGrad.addColorStop(0, `rgba(255, 237, 213, ${(0.95 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(0.45, `rgba(249, 115, 22, ${(0.75 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
        } else {
          glowGrad.addColorStop(0, `rgba(240, 249, 255, ${(0.95 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(0.45, `rgba(56, 189, 248, ${(0.75 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        }
        ctx.fillStyle = glowGrad;
        ctx.beginPath();
        ctx.arc(item.x, item.y, 7.5, 0, Math.PI * 2);
        ctx.fill();

        // Crisp center dot
        ctx.fillStyle = isOrange
          ? `rgba(255, 247, 237, ${(vis * coreBlink).toFixed(3)})`
          : `rgba(240, 249, 255, ${(vis * coreBlink).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(item.x, item.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    if (reducedMotion) {
      drawFrame(performance.now());
    } else {
      const loop = (ts: number) => {
        if (!document.hidden) {
          drawFrame(ts);
        }
        rafId = window.requestAnimationFrame(loop);
      };
      rafId = window.requestAnimationFrame(loop);
    }

    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 h-full w-full select-none"
    />
  );
}
