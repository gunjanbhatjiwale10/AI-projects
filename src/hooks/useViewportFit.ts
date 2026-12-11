/**
 * Adaptive Viewport & Playfield Stage Measurement Hook
 *
 * Uses ResizeObserver on the active gameplay stage plus window visualViewport
 * and pointer capability listeners to compute exact clipping-free board sizing
 * and Fullscreen API toggle state.
 */

import { useState, useEffect, useCallback, RefObject } from 'react';
import {
  computeResponsiveBoardMetrics,
  ResponsiveBoardMetrics,
  TouchControlsVisibility,
} from '../utils/responsiveLayout';

function detectTouchCapability(): boolean {
  if (typeof window === 'undefined') return false;
  const coarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const touchPoints =
    typeof navigator !== 'undefined' && (navigator.maxTouchPoints ?? 0) > 0;
  return coarsePointer || touchPoints;
}

function getViewportDimensions(): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return { width: 1024, height: 768 };
  }
  const vv = window.visualViewport;
  return {
    width: Math.round(vv?.width ?? window.innerWidth),
    height: Math.round(vv?.height ?? window.innerHeight),
  };
}

export function useViewportFit(
  stageRef: RefObject<HTMLElement | null>,
  touchControlsVisibility: TouchControlsVisibility = 'auto',
  active = true
): ResponsiveBoardMetrics & {
  viewportWidth: number;
  viewportHeight: number;
  isFullscreen: boolean;
  canToggleFullscreen: boolean;
  toggleFullscreen: () => Promise<void>;
} {
  const [viewport, setViewport] = useState(getViewportDimensions);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>(() => {
    const vp = getViewportDimensions();
    return { width: vp.width, height: Math.max(300, vp.height - 180) };
  });
  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(detectTouchCapability);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  const canToggleFullscreen =
    typeof document !== 'undefined' &&
    Boolean(
      document.fullscreenEnabled ||
        (document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void })
          ?.webkitRequestFullscreen
    );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleResize = () => {
      setViewport(getViewportDimensions());
      setIsTouchDevice(detectTouchCapability());
    };

    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
      // Re-measure after fullscreen transition settles
      window.requestAnimationFrame(handleResize);
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    window.visualViewport?.addEventListener('resize', handleResize);
    document.addEventListener('fullscreenchange', handleFullscreenChange);

    return () => {
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      window.visualViewport?.removeEventListener('resize', handleResize);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    const el = stageRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize((prev) => {
          const nextW = Math.round(rect.width);
          const nextH = Math.round(rect.height);
          if (Math.abs(prev.width - nextW) <= 1 && Math.abs(prev.height - nextH) <= 1) {
            return prev;
          }
          return { width: nextW, height: nextH };
        });
      }
    };

    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    }

    const interval = window.setInterval(measure, 300);
    return () => window.clearInterval(interval);
  }, [stageRef, active, viewport.width, viewport.height, touchControlsVisibility]);

  const toggleFullscreen = useCallback(async () => {
    if (typeof document === 'undefined') return;
    try {
      if (!document.fullscreenElement) {
        const root = document.documentElement as HTMLElement & {
          webkitRequestFullscreen?: () => Promise<void> | void;
        };
        if (root.requestFullscreen) {
          await root.requestFullscreen();
        } else if (root.webkitRequestFullscreen) {
          await root.webkitRequestFullscreen();
        }
      } else if (document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Browser/iframe policy may block fullscreen; degrade gracefully without crashing.
    }
  }, []);

  const metrics = computeResponsiveBoardMetrics({
    stageWidth: stageSize.width,
    stageHeight: stageSize.height,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    isTouchDevice,
    touchControlsVisibility,
    hasStatusStrip: true,
  });

  return {
    ...metrics,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    isFullscreen,
    canToggleFullscreen,
    toggleFullscreen,
  };
}
