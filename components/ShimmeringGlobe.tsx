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

interface InteractiveRipple {
  x: number;
  y: number;
  bornAt: number;
  accent: 'cyan' | 'orange';
}

// 18 global proxy hubs that blink with radar pulses & relay arcs
const PROXY_HUBS: ProxyHub[] = [
  { name: 'New York', lat: 40.71, lon: -74.0, accent: 'orange', pulseOffset: 0.0 },
  { name: 'Ashburn', lat: 39.04, lon: -77.49, accent: 'cyan', pulseOffset: 0.45 },
  { name: 'Miami', lat: 25.76, lon: -80.19, accent: 'cyan', pulseOffset: 0.9 },
  { name: 'San Francisco', lat: 37.77, lon: -122.42, accent: 'orange', pulseOffset: 1.35 },
  { name: 'Toronto', lat: 43.65, lon: -79.38, accent: 'cyan', pulseOffset: 1.8 },
  { name: 'São Paulo', lat: -23.55, lon: -46.63, accent: 'orange', pulseOffset: 2.25 },
  { name: 'Bogotá', lat: 4.71, lon: -74.07, accent: 'cyan', pulseOffset: 2.7 },
  { name: 'London', lat: 51.51, lon: -0.13, accent: 'orange', pulseOffset: 0.3 },
  { name: 'Frankfurt', lat: 50.11, lon: 8.68, accent: 'cyan', pulseOffset: 0.8 },
  { name: 'Amsterdam', lat: 52.37, lon: 4.9, accent: 'cyan', pulseOffset: 1.25 },
  { name: 'Madrid', lat: 40.42, lon: -3.7, accent: 'cyan', pulseOffset: 1.7 },
  { name: 'Lagos', lat: 6.52, lon: 3.38, accent: 'orange', pulseOffset: 2.1 },
  { name: 'Johannesburg', lat: -26.2, lon: 28.04, accent: 'cyan', pulseOffset: 2.55 },
  { name: 'Dubai', lat: 25.2, lon: 55.27, accent: 'cyan', pulseOffset: 3.0 },
  { name: 'Mumbai', lat: 19.08, lon: 72.88, accent: 'orange', pulseOffset: 3.45 },
  { name: 'Singapore', lat: 1.35, lon: 103.82, accent: 'orange', pulseOffset: 0.65 },
  { name: 'Tokyo', lat: 35.68, lon: 139.69, accent: 'cyan', pulseOffset: 1.15 },
  { name: 'Sydney', lat: -33.87, lon: 151.21, accent: 'cyan', pulseOffset: 1.6 },
];

const RELAY_ARCS: RelayArc[] = [
  { from: 0, to: 7, speed: 0.36, offset: 0.0 },
  { from: 7, to: 8, speed: 0.44, offset: 0.25 },
  { from: 1, to: 5, speed: 0.32, offset: 0.5 },
  { from: 8, to: 11, speed: 0.38, offset: 0.7 },
  { from: 11, to: 15, speed: 0.34, offset: 0.15 },
  { from: 15, to: 16, speed: 0.42, offset: 0.55 },
  { from: 3, to: 16, speed: 0.28, offset: 0.8 },
  { from: 7, to: 14, speed: 0.35, offset: 0.4 },
  { from: 0, to: 3, speed: 0.4, offset: 0.62 },
  { from: 14, to: 17, speed: 0.31, offset: 0.1 },
];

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

