/**
 * Blocato® Arcade — Mid-Game Tactical Boost & Rescue Brick Bar (v2.7: FE-040, FE-041, PO-017)
 *
 * Equal-opportunity tactical boost strip (Slow Gravity, Stack Shield, Gap Repair / Rescue Brick,
 * Time Freeze) with keyboard shortcuts 1–4, real-time cooldown/active indicators, and
 * `data-no-gesture="true"` isolation so taps never interfere with touch gestures.
 */

import React from 'react';
import {
  V27_BOOST_CATALOGUE,
  V27_BOOST_ORDER,
  V27_RESCUE_BRICK_CONFIG,
  type BoostType,
} from '../config/v27RulesetConfig';
import {
  getAvailableSeededRescueCharges,
  type BoostSessionState,
} from '../utils/v27Gameplay';
import type { ThemeConfig } from '../utils/themes';
import { Shield, Snowflake, Sparkles, Timer } from 'lucide-react';

interface MidGameBoostBarProps {
  boostState: BoostSessionState;
  isPlaying: boolean;
  isMilestoneSlowMoActive: boolean;
  isRescueBrickActive: boolean;
  hasDangerHeight: boolean;
  themeConfig: ThemeConfig;
  compact?: boolean;
  vertical?: boolean;
  onActivateBoost: (boostType: BoostType) => void;
}

const BOOST_ICONS: Record<BoostType, React.FC<{ className?: string }>> = {
  slow_gravity: Timer,
  stack_shield: Shield,
  gap_repair: Sparkles,
  time_freeze: Snowflake,
};

export const MidGameBoostBar: React.FC<MidGameBoostBarProps> = ({
  boostState,
  isPlaying,
  isMilestoneSlowMoActive,
  isRescueBrickActive,
  hasDangerHeight,
  themeConfig,
  compact = false,
  vertical = false,
  onActivateBoost,
}) => {
  const isGameboy = themeConfig.id === 'gameboy';
  const seededRescueReady = getAvailableSeededRescueCharges(boostState);
  const rescueCapLeft = Math.max(
    0,
    V27_RESCUE_BRICK_CONFIG.maxRescueBricksPerSession - boostState.totalRescueBricksUsed
  );
  const anyGravityModifierActive =
    isMilestoneSlowMoActive ||
    boostState.slots.slow_gravity.activeRemainingMs > 0 ||
    boostState.slots.time_freeze.activeRemainingMs > 0;

  return (
    <div
      data-no-gesture="true"
      role="toolbar"
      aria-label="Mid-game tactical boosts"
      className={
        vertical
          ? 'flex flex-col gap-1.5 w-full'
          : 'flex items-center justify-center gap-1.5 w-full max-w-md mx-auto px-1'
      }
    >
      {V27_BOOST_ORDER.map((boostType) => {
        const def = V27_BOOST_CATALOGUE[boostType];
        const slot = boostState.slots[boostType];
        const Icon = BOOST_ICONS[boostType];

        const isGapRepair = boostType === 'gap_repair';
        const effectiveUses = isGapRepair
          ? Math.min(rescueCapLeft, slot.usesRemaining + seededRescueReady)
          : slot.usesRemaining;

        const isActive =
          slot.activeRemainingMs > 0 || (isGapRepair && isRescueBrickActive);
        const isOnCooldown =
          slot.cooldownRemainingMs > 0 && !(isGapRepair && seededRescueReady > 0);
        const blockedByGravity = def.exclusiveGravityModifier && anyGravityModifierActive && !isActive;
        const blockedBySafeStack = boostType === 'stack_shield' && !hasDangerHeight;
        const disabled =
          !isPlaying ||
          isActive ||
          isOnCooldown ||
          effectiveUses <= 0 ||
          blockedByGravity ||
          blockedBySafeStack;

        const statusBadge = isActive
          ? slot.activeRemainingMs > 0
            ? `${(slot.activeRemainingMs / 1000).toFixed(0)}s`
            : 'LIVE'
          : isOnCooldown
          ? `${Math.ceil(slot.cooldownRemainingMs / 1000)}s`
          : isGapRepair && seededRescueReady > 0
          ? `★${effectiveUses}`
          : `${effectiveUses}`;

        const tooltip =
          blockedBySafeStack
            ? `${def.label} (Key ${def.shortcutKey}): Ready when stack enters danger zone`
            : blockedByGravity
            ? `${def.label} (Key ${def.shortcutKey}): Wait for active gravity modifier to finish`
            : `${def.label} (Key ${def.shortcutKey}): ${def.description}`;

        return (
          <button
            key={boostType}
            type="button"
            data-no-gesture="true"
            disabled={disabled}
            onClick={() => onActivateBoost(boostType)}
            title={tooltip}
            aria-label={`${def.label}, ${effectiveUses} uses left${
              isOnCooldown ? `, cooldown ${Math.ceil(slot.cooldownRemainingMs / 1000)} seconds` : ''
            }${isActive ? ', active' : ''}`}
            className={`relative flex items-center justify-between gap-1 rounded-lg border font-mono transition-all select-none cursor-pointer disabled:cursor-not-allowed ${
              compact ? 'px-1.5 py-1 text-[10px] min-h-[30px]' : 'px-2 py-1.5 text-[11px] min-h-[34px]'
            } ${vertical ? 'w-full' : 'flex-1 min-w-0'} ${
              isGameboy
                ? isActive
                  ? 'bg-[#1e2816] border-[#1e2816] text-[#e4edd0] font-bold'
                  : disabled
                  ? 'bg-[#8b956d]/70 border-[#2b3820]/50 text-[#2b3820]/60'
                  : 'bg-[#9ba87b] border-[#1e2816] text-[#1e2816] hover:bg-[#a6b485] active:scale-95 font-bold'
                : isActive
                ? 'bg-cyan-500/25 border-cyan-300 text-cyan-100 font-bold'
                : isGapRepair && seededRescueReady > 0 && !disabled
                ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-100 hover:bg-emerald-500/30 active:scale-95 font-bold'
                : disabled
                ? 'bg-slate-900/60 border-slate-800 text-slate-500'
                : 'bg-slate-900/90 border-slate-700 hover:border-cyan-400/60 text-slate-100 hover:bg-slate-800 active:scale-95 font-semibold'
            }`}
          >
            <span className="inline-flex items-center gap-1 min-w-0 truncate">
              <Icon
                className={`w-3 h-3 shrink-0 ${
                  isGameboy
                    ? ''
                    : isActive
                    ? 'text-cyan-300'
                    : boostType === 'gap_repair'
                    ? 'text-emerald-400'
                    : boostType === 'stack_shield'
                    ? 'text-amber-400'
                    : boostType === 'time_freeze'
                    ? 'text-sky-300'
                    : 'text-cyan-400'
                }`}
              />
              <span className="truncate">{def.shortLabel}</span>
            </span>

            <span
              className={`shrink-0 tabular-nums text-[9px] px-1 py-0.5 rounded font-bold ${
                isGameboy
                  ? 'bg-[#1e2816]/15'
                  : isActive
                  ? 'bg-cyan-400/25 text-cyan-100'
                  : isOnCooldown
                  ? 'bg-amber-500/20 text-amber-300'
                  : effectiveUses > 0
                  ? 'bg-slate-800 text-slate-200'
                  : 'bg-slate-950 text-slate-600'
              }`}
            >
              {statusBadge}
            </span>
          </button>
        );
      })}
    </div>
  );
};
