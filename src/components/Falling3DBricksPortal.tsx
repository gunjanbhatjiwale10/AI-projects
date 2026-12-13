/**
 * Blocato Arcade — Viewport-Level True 6-Sided 3D Off-Screen Falling Bricks Stage
 * (FE-039 / TECH-001 / PO-020)
 *
 * Pure presentation-only React Portal mounted directly into `document.body`:
 * - Completely unclipped by the Blocato game board or gameplay `overflow-hidden` shells,
 *   allowing detached bricks to pop forward toward the viewer, tumble on 3 axes,
 *   and fall all the way past the bottom edge of the screen.
 * - Renders solid 6-sided extruded 3D cubes (`front`, `back`, `top`, `bottom`, `left`, `right`)
 *   with directional theme-derived face shading and crisp bevels.
 * - Strictly ZERO glow, explosions, particle bursts, energy beams, or screen flashes.
 * - Driven by a single lightweight GPU-composited `requestAnimationFrame` loop with
 *   zero per-frame React re-renders, pause/resume freeze support, and automatic off-screen cleanup.
 */

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  evaluateFallingCubePose,
  type CubeFaceColors,
  type RowCollapseBrickSpec,
} from '../utils/v27Gameplay';

export interface Falling3DCubeInstance {
  key: string;
  originX: number;
  originY: number;
  width: number;
  height: number;
  depth: number;
  faceColors: CubeFaceColors;
  highContrast: boolean;
  spec: RowCollapseBrickSpec;
}

export interface Falling3DWave {
  id: string;
  perspectiveOriginX: number;
  perspectiveOriginY: number;
  bricks: Falling3DCubeInstance[];
}

interface Falling3DBricksPortalProps {
  waves: Falling3DWave[];
  isPaused: boolean;
  onWaveComplete: (waveId: string) => void;
}

const MAX_WAVE_LIFETIME_MS = 2600;