function isLand(lat: number, lon: number): { land: boolean; coastal: boolean } {
  const regions: Array<[number, number, number, number]> = [
    // North America & Greenland
    [48, 69, -140, -60],
    [30, 50, -125, -67],
    [18, 32, -112, -82],
    [8, 20, -94, -77],
    [60, 76, -54, -20],
    // South America
    [-5, 11, -80, -50],
    [-24, -4, -78, -35],
    [-42, -23, -73, -53],
    [-55, -41, -74, -64],
    // Europe
    [36, 48, -10, 28],
    [47, 60, -8, 40],
    [59, 70, 5, 34],
    // Africa & Madagascar
    [14, 36, -17, 36],
    [-6, 15, -16, 48],
    [-34, -5, 12, 40],
    [-25, -12, 43, 50],
    // Asia, Middle East, Japan, SE Asia
    [14, 38, 36, 62],
    [8, 35, 68, 92],
    [20, 52, 92, 128],
    [50, 72, 40, 145],
    [31, 44, 130, 145],
    [-8, 18, 96, 126],
    // Australia & NZ
    [-38, -12, 114, 153],
    [-46, -34, 166, 178],
  ];

  for (const [latMin, latMax, lonMin, lonMax] of regions) {
    if (lat >= latMin && lat <= latMax && lon >= lonMin && lon <= lonMax) {
      const latMid = (latMin + latMax) / 2;
      const lonMid = (lonMin + lonMax) / 2;
      const latRad = (latMax - latMin) / 2;
      const lonRad = (lonMax - lonMin) / 2;
      const d =
        Math.pow((lat - latMid) / (latRad * 1.18), 2) +
        Math.pow((lon - lonMid) / (lonRad * 1.18), 2);
      if (d <= 1.0) {
        return { land: true, coastal: d > 0.6 };
      }
    }
  }
  return { land: false, coastal: false };
}

