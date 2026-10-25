/**
 * Blocato® Arcade - Pixel Art Avatar Renderer
 * High-definition crisp SVG renderer for 10x10 retro pixel art grids.
 */

import React, { useMemo } from 'react';
import { resolveAvatarGrid } from '../utils/avatars';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';

interface PixelAvatarProps {
  avatar?: string;
  grid?: string[][];
  directGrid?: string[][];
  size?: AvatarSize;
  className?: string;
  glow?: boolean;
  bordered?: boolean;
  title?: string;
}

const SIZE_MAP: Record<AvatarSize, { px: number; containerClass: string }> = {
  xs: { px: 20, containerClass: 'w-5 h-5 min-w-[20px]' },
  sm: { px: 28, containerClass: 'w-7 h-7 min-w-[28px]' },
  md: { px: 36, containerClass: 'w-9 h-9 min-w-[36px]' },
  lg: { px: 56, containerClass: 'w-14 h-14 min-w-[56px]' },
  xl: { px: 84, containerClass: 'w-21 h-21 min-w-[84px]' },
  '2xl': { px: 120, containerClass: 'w-30 h-30 min-w-[120px]' },
};

export const PixelAvatar: React.FC<PixelAvatarProps> = ({
  avatar,
  grid,
  directGrid,
  size = 'md',
  className = '',
  glow = false,
  bordered = true,
  title,
}) => {
  const matrix = useMemo(() => {
    const rawGrid = directGrid || grid;
    if (rawGrid && Array.isArray(rawGrid) && rawGrid.length === 10) {
      return rawGrid;
    }
    return resolveAvatarGrid(avatar);
  }, [avatar, grid, directGrid]);

  const sizeInfo = SIZE_MAP[size] || SIZE_MAP.md;

  return (
    <div
      title={title}
      className={`relative inline-flex items-center justify-center rounded-lg select-none overflow-hidden transition-transform ${
        sizeInfo.containerClass
      } ${
        bordered ? 'border border-slate-700/80 bg-slate-950/80 shadow-sm' : ''
      } ${
        glow ? 'shadow-[0_0_12px_rgba(56,189,248,0.35)] ring-1 ring-cyan-500/50' : ''
      } ${className}`}
    >
      <svg
        viewBox="0 0 10 10"
        className="w-full h-full"
        style={{
          shapeRendering: 'crispEdges',
          imageRendering: 'pixelated',
        }}
      >
        {matrix.map((row, y) =>
          row.map((color, x) => {
            if (!color || color === 'transparent') return null;
            return (
              <rect
                key={`${y}-${x}`}
                x={x}
                y={y}
                width={1}
                height={1}
                fill={color}
              />
            );
          })
        )}
      </svg>
    </div>
  );
};
