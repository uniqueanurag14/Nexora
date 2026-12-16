import React, { useEffect, useState } from 'react';
import { useTheme } from '../context/ThemeContext';

interface NexoraLogoProps {
  variant?: 'full' | 'icon';
  className?: string;
  heightClass?: string;
  alt?: string;
}

/**
 * Renders the official NEXORA brand logo using the optimized transparent Light/Dark
 * WebP & PNG assets, with a crisp geometric fallback if an asset fails to load.
 */
export const NexoraLogo: React.FC<NexoraLogoProps> = ({
  variant = 'full',
  className = '',
  heightClass,
  alt = 'Nexora — Empowering Workforce Excellence',
}) => {
  const { isDark } = useTheme();
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [isDark, variant]);

  if (hasError) {
    return (
      <span
        className={`inline-flex items-center font-extrabold tracking-tight text-slate-900 dark:text-white select-none ${className}`}
      >
        {variant === 'icon' ? (
          <span className="inline-flex w-8 h-8 rounded-lg bg-[#0084CC] text-white items-center justify-center text-sm font-black">
            N
          </span>
        ) : (
          <span className="text-lg leading-none">
            NEX<span className="text-[#FF6A00]">ORA</span>
          </span>
        )}
      </span>
    );
  }

  if (variant === 'icon') {
    const sizeCls = heightClass || 'h-9 w-9';
    return (
      <picture className={`inline-flex items-center justify-center shrink-0 ${className}`}>
        <source srcSet="/image/nexora-icon.webp" type="image/webp" />
        <img
          src="/image/nexora-icon.png"
          alt="Nexora"
          width={128}
          height={128}
          loading="eager"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setHasError(true)}
          className={`${sizeCls} object-contain select-none`}
        />
      </picture>
    );
  }

  const fullHeight = heightClass || 'h-10';
  const webpSrc = isDark ? '/image/nexora-logo-dark.webp' : '/image/nexora-logo-light.webp';
  const pngSrc = isDark ? '/image/nexora-logo-dark.png' : '/image/nexora-logo-light.png';

  return (
    <picture className={`inline-flex items-center shrink-0 ${className}`}>
      <source srcSet={webpSrc} type="image/webp" />
      <img
        src={pngSrc}
        alt={alt}
        width={520}
        height={151}
        loading="eager"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setHasError(true)}
        className={`${fullHeight} w-auto max-w-full object-contain select-none`}
      />
    </picture>
  );
};

export default NexoraLogo;