function buildGlobeDots(): GlobeDot[] {
  const rand = mulberry32(20261216);
  const dots: GlobeDot[] = [];

  const totalSamples = 5800;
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
        size: coastal ? 1.3 + rand() * 1.05 : 0.9 + rand() * 0.95,
        brightness: coastal ? 0.78 + rand() * 0.22 : 0.45 + rand() * 0.45,
        phase: rand() * Math.PI * 2,
        speed: 1.4 + rand() * 2.4,
        isCoastal: coastal,
      });
    } else if (rand() < 0.065) {
      dots.push({
        lat,
        lon,
        size: 0.72,
        brightness: 0.16 + rand() * 0.12,
        phase: rand() * Math.PI * 2,
        speed: 0.6 + rand() * 0.9,
        isCoastal: false,
      });
    }
  }

  // Sparkling metropolitan proxy clusters around every hub
  for (const hub of PROXY_HUBS) {
    for (let k = 0; k < 24; k += 1) {
      const spread = 1.1 + rand() * 4.6;
      const angle = rand() * Math.PI * 2;
      dots.push({
        lat: Math.max(-85, Math.min(85, hub.lat + Math.sin(angle) * spread)),
        lon: hub.lon + Math.cos(angle) * spread * 1.2,
        size: 1.0 + rand() * 1.25,
        brightness: 0.7 + rand() * 0.3,
        phase: rand() * Math.PI * 2,
        speed: 1.8 + rand() * 2.8,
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
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;

    // Interactive pointer/touch steering & click ripples
    let targetOffsetLon = 0;
    let targetOffsetLat = 0;
    let currentOffsetLon = 0;
    let currentOffsetLat = 0;
    let pointerX = -9999;
    let pointerY = -9999;
    const ripples: InteractiveRipple[] = [];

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

    const handlePointerMove = (e: PointerEvent) => {
      if (width <= 0 || height <= 0) return;
      pointerX = e.clientX;
      pointerY = e.clientY;
      const nx = (e.clientX / width - 0.5) * 2;
      const ny = (e.clientY / height - 0.5) * 2;
      targetOffsetLon = nx * 0.38;
      targetOffsetLat = ny * 0.22;
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
      ripples.push({
        x: e.clientX,
        y: e.clientY,
        bornAt: performance.now(),
        accent: ripples.length % 2 === 0 ? 'orange' : 'cyan',
      });
      if (ripples.length > 8) ripples.shift();
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });

    const startTs = performance.now();
    // Always keep gentle motion alive even if OS sets reduced motion; full speed normally
    const spinRate = prefersReduced ? 0.065 : 0.2;

    const drawFrame = (now: number) => {
      const elapsedSec = (now - startTs) / 1000;
      // Smooth spring damping toward pointer steering
      currentOffsetLon += (targetOffsetLon - currentOffsetLon) * 0.05;
      currentOffsetLat += (targetOffsetLat - currentOffsetLat) * 0.05;

      const rotLon = 0.85 + elapsedSec * spinRate + currentOffsetLon;
      const tiltLat = 15 * DEG2RAD + currentOffsetLat;
      const isDark = darkRef.current;

      ctx.clearRect(0, 0, width, height);

      // Dramatic curved half-globe visible across viewport & behind translucent glass cards
      const isNarrow = width < 768;
      const radius = isNarrow
        ? Math.min(width * 0.82, height * 0.48)
        : Math.min(width * 0.48, height * 0.68);
      const cx = isNarrow ? width * 0.22 : width * 0.22;
      const cy = isNarrow ? height * 0.42 : height * 0.52;

      // 1. Atmospheric outer rim halo
      const haloGrad = ctx.createRadialGradient(
        cx + radius * 0.24,
        cy - radius * 0.14,
        radius * 0.62,
        cx,
        cy,
        radius * 1.22
      );
      if (isDark) {
        haloGrad.addColorStop(0, 'rgba(14, 165, 233, 0.06)');
        haloGrad.addColorStop(0.72, 'rgba(56, 189, 248, 0.18)');
        haloGrad.addColorStop(0.86, 'rgba(125, 211, 252, 0.24)');
        haloGrad.addColorStop(1, 'rgba(5, 11, 20, 0)');
      } else {
        haloGrad.addColorStop(0, 'rgba(14, 165, 233, 0.04)');
        haloGrad.addColorStop(0.78, 'rgba(14, 165, 233, 0.14)');
        haloGrad.addColorStop(0.92, 'rgba(56, 189, 248, 0.12)');
        haloGrad.addColorStop(1, 'rgba(248, 250, 252, 0)');
      }
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.22, 0, Math.PI * 2);
      ctx.fill();

      // 2. Sphere body with crisp curved limb glow
      const bodyGrad = ctx.createRadialGradient(
        cx - radius * 0.32,
        cy - radius * 0.2,
        radius * 0.08,
        cx,
        cy,
        radius
      );
      if (isDark) {
        bodyGrad.addColorStop(0, 'rgba(6, 15, 30, 0.62)');
        bodyGrad.addColorStop(0.8, 'rgba(9, 25, 48, 0.78)');
        bodyGrad.addColorStop(0.95, 'rgba(56, 189, 248, 0.36)');
        bodyGrad.addColorStop(1, 'rgba(224, 242, 254, 0.68)');
      } else {
        bodyGrad.addColorStop(0, 'rgba(224, 242, 254, 0.38)');
        bodyGrad.addColorStop(0.84, 'rgba(186, 230, 253, 0.42)');
        bodyGrad.addColorStop(0.96, 'rgba(14, 165, 233, 0.35)');
        bodyGrad.addColorStop(1, 'rgba(2, 132, 199, 0.55)');
      }
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      // 3. Shimmering dotted continents & sparkling coastlines (with pointer proximity glow)
      for (let i = 0; i < dots.length; i += 1) {
        const d = dots[i];
        const p = projectPoint(d.lat, d.lon, rotLon, tiltLat, cx, cy, radius);
        if (p.z < -0.08) continue;

        const depthFactor = Math.max(0, Math.min(1, (p.z + 0.08) / 1.08));
        const rimBoost = Math.pow(1 - Math.abs(p.z), 2.2) * 0.65;
        const shimmer = 0.58 + 0.42 * Math.sin(elapsedSec * d.speed + d.phase);

        // Subtle interactive highlight when pointer passes near globe dots
        const pdx = p.x - pointerX;
        const pdy = p.y - pointerY;
        const pDistSq = pdx * pdx + pdy * pdy;
        const hoverBoost = pDistSq < 19600 ? (1 - Math.sqrt(pDistSq) / 140) * 0.45 : 0;

        const alpha = Math.min(
          1,
          (d.brightness * depthFactor * shimmer + rimBoost * d.brightness + hoverBoost) *
            (isDark ? 1.0 : 0.72)
        );
        if (alpha < 0.05) continue;

        const dotRadius = d.size * (0.7 + depthFactor * 0.48 + hoverBoost * 0.6);
        if (hoverBoost > 0.18) {
          ctx.fillStyle = isDark
            ? `rgba(251, 146, 60, ${alpha.toFixed(3)})`
            : `rgba(234, 88, 12, ${alpha.toFixed(3)})`;
        } else if (isDark) {
          ctx.fillStyle =
            d.isCoastal && shimmer > 0.82
              ? `rgba(224, 242, 254, ${alpha.toFixed(3)})`
              : `rgba(96, 205, 255, ${alpha.toFixed(3)})`;
        } else {
          ctx.fillStyle = d.isCoastal
            ? `rgba(3, 105, 161, ${alpha.toFixed(3)})`
            : `rgba(14, 165, 233, ${(alpha * 0.85).toFixed(3)})`;
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, dotRadius, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Curved animated relay arcs hopping between live global hubs
      const projectedHubs = PROXY_HUBS.map((hub) => ({
        hub,
        ...projectPoint(hub.lat, hub.lon, rotLon, tiltLat, cx, cy, radius),
      }));

      for (const arc of RELAY_ARCS) {
        const a = projectedHubs[arc.from];
        const b = projectedHubs[arc.to];
        if (a.z < 0.04 || b.z < 0.04) continue;

        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        const dx = midX - cx;
        const dy = midY - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const lift = radius * 0.16;
        const ctrlX = midX + (dx / dist) * lift;
        const ctrlY = midY + (dy / dist) * lift;

        const visibility = Math.min(a.z, b.z);
        ctx.strokeStyle = isDark
          ? `rgba(56, 189, 248, ${(0.32 * visibility).toFixed(3)})`
          : `rgba(2, 132, 199, ${(0.3 * visibility).toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(ctrlX, ctrlY, b.x, b.y);
        ctx.stroke();

        // Glowing relay packet streaming across the arc
        const t = (elapsedSec * arc.speed + arc.offset) % 1;
        const inv = 1 - t;
        const px = inv * inv * a.x + 2 * inv * t * ctrlX + t * t * b.x;
        const py = inv * inv * a.y + 2 * inv * t * ctrlY + t * t * b.y;
        ctx.fillStyle = isDark
          ? `rgba(249, 115, 22, ${Math.min(1, 1.15 * visibility).toFixed(3)})`
          : `rgba(234, 88, 12, ${Math.min(1, 0.95 * visibility).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, 2.7, 0, Math.PI * 2);
        ctx.fill();
      }

      // 5. Blinking proxy hub beacons with expanding radar rings
      for (const item of projectedHubs) {
        if (item.z < 0.05) continue;
        const vis = Math.min(1, item.z * 1.45);
        const cycle = (elapsedSec * 0.85 + item.hub.pulseOffset) % 1;
        const ringRadius = 3.5 + cycle * 20;
        const ringAlpha = (1 - cycle) * vis * (isDark ? 0.88 : 0.65);
        const isOrange = item.hub.accent === 'orange';

        ctx.strokeStyle = isOrange
          ? `rgba(249, 115, 22, ${ringAlpha.toFixed(3)})`
          : `rgba(125, 211, 252, ${ringAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(item.x, item.y, ringRadius, 0, Math.PI * 2);
        ctx.stroke();

        const coreBlink = 0.55 + 0.45 * Math.sin(elapsedSec * 4.2 + item.hub.pulseOffset * 2.5);
        const glowGrad = ctx.createRadialGradient(item.x, item.y, 0.5, item.x, item.y, 10);
        if (isOrange) {
          glowGrad.addColorStop(0, `rgba(255, 247, 237, ${(1.0 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(0.45, `rgba(249, 115, 22, ${(0.85 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
        } else {
          glowGrad.addColorStop(0, `rgba(240, 249, 255, ${(1.0 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(0.45, `rgba(56, 189, 248, ${(0.85 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        }
        ctx.fillStyle = glowGrad;
        ctx.beginPath();
        ctx.arc(item.x, item.y, 10, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = isOrange
          ? `rgba(255, 247, 237, ${(vis * coreBlink).toFixed(3)})`
          : `rgba(240, 249, 255, ${(vis * coreBlink).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(item.x, item.y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      // 6. Interactive click/tap pulse ripples
      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        const rp = ripples[i];
        const age = (now - rp.bornAt) / 900;
        if (age >= 1) {
          ripples.splice(i, 1);
          continue;
        }
        const r = 8 + age * 72;
        const a = (1 - age) * (isDark ? 0.7 : 0.5);
        ctx.strokeStyle =
          rp.accent === 'orange'
            ? `rgba(249, 115, 22, ${a.toFixed(3)})`
            : `rgba(56, 189, 248, ${a.toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    };

    const loop = (ts: number) => {
      if (!document.hidden) {
        drawFrame(ts);
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);

    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerdown', handlePointerDown);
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
