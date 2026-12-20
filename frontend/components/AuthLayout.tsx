import React, { useEffect, useMemo, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { getPlanetTextures, PlanetTextureSet } from '../utils/planetTextures';

interface AuthLayoutProps {
  children: React.ReactNode;
}

interface StarSpec {
  id: number;
  left: string;
  top: string;
  size: number;
  opacity: number;
  color: string;
  twinkleDur: string;
  twinkleDelay: string;
  depth: 1 | 2;
}

function buildStarfield(count: number): StarSpec[] {
  let seed = 42073;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const colors = ['#ffffff', '#dbeafe', '#bae6fd', '#e0f2fe', '#c7d2fe'];
  return Array.from({ length: count }, (_, i) => {
    const r = rand();
    const size = r > 0.94 ? 3 : r > 0.72 ? 2 : 1.25;
    return {
      id: i,
      left: `${(rand() * 100).toFixed(2)}%`,
      top: `${(rand() * 100).toFixed(2)}%`,
      size,
      opacity: 0.35 + rand() * 0.65,
      color: colors[Math.floor(rand() * colors.length)],
      twinkleDur: `${(2.8 + rand() * 4.6).toFixed(2)}s`,
      twinkleDelay: `${(-rand() * 6).toFixed(2)}s`,
      depth: rand() > 0.45 ? 2 : 1,
    };
  });
}

/**
 * Persistent standalone glassmorphism authentication shell with a realistic
 * animated 3D miniature universe background: rotating Earth with clouds &
 * orbiting Moon, ringed Saturn, banded Jupiter with Great Red Spot, rocky Mars,
 * icy blue Neptune, twinkling layered stars, and drifting blue/cyan nebula glow.
 *
 * Mounted once above Login, Forgot Password, and Reset Password so planetary
 * rotation and orbital motion stay uninterrupted across route transitions.
 */
export const AuthLayout: React.FC<AuthLayoutProps> = ({ children }) => {
  const { isDark, toggleTheme } = useTheme();
  const [textures, setTextures] = useState<PlanetTextureSet | null>(null);
  const [parallax, setParallax] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const stars = useMemo(() => buildStarfield(105), []);

  useEffect(() => {
    try {
      setTextures(getPlanetTextures());
    } catch {
      // Fallback gracefully if canvas API is unavailable
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    let raf = 0;
    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const nx = (e.clientX / window.innerWidth - 0.5) * 2;
      const ny = (e.clientY / window.innerHeight - 0.5) * 2;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setParallax({ x: nx, y: ny }));
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', handlePointerMove);
    };
  }, []);

  const layerTransform = (factor: number): React.CSSProperties => ({
    transform: `translate3d(${(parallax.x * factor).toFixed(1)}px, ${(parallax.y * factor).toFixed(1)}px, 0)`,
    transition: 'transform 380ms cubic-bezier(0.22, 1, 0.36, 1)',
  });

  return (
    <div
      className={`relative min-h-screen w-full overflow-hidden flex items-center justify-center px-4 py-10 sm:px-6 transition-colors duration-500 ${
        isDark ? 'nexora-space-bg-dark text-white' : 'nexora-space-bg-light text-[#101B32]'
      }`}
    >
      {/* Subtle floating theme switch (Light / Dark Mode) */}
      <button
        type="button"
        onClick={toggleTheme}
        aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        className="fixed top-5 right-5 z-40 inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/25 bg-white/12 text-sky-100 backdrop-blur-md shadow-lg shadow-slate-950/30 hover:bg-white/22 hover:text-white transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00B8E8]"
      >
        {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      </button>

      {/* Layer 1: Deep Nebula Glow & Blue/Cyan Atmospheric Lighting */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden" style={layerTransform(-8)}>
        <div
          className="nexora-nebula-drift-a absolute -top-28 -left-20 h-[34rem] w-[34rem] rounded-full blur-[120px]"
          style={{
            background: isDark
              ? 'radial-gradient(circle, rgba(0, 140, 235, 0.36) 0%, rgba(18, 66, 168, 0.16) 50%, transparent 74%)'
              : 'radial-gradient(circle, rgba(56, 178, 255, 0.44) 0%, rgba(44, 110, 235, 0.22) 52%, transparent 76%)',
          }}
        />
        <div
          className="nexora-nebula-drift-b absolute -bottom-32 -right-16 h-[36rem] w-[36rem] rounded-full blur-[130px]"
          style={{
            background: isDark
              ? 'radial-gradient(circle, rgba(0, 198, 240, 0.28) 0%, rgba(42, 72, 180, 0.22) 48%, transparent 76%)'
              : 'radial-gradient(circle, rgba(96, 212, 255, 0.38) 0%, rgba(58, 122, 240, 0.22) 52%, transparent 78%)',
          }}
        />
        <div
          className="nexora-nebula-drift-a absolute top-[32%] right-[24%] h-[24rem] w-[24rem] rounded-full blur-[110px]"
          style={{
            background: 'radial-gradient(circle, rgba(56, 189, 248, 0.18) 0%, rgba(99, 102, 241, 0.12) 55%, transparent 76%)',
            animationDelay: '-11s',
          }}
        />
      </div>

      {/* Layer 2: Twinkling Multi-Depth Starfield */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden" style={layerTransform(-12)}>
        {stars.map((s) => (
          <span
            key={s.id}
            className="nexora-star absolute rounded-full"
            style={{
              left: s.left,
              top: s.top,
              width: `${s.size}px`,
              height: `${s.size}px`,
              backgroundColor: s.color,
              opacity: s.opacity,
              boxShadow: s.size >= 2.5 ? `0 0 ${s.size * 3}px rgba(186, 230, 253, 0.85)` : undefined,
              ['--twinkle-dur' as any]: s.twinkleDur,
              ['--twinkle-delay' as any]: s.twinkleDelay,
            }}
          />
        ))}
      </div>

      {/* Layer 3: Distant Planets (Neptune & Small Moonlet) */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden" style={layerTransform(-16)}>
        {/* Icy Blue Neptune-like Exoplanet (Upper Left Distant) */}
        <div className="nexora-orbit-neptune absolute top-[8%] left-[12%] sm:top-[10%] sm:left-[20%]">
          <div
            className="relative h-14 w-14 sm:h-16 sm:w-16 rounded-full overflow-hidden"
            style={{
              boxShadow: '0 0 28px rgba(56, 189, 248, 0.48), inset 0 0 12px rgba(147, 224, 255, 0.45)',
            }}
          >
            <div
              className="nexora-planet-texture-spin absolute inset-0"
              style={{
                backgroundImage: textures?.neptuneSurface ? `url(${textures.neptuneSurface})` : undefined,
                backgroundColor: '#1d5bbf',
                ['--spin-dur' as any]: '32s',
              }}
            />
            <div className="nexora-planet-terminator absolute inset-0 rounded-full" />
          </div>
        </div>

        {/* Small Cratered Distant Moonlet (Top Center-Right) */}
        <div
          className="nexora-orbit-mars hidden sm:block absolute top-[11%] right-[31%]"
          style={{ animationDuration: '29s', animationDelay: '-8s' }}
        >
          <div
            className="relative h-7 w-7 rounded-full overflow-hidden opacity-85"
            style={{ boxShadow: '0 0 12px rgba(203, 213, 225, 0.3)' }}
          >
            <div
              className="nexora-planet-texture-spin absolute inset-0"
              style={{
                backgroundImage: textures?.moonSurface ? `url(${textures.moonSurface})` : undefined,
                backgroundColor: '#94a3b8',
                ['--spin-dur' as any]: '48s',
              }}
            />
            <div className="nexora-planet-terminator absolute inset-0 rounded-full" />
          </div>
        </div>
      </div>

      {/* Layer 4: Primary Hero Planets with Realistic Axial Rotation & Orbital Motion */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden" style={layerTransform(-24)}>
        {/* 1. EARTH-LIKE PLANET + Cloud Layer + Orbiting Cratered Moon (Mid-Left) */}
        <div className="nexora-orbit-earth absolute top-[44%] -left-14 sm:top-[36%] sm:left-[4%] lg:left-[7%] flex items-center justify-center">
          <div className="relative h-32 w-32 sm:h-40 sm:w-40 lg:h-48 lg:w-48 flex items-center justify-center">
            {/* Subtle orbital ring guide around Earth */}
            <div
              className="hidden sm:block absolute rounded-full border border-sky-200/18"
              style={{ width: '196px', height: '56px', transform: 'rotate(-8deg)' }}
            />
            {/* Earth Atmospheric Halo */}
            <div
              className="relative z-10 h-full w-full rounded-full overflow-hidden"
              style={{
                boxShadow:
                  '0 0 54px 4px rgba(56, 189, 248, 0.42), 0 0 18px 2px rgba(147, 224, 255, 0.38), inset 0 0 18px rgba(125, 211, 252, 0.55)',
              }}
            >
              {/* Ocean & Green Continents */}
              <div
                className="nexora-planet-texture-spin absolute inset-0"
                style={{
                  backgroundImage: textures?.earthSurface ? `url(${textures.earthSurface})` : undefined,
                  backgroundColor: '#1253a3',
                  ['--spin-dur' as any]: '38s',
                }}
              />
              {/* Drifting Translucent White Cloud Layer */}
              {textures?.earthClouds && (
                <div
                  className="nexora-planet-texture-spin absolute inset-0 opacity-80"
                  style={{
                    backgroundImage: `url(${textures.earthClouds})`,
                    ['--spin-dur' as any]: '26s',
                  }}
                />
              )}
              {/* Spherical Terminator Shadow & Sunlight */}
              <div className="nexora-planet-terminator absolute inset-0 rounded-full" />
              {/* Blue Rayleigh Rim */}
              <div
                className="absolute inset-0 rounded-full"
                style={{ boxShadow: 'inset 8px 6px 22px rgba(125, 211, 252, 0.42)' }}
              />
            </div>

            {/* Orbiting Cratered Moon (passes in front of and behind Earth) */}
            <div
              className="nexora-moon-orbit absolute h-6 w-6 sm:h-7 sm:w-7 rounded-full overflow-hidden"
              style={{ boxShadow: '0 0 14px rgba(226, 232, 240, 0.35)' }}
            >
              <div
                className="nexora-planet-texture-spin absolute inset-0"
                style={{
                  backgroundImage: textures?.moonSurface ? `url(${textures.moonSurface})` : undefined,
                  backgroundColor: '#9ca3af',
                  ['--spin-dur' as any]: '22s',
                }}
              />
              <div className="nexora-planet-terminator absolute inset-0 rounded-full" />
            </div>
          </div>
        </div>

        {/* 2. SATURN-LIKE PLANET with Split Front/Back Rings (Top-Right) */}
        <div className="nexora-orbit-saturn absolute top-[6%] -right-14 sm:top-[8%] sm:right-[4%] lg:right-[7%]">
          <div className="relative h-28 w-28 sm:h-36 sm:w-36 lg:h-40 lg:w-40">
            {/* Back Half of Saturn Rings */}
            <div className="nexora-saturn-ring nexora-saturn-ring-back z-[1]" />

            {/* Saturn Sphere */}
            <div
              className="relative z-[2] h-full w-full rounded-full overflow-hidden"
              style={{
                boxShadow: '0 0 46px rgba(234, 210, 162, 0.34), inset 0 0 14px rgba(255, 239, 200, 0.32)',
              }}
            >
              <div
                className="nexora-planet-texture-spin absolute inset-0"
                style={{
                  backgroundImage: textures?.saturnSurface ? `url(${textures.saturnSurface})` : undefined,
                  backgroundColor: '#c9b388',
                  ['--spin-dur' as any]: '34s',
                }}
              />
              <div className="nexora-planet-terminator absolute inset-0 rounded-full" />
            </div>

            {/* Front Half of Saturn Rings */}
            <div className="nexora-saturn-ring nexora-saturn-ring-front z-[3]" />
          </div>
        </div>

        {/* 3. JUPITER-LIKE BANDED GAS GIANT with Great Red Spot (Bottom-Right) */}
        <div className="nexora-orbit-jupiter absolute -bottom-14 -right-12 sm:bottom-[-4%] sm:right-[2%] lg:right-[6%]">
          <div
            className="relative h-36 w-36 sm:h-48 sm:w-48 lg:h-56 lg:w-56 rounded-full overflow-hidden"
            style={{
              boxShadow: '0 0 58px rgba(214, 152, 98, 0.32), inset 0 0 18px rgba(255, 218, 178, 0.28)',
            }}
          >
            <div
              className="nexora-planet-texture-spin-rev absolute inset-0"
              style={{
                backgroundImage: textures?.jupiterSurface ? `url(${textures.jupiterSurface})` : undefined,
                backgroundColor: '#b8825a',
                ['--spin-dur' as any]: '44s',
              }}
            />
            <div className="nexora-planet-terminator absolute inset-0 rounded-full" />
          </div>
        </div>

        {/* 4. ROCKY MARS-LIKE PLANET with Craters (Bottom-Left) */}
        <div className="nexora-orbit-mars absolute bottom-[7%] left-[8%] sm:bottom-[10%] sm:left-[18%]">
          <div
            className="relative h-12 w-12 sm:h-16 sm:w-16 rounded-full overflow-hidden"
            style={{
              boxShadow: '0 0 26px rgba(214, 108, 72, 0.42), inset 0 0 10px rgba(244, 168, 128, 0.3)',
            }}
          >
            <div
              className="nexora-planet-texture-spin absolute inset-0"
              style={{
                backgroundImage: textures?.marsSurface ? `url(${textures.marsSurface})` : undefined,
                backgroundColor: '#a64d36',
                ['--spin-dur' as any]: '42s',
              }}
            />
            <div className="nexora-planet-terminator absolute inset-0 rounded-full" />
          </div>
        </div>
      </div>

      {/* Foreground Authentication Card (always razor-sharp & readable in front of the universe) */}
      <div className="relative z-20 w-full max-w-[460px]">
        <div
          className={`w-full rounded-[28px] p-7 sm:p-10 transition-colors duration-300 ${
            isDark ? 'nexora-auth-card-dark' : 'nexora-auth-card-light'
          }`}
        >
          {children}
        </div>
      </div>
    </div>
  );
};
