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

export interface ProxyHub {
  name: string;
  country: string;
  iso: string;
  role: string;
  lat: number;
  lon: number;
  accent: 'cyan' | 'orange';
  pulseOffset: number;
}

export interface GlobeLocationSelection {
  name: string;
  country: string;
  iso: string;
  role: string;
  lat: number;
  lon: number;
  accent: 'cyan' | 'orange';
  isHub: boolean;
  nearestHub?: string;
  distanceKm?: number;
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

interface ProjectedHub {
  hub: ProxyHub;
  x: number;
  y: number;
  z: number;
}

// 22 global proxy hubs that blink with radar pulses, relay arcs & interactive inspection
export const PROXY_HUBS: ProxyHub[] = [
  { name: 'New York', country: 'United States', iso: 'US', role: 'Core East Relay', lat: 40.71, lon: -74.0, accent: 'orange', pulseOffset: 0.0 },
  { name: 'Ashburn', country: 'United States', iso: 'US', role: 'US-East Backbone', lat: 39.04, lon: -77.49, accent: 'cyan', pulseOffset: 0.45 },
  { name: 'Miami', country: 'United States', iso: 'US', role: 'LatAm Gateway', lat: 25.76, lon: -80.19, accent: 'cyan', pulseOffset: 0.9 },
  { name: 'San Francisco', country: 'United States', iso: 'US', role: 'Pacific Edge Hub', lat: 37.77, lon: -122.42, accent: 'orange', pulseOffset: 1.35 },
  { name: 'Toronto', country: 'Canada', iso: 'CA', role: 'North America Node', lat: 43.65, lon: -79.38, accent: 'cyan', pulseOffset: 1.8 },
  { name: 'São Paulo', country: 'Brazil', iso: 'BR', role: 'South America Core', lat: -23.55, lon: -46.63, accent: 'orange', pulseOffset: 2.25 },
  { name: 'Bogotá', country: 'Colombia', iso: 'CO', role: 'Andean Edge Node', lat: 4.71, lon: -74.07, accent: 'cyan', pulseOffset: 2.7 },
  { name: 'London', country: 'United Kingdom', iso: 'GB', role: 'EU-West Core Hub', lat: 51.51, lon: -0.13, accent: 'orange', pulseOffset: 0.3 },
  { name: 'Frankfurt', country: 'Germany', iso: 'DE', role: 'Central EU Relay', lat: 50.11, lon: 8.68, accent: 'cyan', pulseOffset: 0.8 },
  { name: 'Amsterdam', country: 'Netherlands', iso: 'NL', role: 'AMS-IX Peering', lat: 52.37, lon: 4.9, accent: 'cyan', pulseOffset: 1.25 },
  { name: 'Madrid', country: 'Spain', iso: 'ES', role: 'Iberian Relay Hub', lat: 40.42, lon: -3.7, accent: 'cyan', pulseOffset: 1.7 },
  { name: 'Lagos', country: 'Nigeria', iso: 'NG', role: 'West Africa Edge', lat: 6.52, lon: 3.38, accent: 'orange', pulseOffset: 2.1 },
  { name: 'Nairobi', country: 'Kenya', iso: 'KE', role: 'East Africa Relay', lat: -1.29, lon: 36.82, accent: 'cyan', pulseOffset: 2.35 },
  { name: 'Johannesburg', country: 'South Africa', iso: 'ZA', role: 'Southern Africa Hub', lat: -26.2, lon: 28.04, accent: 'cyan', pulseOffset: 2.55 },
  { name: 'Cairo', country: 'Egypt', iso: 'EG', role: 'MENA Bridge Node', lat: 30.04, lon: 31.24, accent: 'cyan', pulseOffset: 2.8 },
  { name: 'Dubai', country: 'UAE', iso: 'AE', role: 'Middle East Core', lat: 25.2, lon: 55.27, accent: 'orange', pulseOffset: 3.0 },
  { name: 'Mumbai', country: 'India', iso: 'IN', role: 'South Asia Core', lat: 19.08, lon: 72.88, accent: 'orange', pulseOffset: 3.45 },
  { name: 'Singapore', country: 'Singapore', iso: 'SG', role: 'APAC Core Hub', lat: 1.35, lon: 103.82, accent: 'orange', pulseOffset: 0.65 },
  { name: 'Tokyo', country: 'Japan', iso: 'JP', role: 'East Asia Relay', lat: 35.68, lon: 139.69, accent: 'cyan', pulseOffset: 1.15 },
  { name: 'Seoul', country: 'South Korea', iso: 'KR', role: 'Northeast Asia Edge', lat: 37.57, lon: 126.98, accent: 'cyan', pulseOffset: 1.45 },
  { name: 'Sydney', country: 'Australia', iso: 'AU', role: 'Oceania Edge Hub', lat: -33.87, lon: 151.21, accent: 'orange', pulseOffset: 1.6 },
  { name: 'Warsaw', country: 'Poland', iso: 'PL', role: 'Eastern EU Relay', lat: 52.23, lon: 21.01, accent: 'cyan', pulseOffset: 1.95 },
];

const RELAY_ARCS: RelayArc[] = [
  { from: 0, to: 7, speed: 0.36, offset: 0.0 },
  { from: 7, to: 8, speed: 0.44, offset: 0.25 },
  { from: 1, to: 5, speed: 0.32, offset: 0.5 },
  { from: 8, to: 11, speed: 0.38, offset: 0.7 },
  { from: 11, to: 13, speed: 0.35, offset: 0.32 },
  { from: 11, to: 15, speed: 0.34, offset: 0.15 },
  { from: 15, to: 16, speed: 0.4, offset: 0.45 },
  { from: 16, to: 17, speed: 0.37, offset: 0.2 },
  { from: 17, to: 18, speed: 0.42, offset: 0.55 },
  { from: 3, to: 18, speed: 0.28, offset: 0.8 },
  { from: 7, to: 15, speed: 0.35, offset: 0.4 },
  { from: 0, to: 3, speed: 0.4, offset: 0.62 },
  { from: 17, to: 20, speed: 0.33, offset: 0.1 },
  { from: 12, to: 15, speed: 0.39, offset: 0.75 },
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

function resolveRegionName(lat: number, lon: number): { name: string; country: string; iso: string } {
  const { land } = isLand(lat, lon);
  if (land) {
    if (lat >= 15 && lon >= -165 && lon <= -50) return { name: 'North America Sector', country: 'North America', iso: 'NA' };
    if (lat < 15 && lon >= -95 && lon <= -30) return { name: 'South America Sector', country: 'South America', iso: 'SA' };
    if (lat >= 35 && lon > -15 && lon <= 42) return { name: 'Europe Sector', country: 'Europe', iso: 'EU' };
    if (lat < 35 && lat >= -38 && lon >= -20 && lon <= 52) return { name: 'Africa Sector', country: 'Africa', iso: 'AF' };
    if (lat >= 12 && lat < 42 && lon > 34 && lon <= 65) return { name: 'Middle East Sector', country: 'MENA', iso: 'ME' };
    if (lat >= -10 && lon > 60 && lon <= 155) return { name: 'Asia-Pacific Sector', country: 'Asia', iso: 'AP' };
    if (lat < -10 && lon >= 110) return { name: 'Oceania Sector', country: 'Oceania', iso: 'OC' };
    return { name: 'Global Land Sector', country: 'Relay Zone', iso: 'GL' };
  }
  if (lon >= -70 && lon <= 20) return { name: 'Atlantic Relay Corridor', country: 'Atlantic Ocean', iso: 'AO' };
  if (lon > 20 && lon <= 110 && lat < 25) return { name: 'Indian Ocean Corridor', country: 'Indian Ocean', iso: 'IO' };
  return { name: 'Pacific Relay Corridor', country: 'Pacific Ocean', iso: 'PO' };
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) ** 2;
  return Math.round(6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function formatCoords(lat: number, lon: number): string {
  const latStr = `${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'}`;
  const lonStr = `${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'}`;
  return `${latStr}, ${lonStr}`;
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
        size: coastal ? 1.32 + rand() * 1.05 : 0.9 + rand() * 0.95,
        brightness: coastal ? 0.8 + rand() * 0.2 : 0.46 + rand() * 0.45,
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

  for (const hub of PROXY_HUBS) {
    for (let k = 0; k < 20; k += 1) {
      const spread = 1.0 + rand() * 4.4;
      const angle = rand() * Math.PI * 2;
      dots.push({
        lat: Math.max(-85, Math.min(85, hub.lat + Math.sin(angle) * spread)),
        lon: hub.lon + Math.cos(angle) * spread * 1.2,
        size: 1.0 + rand() * 1.2,
        brightness: 0.72 + rand() * 0.28,
        phase: rand() * Math.PI * 2,
        speed: 1.8 + rand() * 2.8,
        isCoastal: true,
      });
    }
  }

  return dots;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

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

function unprojectPoint(
  screenX: number,
  screenY: number,
  rotLon: number,
  tiltLat: number,
  cx: number,
  cy: number,
  radius: number
): { lat: number; lon: number } | null {
  const x0 = (screenX - cx) / radius;
  const y1 = (cy - screenY) / radius;
  const r2 = x0 * x0 + y1 * y1;
  if (r2 > 1.0) return null;
  const z1 = Math.sqrt(Math.max(0, 1 - r2));

  // Inverse of tiltLat rotation
  const cosT = Math.cos(tiltLat);
  const sinT = Math.sin(tiltLat);
  const y0 = y1 * cosT + z1 * sinT;
  const z0 = -y1 * sinT + z1 * cosT;

  const lat = Math.asin(Math.max(-1, Math.min(1, y0))) * RAD2DEG;
  let lon = (Math.atan2(x0, z0) - rotLon) * RAD2DEG;
  lon = ((((lon % 360) + 540) % 360) - 180);
  return { lat, lon };
}

function drawRoundedPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function isInteractiveUiTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      'button, a, input, textarea, select, label, header, footer, [role="dialog"], [data-globe-block="true"]'
    )
  );
}

interface ShimmeringGlobeProps {
  darkMode: boolean;
  selectedLocation?: GlobeLocationSelection | null;
  onSelectLocation?: (location: GlobeLocationSelection | null) => void;
  focusHubName?: string | null;
}

export default function ShimmeringGlobe({
  darkMode,
  selectedLocation = null,
  onSelectLocation,
  focusHubName = null,
}: ShimmeringGlobeProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const darkRef = useRef(darkMode);
  const selectedRef = useRef<GlobeLocationSelection | null>(selectedLocation);
  const onSelectRef = useRef(onSelectLocation);
  const spinTargetRef = useRef<{ lon: number | null; lat: number | null }>({
    lon: null,
    lat: null,
  });

  useEffect(() => {
    darkRef.current = darkMode;
  }, [darkMode]);

  useEffect(() => {
    selectedRef.current = selectedLocation;
  }, [selectedLocation]);

  useEffect(() => {
    onSelectRef.current = onSelectLocation;
  }, [onSelectLocation]);

  // Smoothly rotate globe to face a hub chosen from quick-jump buttons
  useEffect(() => {
    if (!focusHubName) return;
    const hub = PROXY_HUBS.find((h) => h.name === focusHubName);
    if (!hub) return;
    spinTargetRef.current = {
      lon: -hub.lon * DEG2RAD,
      lat: Math.max(-0.55, Math.min(0.55, hub.lat * DEG2RAD * 0.65)),
    };
  }, [focusHubName]);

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

    // Smooth scroll transition: 0 = full centered Hero Globe, 1 = curved Background Half-Globe
    let targetScroll = 0;
    let currentScroll = 0;

    // Interactive steering, drag-to-rotate, hover & selection state
    let autoLon = 0.45;
    let dragLon = 0;
    let dragLat = 0;
    let hoverOffsetLon = 0;
    let hoverOffsetLat = 0;
    let targetHoverLon = 0;
    let targetHoverLat = 0;
    let pointerX = -9999;
    let pointerY = -9999;

    let isDragging = false;
    let dragStartX = 0;
    let dragStartY = 0;
    let lastDragX = 0;
    let lastDragY = 0;
    let totalDragDist = 0;
    let activePointerType = 'mouse';

    // Frame geometry cached for accurate hit-testing
    let lastCx = 0;
    let lastCy = 0;
    let lastRadius = 200;
    let lastRotLon = 0.45;
    let lastTiltLat = 15 * DEG2RAD;
    let lastProjectedHubs: ProjectedHub[] = [];
    let hoveredHubName: string | null = null;
    const ripples: InteractiveRipple[] = [];

    const updateScrollTarget = () => {
      const threshold = Math.max(260, window.innerHeight * 0.58);
      targetScroll = Math.max(0, Math.min(1, window.scrollY / threshold));
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      updateScrollTarget();
    };

    const findNearestVisibleHub = (x: number, y: number, maxDist: number): ProjectedHub | null => {
      let best: ProjectedHub | null = null;
      let bestDist = maxDist;
      for (const item of lastProjectedHubs) {
        if (item.z < 0.06) continue;
        const dist = Math.hypot(item.x - x, item.y - y);
        if (dist < bestDist) {
          bestDist = dist;
          best = item;
        }
      }
      return best;
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (width <= 0 || height <= 0) return;
      pointerX = e.clientX;
      pointerY = e.clientY;
      activePointerType = e.pointerType || 'mouse';

      if (isDragging) {
        const dx = e.clientX - lastDragX;
        const dy = e.clientY - lastDragY;
        lastDragX = e.clientX;
        lastDragY = e.clientY;
        totalDragDist += Math.hypot(dx, dy);

        // Mouse drag spins freely; touch only rotates horizontally so vertical scrolling stays native
        if (activePointerType !== 'touch' || Math.abs(dx) > Math.abs(dy) * 0.85) {
          dragLon += dx * 0.0055;
          if (activePointerType !== 'touch') {
            dragLat = Math.max(-0.65, Math.min(0.65, dragLat + dy * 0.0042));
          }
          spinTargetRef.current = { lon: null, lat: null };
        }
        return;
      }

      const nx = (e.clientX / width - 0.5) * 2;
      const ny = (e.clientY / height - 0.5) * 2;
      targetHoverLon = nx * 0.22;
      targetHoverLat = ny * 0.14;

      if (!isInteractiveUiTarget(e.target)) {
        const hit = findNearestVisibleHub(e.clientX, e.clientY, 34);
        hoveredHubName = hit ? hit.hub.name : null;
      } else {
        hoveredHubName = null;
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
      activePointerType = e.pointerType || 'mouse';

      if (isInteractiveUiTarget(e.target)) {
        isDragging = false;
        return;
      }

      isDragging = true;
      dragStartX = e.clientX;
      dragStartY = e.clientY;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      totalDragDist = 0;
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!isDragging) return;
      isDragging = false;

      // Treat short taps/clicks (not drags) as location inspection clicks!
      const moved = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY);
      if (moved > 12 || totalDragDist > 16) return;
      if (isInteractiveUiTarget(e.target)) return;

      const x = e.clientX;
      const y = e.clientY;
      const isTouch = activePointerType === 'touch';
      const hubHitRadius = isTouch ? 48 : 36;

      // 1. Direct hit on a named global proxy hub
      const hitHub = findNearestVisibleHub(x, y, hubHitRadius);
      if (hitHub) {
        ripples.push({
          x: hitHub.x,
          y: hitHub.y,
          bornAt: performance.now(),
          accent: hitHub.hub.accent,
        });
        if (ripples.length > 8) ripples.shift();

        const selection: GlobeLocationSelection = {
          name: hitHub.hub.name,
          country: hitHub.hub.country,
          iso: hitHub.hub.iso,
          role: hitHub.hub.role,
          lat: hitHub.hub.lat,
          lon: hitHub.hub.lon,
          accent: hitHub.hub.accent,
          isHub: true,
        };
        selectedRef.current = selection;
        onSelectRef.current?.(selection);
        return;
      }

      // 2. Click anywhere on the spinning globe sphere -> resolve coordinates + nearest hub
      const distFromCenter = Math.hypot(x - lastCx, y - lastCy);
      if (distFromCenter <= lastRadius * 1.03) {
        ripples.push({
          x,
          y,
          bornAt: performance.now(),
          accent: 'cyan',
        });
        if (ripples.length > 8) ripples.shift();

        const coords = unprojectPoint(x, y, lastRotLon, lastTiltLat, lastCx, lastCy, lastRadius);
        if (coords) {
          // Check if a hub is close geographically (within 950km)
          let closestHub = PROXY_HUBS[0];
          let minKm = Infinity;
          for (const hub of PROXY_HUBS) {
            const km = haversineKm(coords.lat, coords.lon, hub.lat, hub.lon);
            if (km < minKm) {
              minKm = km;
              closestHub = hub;
            }
          }

          if (minKm <= 850) {
            const selection: GlobeLocationSelection = {
              name: closestHub.name,
              country: closestHub.country,
              iso: closestHub.iso,
              role: closestHub.role,
              lat: closestHub.lat,
              lon: closestHub.lon,
              accent: closestHub.accent,
              isHub: true,
            };
            selectedRef.current = selection;
            onSelectRef.current?.(selection);
          } else {
            const region = resolveRegionName(coords.lat, coords.lon);
            const selection: GlobeLocationSelection = {
              name: region.name,
              country: region.country,
              iso: region.iso,
              role: `Nearest Relay: ${closestHub.name} (${minKm.toLocaleString()} km)`,
              lat: Number(coords.lat.toFixed(2)),
              lon: Number(coords.lon.toFixed(2)),
              accent: 'cyan',
              isHub: false,
              nearestHub: closestHub.name,
              distanceKm: minKm,
            };
            selectedRef.current = selection;
            onSelectRef.current?.(selection);
          }
        }
      }
    };

