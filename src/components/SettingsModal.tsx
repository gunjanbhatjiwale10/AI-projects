/**
 * Tetris Arcade - Settings & Customization Modal
 */

import React, { useState } from 'react';
import { GameSettings, ThemeId } from '../types/tetris';
import { THEMES } from '../utils/themes';
import { X, Volume2, Music, Sliders, Smartphone, Palette, Eye, Mic, Sparkles, Lock } from 'lucide-react';
import { soundEngine } from '../utils/soundEngine';
import { COSMETIC_SHOP_CATALOGUE } from '../config/engagementConfig';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: GameSettings;
  onUpdateSettings: (newSettings: Partial<GameSettings>) => void;
  ownedCosmetics?: string[];
  onOpenCosmeticShop?: () => void;
}

const SHOP_THEME_TO_ITEM_ID = new Map<string, string>(
  COSMETIC_SHOP_CATALOGUE.filter((item) => item.category === 'theme').map((item) => [
    item.applyKey,
    item.id,
  ])
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  ownedCosmetics = [],
  onOpenCosmeticShop,
}) => {
  const [testingVoice, setTestingVoice] = useState(false);

  if (!isOpen) return null;

  const currentTheme = THEMES[settings.theme];
  const isGameboy = settings.theme === 'gameboy';

  const handleTestVoice = async () => {
    setTestingVoice(true);
    await soundEngine.playAIVoice('tetris');
    setTimeout(() => setTestingVoice(false), 1500);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full max-w-lg rounded-2xl flex flex-col max-h-[90vh] shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800/80">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide">
              SETTINGS
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Settings Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 text-sm">
          {/* Themes */}
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              <Palette className="w-4 h-4 text-cyan-400" />
              <span>Visual Theme</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(Object.keys(THEMES) as ThemeId[]).map((themeKey) => {
                const t = THEMES[themeKey];
                const active = settings.theme === themeKey;
                const shopItemId = SHOP_THEME_TO_ITEM_ID.get(themeKey);
                const isLockedShopTheme = Boolean(
                  shopItemId && !ownedCosmetics.includes(shopItemId)
                );
                return (
                  <button
                    key={themeKey}
                    type="button"
                    onClick={() => {
                      if (isLockedShopTheme) {
                        onClose();
                        onOpenCosmeticShop?.();
                      } else {
                        onUpdateSettings({ theme: themeKey });
                      }
                    }}
                    className={`p-2.5 rounded-xl border text-left flex flex-col justify-between transition-all ${
                      active
                        ? 'border-cyan-500 bg-cyan-500/10 shadow-sm'
                        : isLockedShopTheme
                        ? 'border-slate-800/80 bg-slate-950/40 opacity-80 hover:border-amber-500/40'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-xs text-slate-200 truncate">
                        {t.name}
                      </span>
                      {isLockedShopTheme && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-mono text-amber-300 shrink-0">
                          <Lock className="w-2.5 h-2.5" />
                          Shop
                        </span>
                      )}
                    </div>
                    <div className="flex gap-1 mt-2">
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: t.colors.I.primary }} />
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: t.colors.T.primary }} />
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: t.colors.O.primary }} />
                      <span className="w-3 h-3 rounded-full" style={{ backgroundColor: t.colors.S.primary }} />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Audio & Music Mode Settings */}
          <div className="pt-4 border-t border-slate-800/80">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              <Volume2 className="w-4 h-4 text-cyan-400" />
              <span>Audio, Synth Music & AI Voice</span>
            </div>

            <div className="space-y-3.5">
              {/* Music Behavior Selector (User Requested) */}
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800">
                <span className="text-xs font-semibold block text-slate-200 mb-1">
                  Music & Button Sounds Behavior:
                </span>
                <span className="text-[11px] text-slate-400 block mb-2.5">
                  Configure how music behaves between menu running and active play.
                </span>

                <div className="space-y-1.5">
                  <label className="flex items-start gap-2.5 p-2 rounded-lg bg-slate-900/60 border border-slate-800/80 cursor-pointer hover:border-slate-700">
                    <input
                      type="radio"
                      name="musicMode"
                      value="menu_only"
                      checked={settings.musicMode === 'menu_only'}
                      onChange={() => onUpdateSettings({ musicMode: 'menu_only' })}
                      className="mt-0.5 accent-cyan-500"
                    />
                    <div>
                      <span className="text-xs font-medium text-slate-200 block">
                        Ambient Menu Music · Playing Uses Button Sounds Only (Recommended)
                      </span>
                      <span className="text-[10px] text-slate-400 block">
                        Plays ambient retro synth music when game is running in menu; silences background music during play so buttons & drops take center stage!
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-2 rounded-lg bg-slate-900/60 border border-slate-800/80 cursor-pointer hover:border-slate-700">
                    <input
                      type="radio"
                      name="musicMode"
                      value="always"
                      checked={settings.musicMode === 'always'}
                      onChange={() => onUpdateSettings({ musicMode: 'always' })}
                      className="mt-0.5 accent-cyan-500"
                    />
                    <div>
                      <span className="text-xs font-medium text-slate-200 block">
                        Continuous 8-Bit Chiptune Everywhere
                      </span>
                      <span className="text-[10px] text-slate-400 block">
                        Theme A (Korobeiniki) music loops continuously while playing.
                      </span>
                    </div>
                  </label>

                  <label className="flex items-start gap-2.5 p-2 rounded-lg bg-slate-900/60 border border-slate-800/80 cursor-pointer hover:border-slate-700">
                    <input
                      type="radio"
                      name="musicMode"
                      value="off"
                      checked={settings.musicMode === 'off'}
                      onChange={() => onUpdateSettings({ musicMode: 'off' })}
                      className="mt-0.5 accent-cyan-500"
                    />
                    <div>
                      <span className="text-xs font-medium text-slate-200 block">
                        Buttons Only Everywhere (No Music)
                      </span>
                      <span className="text-[10px] text-slate-400 block">
                        Only plays button clicks, movements, drops, and clears.
                      </span>
                    </div>
                  </label>
                </div>
              </div>

              {/* AI Voice Announcer */}
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Mic className="w-4 h-4 text-purple-400 shrink-0" />
                  <div>
                    <span className="text-xs font-semibold block text-slate-200">
                      Gemini AI Voice Announcer
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Hype arcade commentary on Blocatos, T-Spins, combos & level ups
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={handleTestVoice}
                    disabled={testingVoice}
                    className="px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-purple-500/20 text-purple-300 border border-purple-500/30 hover:bg-purple-500/30 transition-all flex items-center gap-1"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>{testingVoice ? 'Playing...' : 'Test Voice (Blocato!)'}</span>
                  </button>

                  <input
                    type="checkbox"
                    checked={settings.aiVoiceEnabled}
                    onChange={(e) => onUpdateSettings({ aiVoiceEnabled: e.target.checked })}
                    className="w-4 h-4 accent-purple-500 rounded"
                  />
                </div>
              </div>

              {/* Sound FX Volume */}
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2 text-xs">
                  <Volume2 className="w-4 h-4 text-slate-400" />
                  <span>Button & Movement SFX</span>
                </div>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={settings.soundEnabled ? settings.soundVolume : 0}
                    onChange={(e) =>
                      onUpdateSettings({
                        soundVolume: parseFloat(e.target.value),
                        soundEnabled: parseFloat(e.target.value) > 0,
                      })
                    }
                    className="w-28 sm:w-36 accent-cyan-500"
                  />
                  <span className="text-xs font-mono w-8 text-right">
                    {settings.soundEnabled ? Math.round(settings.soundVolume * 100) : 0}%
                  </span>
                </div>
              </div>

              {/* Chiptune Music Volume */}
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2 text-xs">
                  <Music className="w-4 h-4 text-slate-400" />
                  <span>Synth Music Volume</span>
                </div>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={settings.musicEnabled ? settings.musicVolume : 0}
                    onChange={(e) =>
                      onUpdateSettings({
                        musicVolume: parseFloat(e.target.value),
                        musicEnabled: parseFloat(e.target.value) > 0,
                      })
                    }
                    className="w-28 sm:w-36 accent-cyan-500"
                  />
                  <span className="text-xs font-mono w-8 text-right">
                    {settings.musicEnabled ? Math.round(settings.musicVolume * 100) : 0}%
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Visual Assists */}
          <div className="pt-4 border-t border-slate-800/80">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              <Eye className="w-4 h-4 text-cyan-400" />
              <span>Visual Assist & Feedback</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Ghost Piece */}
              <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 cursor-pointer">
                <span className="text-xs">Ghost Piece Projection</span>
                <input
                  type="checkbox"
                  checked={settings.ghostPiece}
                  onChange={(e) => onUpdateSettings({ ghostPiece: e.target.checked })}
                  className="w-4 h-4 accent-cyan-500 rounded"
                />
              </label>

              {/* Grid Lines */}
              <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 cursor-pointer">
                <span className="text-xs">Matrix Grid Lines</span>
                <input
                  type="checkbox"
                  checked={settings.gridLines}
                  onChange={(e) => onUpdateSettings({ gridLines: e.target.checked })}
                  className="w-4 h-4 accent-cyan-500 rounded"
                />
              </label>

              {/* Screen Shake */}
              <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 cursor-pointer">
                <span className="text-xs">Screen Shake on Slam</span>
                <input
                  type="checkbox"
                  checked={settings.screenShake}
                  onChange={(e) => onUpdateSettings({ screenShake: e.target.checked })}
                  className="w-4 h-4 accent-cyan-500 rounded"
                />
              </label>

              {/* Haptic Feedback */}
              <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 cursor-pointer">
                <span className="text-xs">Touch Vibration (Haptic)</span>
                <input
                  type="checkbox"
                  checked={settings.hapticFeedback}
                  onChange={(e) => onUpdateSettings({ hapticFeedback: e.target.checked })}
                  className="w-4 h-4 accent-cyan-500 rounded"
                />
              </label>

              {/* Personal-Best Ghost Pace Comparison (FE-014) */}
              <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 cursor-pointer sm:col-span-2">
                <div>
                  <span className="text-xs block font-medium">Personal-Best Ghost Pace HUD</span>
                  <span className="text-[10px] text-slate-400">
                    Compare live progress against your own best Sprint, Marathon, or Ultra run (visual only)
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.enablePersonalBestGhost !== false}
                  onChange={(e) =>
                    onUpdateSettings({ enablePersonalBestGhost: e.target.checked })
                  }
                  className="w-4 h-4 accent-cyan-500 rounded"
                />
              </label>
            </div>
          </div>

          {/* Touch & Handling Ergonomics */}
          <div className="pt-4 border-t border-slate-800/80">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              <Smartphone className="w-4 h-4 text-cyan-400" />
              <span>Touch Controls & Handling</span>
            </div>

            <div className="space-y-3">
              {/* Board Swipe Gestures Toggle */}
              <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 cursor-pointer">
                <div>
                  <span className="text-xs block font-medium">Board Swipe Gestures</span>
                  <span className="text-[11px] text-slate-400">
                    Swipe matrix directly to move & slam pieces
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={settings.gestureControls}
                  onChange={(e) => onUpdateSettings({ gestureControls: e.target.checked })}
                  className="w-4 h-4 accent-cyan-500 rounded"
                />
              </label>

              {/* DAS / ARR Tuning */}
              <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-xs font-medium block">Delayed Auto Shift (DAS)</span>
                    <span className="text-[10px] text-slate-400">Initial hold delay before repeat</span>
                  </div>
                  <span className="text-xs font-mono font-bold text-cyan-400">{settings.das}ms</span>
                </div>
                <input
                  type="range"
                  min="100"
                  max="280"
                  step="10"
                  value={settings.das}
                  onChange={(e) => onUpdateSettings({ das: parseInt(e.target.value) })}
                  className="w-full accent-cyan-500"
                />

                <div className="flex items-center justify-between pt-1">
                  <div>
                    <span className="text-xs font-medium block">Auto Repeat Rate (ARR)</span>
                    <span className="text-[10px] text-slate-400">Movement speed while holding button</span>
                  </div>
                  <span className="text-xs font-mono font-bold text-cyan-400">{settings.arr}ms</span>
                </div>
                <input
                  type="range"
                  min="20"
                  max="70"
                  step="5"
                  value={settings.arr}
                  onChange={(e) => onUpdateSettings({ arr: parseInt(e.target.value) })}
                  className="w-full accent-cyan-500"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800/80 bg-slate-950/50 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl text-xs font-bold bg-cyan-600 hover:bg-cyan-500 text-white transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