export const Falling3DBricksPortal: React.FC<Falling3DBricksPortalProps> = ({
  waves,
  isPaused,
  onWaveComplete,
}) => {
  const cubeNodesRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const waveElapsedRef = useRef<Map<string, number>>(new Map());
  const completedWavesRef = useRef<Set<string>>(new Set());
  const wavesRef = useRef<Falling3DWave[]>(waves);
  const onWaveCompleteRef = useRef(onWaveComplete);

  wavesRef.current = waves;
  onWaveCompleteRef.current = onWaveComplete;

  // Prune tracking maps for unmounted waves and seed clock for newly added waves
  useEffect(() => {
    const activeIds = new Set(waves.map((w) => w.id));
    for (const id of Array.from(waveElapsedRef.current.keys())) {
      if (!activeIds.has(id)) {
        waveElapsedRef.current.delete(id);
        completedWavesRef.current.delete(id);
      }
    }
    for (const wave of waves) {
      if (!waveElapsedRef.current.has(wave.id)) {
        waveElapsedRef.current.set(wave.id, 0);
      }
    }
  }, [waves]);

  // Single unified requestAnimationFrame kinematics loop (0% CPU when idle or paused)
  useEffect(() => {
    if (waves.length === 0 || isPaused) {
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();

    const step = (now: number) => {
      // Clamp dt to 40ms so backgrounding or frame hitches never teleport bricks
      const dtMs = Math.min(40, Math.max(0, now - lastTs));
      lastTs = now;

      const viewportH = typeof window !== 'undefined' ? window.innerHeight : 900;
      const currentWaves = wavesRef.current;
      let anyStillActive = false;

      for (const wave of currentWaves) {
        if (completedWavesRef.current.has(wave.id)) continue;

        const prevElapsed = waveElapsedRef.current.get(wave.id) ?? 0;
        const elapsed = prevElapsed + dtMs;
        waveElapsedRef.current.set(wave.id, elapsed);

        let waveHasVisibleOrPendingBrick = false;

        for (const brick of wave.bricks) {
          const node = cubeNodesRef.current.get(brick.key);

          if (elapsed < brick.spec.delayMs) {
            // Still waiting for left-to-right fracture to reach this column
            waveHasVisibleOrPendingBrick = true;
            if (node && node.style.visibility !== 'hidden') {
              node.style.visibility = 'hidden';
            }
            continue;
          }

          const sinceDetachMs = elapsed - brick.spec.delayMs;
          const pose = evaluateFallingCubePose(
            brick.spec,
            sinceDetachMs,
            viewportH,
            brick.originY,
            brick.height
          );

          if (pose.exitedScreen) {
            if (node && node.style.visibility !== 'hidden') {
              node.style.visibility = 'hidden';
            }
            continue;
          }

          waveHasVisibleOrPendingBrick = true;

          if (node) {
            // Offset cube center by -depth/2 so front face aligns 1:1 with the 2D board cell at pose.z = 0
            const zCenter = pose.z - brick.depth / 2;
            if (node.style.visibility !== 'visible') {
              node.style.visibility = 'visible';
            }
            node.style.transform = `translate3d(${pose.x.toFixed(1)}px, ${pose.y.toFixed(
              1
            )}px, ${zCenter.toFixed(1)}px) rotateX(${pose.rx.toFixed(
              1
            )}deg) rotateY(${pose.ry.toFixed(1)}deg) rotateZ(${pose.rz.toFixed(1)}deg)`;
          }
        }

        if (!waveHasVisibleOrPendingBrick || elapsed >= MAX_WAVE_LIFETIME_MS) {
          completedWavesRef.current.add(wave.id);
          onWaveCompleteRef.current(wave.id);
        } else {
          anyStillActive = true;
        }
      }

      if (anyStillActive) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [waves.length, isPaused]);

  if (typeof document === 'undefined' || waves.length === 0) {
    return null;
  }

  return createPortal(
    <div
      aria-hidden="true"
      data-falling-3d-stage="true"
      className="fixed inset-0 pointer-events-none z-40 overflow-hidden"
    >
      {waves.map((wave) => (
        <div
          key={wave.id}
          data-falling-3d-wave={wave.id}
          className="absolute inset-0"
          style={{
            perspective: '960px',
            perspectiveOrigin: `${Math.round(wave.perspectiveOriginX)}px ${Math.round(
              wave.perspectiveOriginY
            )}px`,
            transformStyle: 'preserve-3d',
          }}
        >
          {wave.bricks.map((brick) => {
            const w = brick.width;
            const h = brick.height;
            const d = brick.depth;
            const halfW = w / 2;
            const halfH = h / 2;
            const halfD = d / 2;
            const edgeBorder = brick.highContrast
              ? '1px solid rgba(255, 255, 255, 0.72)'
              : '0.5px solid rgba(0, 0, 0, 0.34)';

            return (
              <div
                key={brick.key}
                ref={(el) => {
                  if (el) {
                    cubeNodesRef.current.set(brick.key, el);
                  } else {
                    cubeNodesRef.current.delete(brick.key);
                  }
                }}
                data-falling-3d-cube="true"
                data-collapse-col={brick.spec.col}
                style={{
                  position: 'absolute',
                  left: `${brick.originX}px`,
                  top: `${brick.originY}px`,
                  width: `${w}px`,
                  height: `${h}px`,
                  transformStyle: 'preserve-3d',
                  willChange: 'transform',
                  visibility: 'hidden',
                  transform: `translate3d(0px, 0px, ${(-halfD).toFixed(1)}px)`,
                }}
              >
                {/* Front Face — original theme piece color + crisp bevel */}
                <div
                  data-cube-face="front"
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: `${w}px`,
                    height: `${h}px`,
                    backgroundColor: brick.faceColors.front,
                    transform: `translateZ(${halfD}px)`,
                    backfaceVisibility: 'hidden',
                    borderTop: '1.5px solid rgba(255, 255, 255, 0.36)',
                    borderLeft: '1.5px solid rgba(255, 255, 255, 0.3)',
                    borderRight: '1.5px solid rgba(0, 0, 0, 0.42)',
                    borderBottom: '1.5px solid rgba(0, 0, 0, 0.48)',
                    boxSizing: 'border-box',
                  }}
                />
                {/* Back Face */}
                <div
                  data-cube-face="back"
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: `${w}px`,
                    height: `${h}px`,
                    backgroundColor: brick.faceColors.back,
                    transform: `rotateY(180deg) translateZ(${halfD}px)`,
                    backfaceVisibility: 'hidden',
                    border: edgeBorder,
                    boxSizing: 'border-box',
                  }}
                />
                {/* Top Face — directional overhead light */}
                <div
                  data-cube-face="top"
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: `${(h - d) / 2}px`,
                    width: `${w}px`,
                    height: `${d}px`,
                    backgroundColor: brick.faceColors.top,
                    transform: `rotateX(90deg) translateZ(${halfH}px)`,
                    backfaceVisibility: 'hidden',
                    border: edgeBorder,
                    boxSizing: 'border-box',
                  }}
                />
                {/* Bottom Face — grounded underside shade */}
                <div
                  data-cube-face="bottom"
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: `${(h - d) / 2}px`,
                    width: `${w}px`,
                    height: `${d}px`,
                    backgroundColor: brick.faceColors.bottom,
                    transform: `rotateX(-90deg) translateZ(${halfH}px)`,
                    backfaceVisibility: 'hidden',
                    border: edgeBorder,
                    boxSizing: 'border-box',
                  }}
                />
                {/* Left Side Face */}
                <div
                  data-cube-face="left"
                  style={{
                    position: 'absolute',
                    left: `${(w - d) / 2}px`,
                    top: 0,
                    width: `${d}px`,
                    height: `${h}px`,
                    backgroundColor: brick.faceColors.left,
                    transform: `rotateY(-90deg) translateZ(${halfW}px)`,
                    backfaceVisibility: 'hidden',
                    border: edgeBorder,
                    boxSizing: 'border-box',
                  }}
                />
                {/* Right Side Face */}
                <div
                  data-cube-face="right"
                  style={{
                    position: 'absolute',
                    left: `${(w - d) / 2}px`,
                    top: 0,
                    width: `${d}px`,
                    height: `${h}px`,
                    backgroundColor: brick.faceColors.right,
                    transform: `rotateY(90deg) translateZ(${halfW}px)`,
                    backfaceVisibility: 'hidden',
                    border: edgeBorder,
                    boxSizing: 'border-box',
                  }}
                />
              </div>
            );
          })}
        </div>
      ))}
    </div>,
    document.body
  );
};