    const handlePointerCancel = () => {
      isDragging = false;
    };

    resize();
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('scroll', updateScrollTarget, { passive: true });
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true });
    window.addEventListener('pointerup', handlePointerUp, { passive: true });
    window.addEventListener('pointercancel', handlePointerCancel, { passive: true });

    let prevTs = performance.now();
    const startTs = prevTs;
    const baseSpinRate = prefersReduced ? 0.055 : 0.14;

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevTs) / 1000));
      prevTs = now;
      const elapsedSec = (now - startTs) / 1000;

      // Smoothly interpolate scroll progress & hero-to-background geometry
      currentScroll += (targetScroll - currentScroll) * 0.1;
      const s = currentScroll * currentScroll * (3 - 2 * currentScroll);

      // Gentle auto-spin slows slightly when inspecting a selected location in hero mode
      const spinDamp = isDragging ? 0 : selectedRef.current && s < 0.5 ? 0.25 : 1;
      autoLon += dt * baseSpinRate * spinDamp;

      // Smoothly ease toward focus hub if user clicked a quick-location chip
      if (spinTargetRef.current.lon !== null) {
        const desiredTotal = spinTargetRef.current.lon;
        const currentTotal = autoLon + dragLon;
        let diff = desiredTotal - currentTotal;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        dragLon += diff * 0.08;
        if (Math.abs(diff) < 0.015) {
          spinTargetRef.current.lon = null;
        }
      }
      if (spinTargetRef.current.lat !== null) {
        const diffLat = spinTargetRef.current.lat - (15 * DEG2RAD + dragLat);
        dragLat += diffLat * 0.08;
        if (Math.abs(diffLat) < 0.01) {
          spinTargetRef.current.lat = null;
        }
      }

      hoverOffsetLon += (targetHoverLon - hoverOffsetLon) * 0.05;
      hoverOffsetLat += (targetHoverLat - hoverOffsetLat) * 0.05;

      const rotLon = autoLon + dragLon + hoverOffsetLon * (1 - s * 0.4);
      const tiltLat = Math.max(-0.7, Math.min(0.7, 15 * DEG2RAD + dragLat + hoverOffsetLat * 0.6));
      const isDark = darkRef.current;

      ctx.clearRect(0, 0, width, height);

      // Hero Mode (s=0): full radiant centered sphere; Background Mode (s=1): dramatic curved left half-globe
      const isNarrow = width < 768;
      const heroRadius = isNarrow
        ? Math.min(width * 0.43, height * 0.29)
        : Math.min(width * 0.275, height * 0.35);
      const bgRadius = isNarrow
        ? Math.min(width * 0.84, height * 0.5)
        : Math.min(width * 0.5, height * 0.72);
      const radius = heroRadius + (bgRadius - heroRadius) * s;

      const heroCx = width * 0.5;
      const bgCx = width * 0.22;
      const cx = heroCx + (bgCx - heroCx) * s;

      const heroCy = isNarrow ? height * 0.37 : height * 0.42;
      const bgCy = isNarrow ? height * 0.45 : height * 0.54;
      const cy = heroCy + (bgCy - heroCy) * s;

      lastCx = cx;
      lastCy = cy;
      lastRadius = radius;
      lastRotLon = rotLon;
      lastTiltLat = tiltLat;

      const intensity = 1 - s * 0.14;

      // 1. Atmospheric outer rim halo
      const haloGrad = ctx.createRadialGradient(
        cx + radius * 0.22,
        cy - radius * 0.14,
        radius * 0.62,
        cx,
        cy,
        radius * 1.24
      );
      if (isDark) {
        haloGrad.addColorStop(0, `rgba(14, 165, 233, ${(0.08 * intensity).toFixed(3)})`);
        haloGrad.addColorStop(0.72, `rgba(56, 189, 248, ${(0.22 * intensity).toFixed(3)})`);
        haloGrad.addColorStop(0.86, `rgba(125, 211, 252, ${(0.28 * intensity).toFixed(3)})`);
        haloGrad.addColorStop(1, 'rgba(5, 11, 20, 0)');
      } else {
        haloGrad.addColorStop(0, `rgba(14, 165, 233, ${(0.05 * intensity).toFixed(3)})`);
        haloGrad.addColorStop(0.78, `rgba(14, 165, 233, ${(0.17 * intensity).toFixed(3)})`);
        haloGrad.addColorStop(0.92, `rgba(56, 189, 248, ${(0.14 * intensity).toFixed(3)})`);
        haloGrad.addColorStop(1, 'rgba(248, 250, 252, 0)');
      }
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.24, 0, Math.PI * 2);
      ctx.fill();

      // 2. Sphere body with crisp curved limb glow
      const bodyGrad = ctx.createRadialGradient(
        cx - radius * 0.3,
        cy - radius * 0.22,
        radius * 0.08,
        cx,
        cy,
        radius
      );
      if (isDark) {
        bodyGrad.addColorStop(0, `rgba(7, 17, 34, ${(0.68 * intensity).toFixed(3)})`);
        bodyGrad.addColorStop(0.78, `rgba(10, 28, 54, ${(0.82 * intensity).toFixed(3)})`);
        bodyGrad.addColorStop(0.95, `rgba(56, 189, 248, ${(0.42 * intensity).toFixed(3)})`);
        bodyGrad.addColorStop(1, `rgba(224, 242, 254, ${(0.76 * intensity).toFixed(3)})`);
      } else {
        bodyGrad.addColorStop(0, `rgba(224, 242, 254, ${(0.45 * intensity).toFixed(3)})`);
        bodyGrad.addColorStop(0.84, `rgba(186, 230, 253, ${(0.48 * intensity).toFixed(3)})`);
        bodyGrad.addColorStop(0.96, `rgba(14, 165, 233, ${(0.38 * intensity).toFixed(3)})`);
        bodyGrad.addColorStop(1, `rgba(2, 132, 199, ${(0.6 * intensity).toFixed(3)})`);
      }
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      // 3. Shimmering dotted continents & sparkling coastlines
      for (let i = 0; i < dots.length; i += 1) {
        const d = dots[i];
        const p = projectPoint(d.lat, d.lon, rotLon, tiltLat, cx, cy, radius);
        if (p.z < -0.08) continue;

        const depthFactor = Math.max(0, Math.min(1, (p.z + 0.08) / 1.08));
        const rimBoost = Math.pow(1 - Math.abs(p.z), 2.2) * 0.65;
        const shimmer = 0.58 + 0.42 * Math.sin(elapsedSec * d.speed + d.phase);

        const pdx = p.x - pointerX;
        const pdy = p.y - pointerY;
        const pDistSq = pdx * pdx + pdy * pdy;
        const hoverBoost = pDistSq < 19600 ? (1 - Math.sqrt(pDistSq) / 140) * 0.45 : 0;

        const alpha = Math.min(
          1,
          (d.brightness * depthFactor * shimmer + rimBoost * d.brightness + hoverBoost) *
            (isDark ? 1.0 : 0.78) *
            intensity
        );
        if (alpha < 0.05) continue;

        const dotRadius = d.size * (0.7 + depthFactor * 0.48 + hoverBoost * 0.58);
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
      const projectedHubs: ProjectedHub[] = PROXY_HUBS.map((hub) => ({
        hub,
        ...projectPoint(hub.lat, hub.lon, rotLon, tiltLat, cx, cy, radius),
      }));
      lastProjectedHubs = projectedHubs;

      for (const arc of RELAY_ARCS) {
        const a = projectedHubs[arc.from];
        const b = projectedHubs[arc.to];
        if (!a || !b || a.z < 0.04 || b.z < 0.04) continue;

        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        const dx = midX - cx;
        const dy = midY - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const lift = radius * 0.16;
        const ctrlX = midX + (dx / dist) * lift;
        const ctrlY = midY + (dy / dist) * lift;

        const visibility = Math.min(a.z, b.z) * intensity;
        ctx.strokeStyle = isDark
          ? `rgba(56, 189, 248, ${(0.34 * visibility).toFixed(3)})`
          : `rgba(2, 132, 199, ${(0.32 * visibility).toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(ctrlX, ctrlY, b.x, b.y);
        ctx.stroke();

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

      // 5. Blinking proxy hub beacons with radar rings & subtle hero labels
      const activeSelection = selectedRef.current;
      for (const item of projectedHubs) {
        if (item.z < 0.05) continue;
        const vis = Math.min(1, item.z * 1.45) * intensity;
        const isHovered = hoveredHubName === item.hub.name;
        const isSelected = activeSelection?.isHub && activeSelection.name === item.hub.name;
        const cycle = (elapsedSec * 0.85 + item.hub.pulseOffset) % 1;
        const ringRadius = (isHovered || isSelected ? 5 : 3.5) + cycle * (isSelected ? 26 : 20);
        const ringAlpha = (1 - cycle) * vis * (isDark ? 0.9 : 0.7);
        const isOrange = item.hub.accent === 'orange' || isSelected;

        ctx.strokeStyle = isOrange
          ? `rgba(249, 115, 22, ${ringAlpha.toFixed(3)})`
          : `rgba(125, 211, 252, ${ringAlpha.toFixed(3)})`;
        ctx.lineWidth = isSelected ? 2.1 : 1.5;
        ctx.beginPath();
        ctx.arc(item.x, item.y, ringRadius, 0, Math.PI * 2);
        ctx.stroke();

        const coreBlink = 0.58 + 0.42 * Math.sin(elapsedSec * 4.2 + item.hub.pulseOffset * 2.5);
        const glowR = isHovered || isSelected ? 14 : 10;
        const glowGrad = ctx.createRadialGradient(item.x, item.y, 0.5, item.x, item.y, glowR);
        if (isOrange) {
          glowGrad.addColorStop(0, `rgba(255, 247, 237, ${(1.0 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(0.45, `rgba(249, 115, 22, ${(0.88 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
        } else {
          glowGrad.addColorStop(0, `rgba(240, 249, 255, ${(1.0 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(0.45, `rgba(56, 189, 248, ${(0.88 * vis * coreBlink).toFixed(3)})`);
          glowGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
        }
        ctx.fillStyle = glowGrad;
        ctx.beginPath();
        ctx.arc(item.x, item.y, glowR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = isOrange
          ? `rgba(255, 247, 237, ${(vis * coreBlink).toFixed(3)})`
          : `rgba(240, 249, 255, ${(vis * coreBlink).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(item.x, item.y, isHovered || isSelected ? 3.8 : 2.7, 0, Math.PI * 2);
        ctx.fill();

        // Subtle crisp city labels for prominent front-facing hubs while in Hero Mode
        if (s < 0.65 && item.z > 0.42 && !isSelected && (item.hub.accent === 'orange' || isHovered)) {
          const labelAlpha = (1 - s / 0.65) * Math.min(1, (item.z - 0.35) * 1.8) * (isHovered ? 1 : 0.78);
          ctx.save();
          ctx.font = isHovered
            ? '600 11px ui-monospace, SFMono-Regular, Menlo, monospace'
            : '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          const text = isHovered ? `${item.hub.name}, ${item.hub.iso}` : item.hub.name;
          const tw = ctx.measureText(text).width;
          const lx = item.x + 9;
          const ly = item.y - 10;

          if (isHovered) {
            ctx.fillStyle = isDark
              ? `rgba(7, 15, 29, ${(0.88 * labelAlpha).toFixed(3)})`
              : `rgba(255, 255, 255, ${(0.92 * labelAlpha).toFixed(3)})`;
            ctx.strokeStyle = `rgba(249, 115, 22, ${(0.85 * labelAlpha).toFixed(3)})`;
            ctx.lineWidth = 1;
            drawRoundedPill(ctx, lx - 5, ly - 11, tw + 10, 17, 6);
            ctx.fill();
            ctx.stroke();
          }

          ctx.fillStyle = isDark
            ? `rgba(226, 232, 240, ${labelAlpha.toFixed(3)})`
            : `rgba(15, 23, 42, ${labelAlpha.toFixed(3)})`;
          ctx.fillText(text, lx, ly + 1);
          ctx.restore();
        }
      }

      // 6. Selected location target reticle & floating callout locked to rotating 3D coordinates
      if (activeSelection) {
        const sp = projectPoint(
          activeSelection.lat,
          activeSelection.lon,
          rotLon,
          tiltLat,
          cx,
          cy,
          radius
        );
        if (sp.z > -0.02) {
          const calloutAlpha = Math.min(1, (sp.z + 0.08) * 2.2) * (1 - s * 0.45);
          ctx.save();

          // Rotating crosshair reticle
          ctx.strokeStyle = `rgba(249, 115, 22, ${(0.95 * calloutAlpha).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 11 + Math.sin(elapsedSec * 5) * 1.8, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = `rgba(255, 247, 237, ${calloutAlpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, 3.6, 0, Math.PI * 2);
          ctx.fill();

          // Leader line + callout badge
          const goLeft = sp.x > width * 0.62;
          const title = activeSelection.isHub
            ? `${activeSelection.name}, ${activeSelection.iso}`
            : activeSelection.name;
          const subtitle = `${formatCoords(activeSelection.lat, activeSelection.lon)} · ${activeSelection.role}`;

          ctx.font = '700 12px system-ui, -apple-system, sans-serif';
          const titleW = ctx.measureText(title).width;
          ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          const subW = ctx.measureText(subtitle).width;
          const boxW = Math.min(width - 28, Math.max(titleW, subW) + 22);
          const boxH = 42;

          const elbowX = sp.x + (goLeft ? -18 : 18);
          const elbowY = Math.max(82, sp.y - 26);
          const boxX = Math.max(
            12,
            Math.min(width - boxW - 12, goLeft ? elbowX - boxW - 6 : elbowX + 6)
          );
          const boxY = Math.max(76, Math.min(height - boxH - 16, elbowY - boxH / 2));

          ctx.strokeStyle = `rgba(249, 115, 22, ${(0.85 * calloutAlpha).toFixed(3)})`;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(sp.x, sp.y);
          ctx.lineTo(elbowX, elbowY);
          ctx.lineTo(goLeft ? boxX + boxW : boxX, elbowY);
          ctx.stroke();

          ctx.fillStyle = isDark
            ? `rgba(7, 15, 29, ${(0.88 * calloutAlpha).toFixed(3)})`
            : `rgba(255, 255, 255, ${(0.92 * calloutAlpha).toFixed(3)})`;
          ctx.strokeStyle = isDark
            ? `rgba(56, 189, 248, ${(0.55 * calloutAlpha).toFixed(3)})`
            : `rgba(249, 115, 22, ${(0.65 * calloutAlpha).toFixed(3)})`;
          ctx.lineWidth = 1.1;
          drawRoundedPill(ctx, boxX, boxY, boxW, boxH, 10);
          ctx.fill();
          ctx.stroke();

          ctx.font = '700 12px system-ui, -apple-system, sans-serif';
          ctx.fillStyle = isDark
            ? `rgba(248, 250, 252, ${calloutAlpha.toFixed(3)})`
            : `rgba(15, 23, 42, ${calloutAlpha.toFixed(3)})`;
          ctx.fillText(title, boxX + 11, boxY + 17);

          ctx.font = '500 10px ui-monospace, SFMono-Regular, Menlo, monospace';
          ctx.fillStyle = isDark
            ? `rgba(125, 211, 252, ${(0.95 * calloutAlpha).toFixed(3)})`
            : `rgba(194, 65, 12, ${(0.95 * calloutAlpha).toFixed(3)})`;
          ctx.fillText(subtitle, boxX + 11, boxY + 33, boxW - 20);
          ctx.restore();
        }
      }

      // 7. Interactive click/tap pulse ripples
      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        const rp = ripples[i];
        const age = (now - rp.bornAt) / 900;
        if (age >= 1) {
          ripples.splice(i, 1);
          continue;
        }
        const r = 8 + age * 72;
        const a = (1 - age) * (isDark ? 0.75 : 0.55);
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
      window.removeEventListener('scroll', updateScrollTarget);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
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
