/**
 * Blocato Arcade - Interactive Score Share Modal
 * Generates an 80s arcade tournament trading card on HTML5 Canvas.
 * Supports direct posting to X, Facebook, LinkedIn, WhatsApp, Native Mobile Share, and Image Download.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { ShareScoreData } from '../types/auth';
import { resolveAvatarGrid } from '../utils/avatars';
import { soundEngine } from '../utils/soundEngine';
import {
  X as CloseIcon,
  Share2,
  Download,
  Copy,
  Check,
  Smartphone,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';

interface ScoreShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  data: ShareScoreData;
  themeConfig: ThemeConfig;
}

type CardTheme = 'cyber' | 'gold' | 'synth' | 'matrix';

export const ScoreShareModal: React.FC<ScoreShareModalProps> = ({
  isOpen,
  onClose,
  data,
  themeConfig,
}) => {
  const [cardTheme, setCardTheme] = useState<CardTheme>('cyber');
  const [customCaption, setCustomCaption] = useState('');
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const formatDuration = (ms?: number) => {
    if (!ms) return '0m 00s';
    const totalSecs = Math.max(0, Math.floor(ms / 1000));
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins}m ${secs.toString().padStart(2, '0')}s`;
  };

  // Default share text
  useEffect(() => {
    if (isOpen) {
      setCopied(false);
      const scoreStr = data.score.toLocaleString();
      const defaultText = `🎮 Just set a high score of ${scoreStr} in ${data.mode.toUpperCase()} on Blocato Arcade! 🧱🔥\nCan you beat my record? Play now and test your skills! #BlocatoArcade #Arcade #PuzzleGame`;
      setCustomCaption(defaultText);
    }
  }, [isOpen, data]);

  // Draw Card to HTML5 Canvas
  const drawCard = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Dimensions: 1200 x 675 (16:9 Twitter/Facebook/LinkedIn optimal card)
    const W = 1200;
    const H = 675;
    canvas.width = W;
    canvas.height = H;

    // Theme palettes
    const themes = {
      cyber: {
        bgStart: '#090d16',
        bgEnd: '#020617',
        accent: '#38bdf8',
        secondary: '#f43f5e',
        gold: '#eab308',
        gridLines: 'rgba(56, 189, 248, 0.1)',
      },
      gold: {
        bgStart: '#1a1303',
        bgEnd: '#0a0801',
        accent: '#eab308',
        secondary: '#f59e0b',
        gold: '#fbbf24',
        gridLines: 'rgba(234, 179, 8, 0.12)',
      },
      synth: {
        bgStart: '#1e082b',
        bgEnd: '#080112',
        accent: '#d946ef',
        secondary: '#f97316',
        gold: '#38bdf8',
        gridLines: 'rgba(217, 70, 239, 0.12)',
      },
      matrix: {
        bgStart: '#021808',
        bgEnd: '#010903',
        accent: '#22c55e',
        secondary: '#10b981',
        gold: '#4ade80',
        gridLines: 'rgba(34, 197, 94, 0.12)',
      },
    };

    const t = themes[cardTheme] || themes.cyber;

    // 1. Background Gradient
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, t.bgStart);
    bgGrad.addColorStop(1, t.bgEnd);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // 2. Retro Grid Lines
    ctx.strokeStyle = t.gridLines;
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y < H; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // 3. Glowing Outer Border
    ctx.strokeStyle = t.accent;
    ctx.lineWidth = 8;
    ctx.strokeRect(20, 20, W - 40, H - 40);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 2;
    ctx.strokeRect(30, 30, W - 60, H - 60);

    // 4. Header Bar
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(32, 32, W - 64, 80);
    ctx.fillStyle = t.accent;
    ctx.fillRect(32, 110, W - 64, 3);

    // Brand Title
    ctx.font = 'bold 36px monospace, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.fillText('BLOCATO ARCADE', 60, 85);

    ctx.fillStyle = t.gold;
    ctx.font = 'bold 20px monospace';
    ctx.fillText('OFFICIAL TOURNAMENT SCORECARD', 460, 84);

    // Verified Stamp Right
    ctx.textAlign = 'right';
    ctx.font = 'bold 18px monospace';
    ctx.fillStyle = t.accent;
    ctx.fillText('VERIFIED ARCADE RECORD', W - 60, 84);

    // 5. Player Zone (Left Column)
    // Avatar Box
    const avatarX = 70;
    const avatarY = 160;
    const avatarSize = 160;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(avatarX, avatarY, avatarSize, avatarSize);
    ctx.strokeStyle = t.accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(avatarX, avatarY, avatarSize, avatarSize);

    // Draw 10x10 pixel avatar
    const grid = resolveAvatarGrid(data.avatar);
    const cellSize = avatarSize / 10;
    grid.forEach((row, r) => {
      row.forEach((col, c) => {
        if (col && col !== 'transparent') {
          ctx.fillStyle = col;
          ctx.fillRect(avatarX + c * cellSize, avatarY + r * cellSize, cellSize, cellSize);
        }
      });
    });

    // Player Name
    ctx.textAlign = 'left';
    ctx.font = 'bold 36px monospace';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(data.playerName, 260, 205);

    // Player Subtitle / Mode
    ctx.font = 'bold 22px monospace';
    ctx.fillStyle = t.accent;
    ctx.fillText(
      `MODE: ${data.mode.toUpperCase()}  ·  LEVEL ${data.level}`,
      260,
      245
    );

    ctx.font = '16px monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(
      `PLAYED ON: ${data.date || new Date().toISOString().split('T')[0]}  ·  BLOCATO ARCADE`,
      260,
      280
    );

    // 6. Huge High Score Box (Center / Right)
    const scoreBoxX = 260;
    const scoreBoxY = 320;
    const scoreBoxW = W - 320;
    const scoreBoxH = 150;

    ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
    ctx.fillRect(scoreBoxX, scoreBoxY, scoreBoxW, scoreBoxH);
    ctx.strokeStyle = t.gold;
    ctx.lineWidth = 3;
    ctx.strokeRect(scoreBoxX, scoreBoxY, scoreBoxW, scoreBoxH);

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 18px monospace';
    ctx.fillText('FINAL SCORE', scoreBoxX + 24, scoreBoxY + 40);

    ctx.fillStyle = t.gold;
    ctx.font = 'bold 72px monospace';
    ctx.fillText(data.score.toLocaleString(), scoreBoxX + 20, scoreBoxY + 115);

    ctx.fillStyle = t.accent;
    ctx.font = 'bold 28px monospace';
    ctx.fillText('PTS', scoreBoxX + 24 + ctx.measureText(data.score.toLocaleString()).width + 15, scoreBoxY + 112);

    // 7. Stats Grid (Bottom Row)
    const stats = [
      { label: 'LINES', val: `${data.lines}` },
      { label: 'TIME', val: formatDuration(data.timeMs) },
      { label: 'BLOCATOS', val: `${data.tetrises ?? 0}` },
      { label: 'T-SPINS', val: `${data.tSpins ?? 0}` },
      { label: 'MAX COMBO', val: `x${data.maxCombo ?? 0}` },
    ];

    const statW = (W - 140) / stats.length;
    stats.forEach((st, idx) => {
      const sx = 70 + idx * statW;
      const sy = 500;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.7)';
      ctx.fillRect(sx, sy, statW - 15, 80);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx, sy, statW - 15, 80);

      ctx.font = '14px monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(st.label, sx + 15, sy + 30);

      ctx.font = 'bold 26px monospace';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(st.val, sx + 15, sy + 65);
    });

    // 8. Footer Trademark Notice
    ctx.textAlign = 'center';
    ctx.font = '13px monospace';
    ctx.fillStyle = '#64748b';
    ctx.fillText(
      'BLOCATO ARCADE · CHALLENGE THIS SCORE ON WEB & MOBILE',
      W / 2,
      H - 38
    );
  }, [cardTheme, data]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(drawCard, 50);
    }
  }, [isOpen, drawCard]);

  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';
  const scoreFormatted = data.score.toLocaleString();
  const shareUrl = typeof window !== 'undefined' ? window.location.href : '';

  // 1-Click X (Twitter) Share
  const handleShareX = () => {
    soundEngine.playButtonClick();
    const text = encodeURIComponent(customCaption);
    const url = encodeURIComponent(shareUrl);
    const twitterUrl = `https://twitter.com/intent/tweet?text=${text}&url=${url}`;
    window.open(twitterUrl, '_blank', 'width=600,height=450');
  };

  // 1-Click Facebook Share
  const handleShareFacebook = () => {
    soundEngine.playButtonClick();
    const url = encodeURIComponent(shareUrl);
    const fbUrl = `https://www.facebook.com/sharer/sharer.php?u=${url}&quote=${encodeURIComponent(customCaption)}`;
    window.open(fbUrl, '_blank', 'width=600,height=500');
  };

  // 1-Click LinkedIn Share
  const handleShareLinkedIn = () => {
    soundEngine.playButtonClick();
    const url = encodeURIComponent(shareUrl);
    const liUrl = `https://www.linkedin.com/sharing/share-offsite/?url=${url}`;
    window.open(liUrl, '_blank', 'width=600,height=550');
  };

  // 1-Click WhatsApp Share
  const handleShareWhatsApp = () => {
    soundEngine.playButtonClick();
    const text = encodeURIComponent(`${customCaption}\n\n${shareUrl}`);
    const waUrl = `https://api.whatsapp.com/send?text=${text}`;
    window.open(waUrl, '_blank');
  };

  // Native Mobile Web Share API
  const handleNativeShare = async () => {
    soundEngine.playButtonClick();
    if (navigator.share) {
      try {
        const canvas = canvasRef.current;
        if (canvas && canvas.toBlob) {
          canvas.toBlob(async (blob) => {
            if (blob && navigator.canShare && navigator.canShare({ files: [new File([blob], 'blocato-score.png', { type: 'image/png' })] })) {
              const file = new File([blob], 'blocato-score.png', { type: 'image/png' });
              await navigator.share({
                title: `Blocato Arcade Score: ${scoreFormatted} PTS`,
                text: customCaption,
                url: shareUrl,
                files: [file],
              });
            } else {
              await navigator.share({
                title: `Blocato Arcade Score: ${scoreFormatted} PTS`,
                text: customCaption,
                url: shareUrl,
              });
            }
          });
        } else {
          await navigator.share({
            title: `Blocato Arcade Score: ${scoreFormatted} PTS`,
            text: customCaption,
            url: shareUrl,
          });
        }
      } catch (e) {
        console.warn('Share cancelled or failed', e);
      }
    } else {
      handleCopyText();
    }
  };

  // Download High-Res Image Card
  const handleDownloadImage = () => {
    soundEngine.playButtonClick();
    setDownloading(true);
    const canvas = canvasRef.current;
    if (!canvas) return;

    try {
      const dataUrl = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `blocato-score-${data.playerName.toLowerCase().replace(/\s+/g, '-')}-${data.score}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      soundEngine.playLevelUp();
    } finally {
      setDownloading(false);
    }
  };

  // Copy Post Text
  const handleCopyText = () => {
    soundEngine.playButtonClick();
    navigator.clipboard.writeText(`${customCaption}\n\n🎮 Play: ${shareUrl}`).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full max-w-2xl rounded-2xl flex flex-col max-h-[92vh] shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <Trophy className="w-5 h-5 text-amber-400" />
            <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide flex items-center">
              SHARE SCORE <span className="text-cyan-400 text-xs ml-1.5 font-sans">& BRAG CARD</span>
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <CloseIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Card Style Selector */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-mono uppercase text-slate-400 flex items-center gap-1 font-semibold">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              Card Aesthetic Theme:
            </span>
            <div className="flex gap-1.5">
              {(
                [
                  { id: 'cyber', label: 'Cyber Neon' },
                  { id: 'gold', label: 'Retro Gold' },
                  { id: 'synth', label: 'Synthwave' },
                  { id: 'matrix', label: 'Matrix' },
                ] as const
              ).map((th) => (
                <button
                  key={th.id}
                  onClick={() => {
                    setCardTheme(th.id);
                    soundEngine.playButtonClick();
                  }}
                  className={`px-2.5 py-1 text-xs rounded-lg font-medium transition-all ${
                    cardTheme === th.id
                      ? 'bg-cyan-500 text-slate-950 font-bold shadow-sm shadow-cyan-500/20'
                      : 'bg-slate-950 border border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {th.label}
                </button>
              ))}
            </div>
          </div>

          {/* Real-Time Rendered Canvas Card Preview */}
          <div className="rounded-xl overflow-hidden border border-slate-800 bg-slate-950 shadow-inner p-1">
            <canvas
              ref={canvasRef}
              className="w-full h-auto rounded-lg block shadow-lg"
              style={{ maxHeight: '300px', objectFit: 'contain' }}
            />
          </div>

          {/* Social Caption Editor */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-300">
                Post Caption / Status:
              </label>
              <button
                type="button"
                onClick={handleCopyText}
                className="text-[11px] text-cyan-400 hover:underline flex items-center gap-1"
              >
                {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied to Clipboard!' : 'Copy Post Text'}</span>
              </button>
            </div>
            <textarea
              rows={3}
              value={customCaption}
              onChange={(e) => setCustomCaption(e.target.value)}
              className="w-full p-2.5 text-xs font-sans rounded-xl bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-cyan-500"
            />
          </div>

          {/* 1-Click Interactive Social Platforms */}
          <div className="space-y-2">
            <span className="text-[11px] font-mono uppercase text-slate-400 block font-semibold">
              Post Directly to Your Favorite Platforms:
            </span>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {/* X / Twitter */}
              <button
                onClick={handleShareX}
                className="py-2.5 px-3 rounded-xl bg-black hover:bg-slate-900 border border-slate-800 text-white font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-sm active:scale-95"
              >
                <span className="text-sm font-black">𝕏</span>
                <span>Share to X</span>
              </button>

              {/* Facebook */}
              <button
                onClick={handleShareFacebook}
                className="py-2.5 px-3 rounded-xl bg-[#1877F2] hover:bg-blue-600 text-white font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-sm active:scale-95"
              >
                <span className="font-bold text-sm">f</span>
                <span>Facebook</span>
              </button>

              {/* LinkedIn */}
              <button
                onClick={handleShareLinkedIn}
                className="py-2.5 px-3 rounded-xl bg-[#0A66C2] hover:bg-sky-600 text-white font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-sm active:scale-95"
              >
                <span className="font-bold text-xs">in</span>
                <span>LinkedIn</span>
              </button>

              {/* WhatsApp */}
              <button
                onClick={handleShareWhatsApp}
                className="py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-emerald-600 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-sm active:scale-95"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>WhatsApp</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer Actions: Download Image & Native Mobile Share */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <button
              onClick={handleDownloadImage}
              disabled={downloading}
              className="py-2 px-3.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition-all shadow-sm"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloading ? 'Exporting...' : 'Save Image Card (.PNG)'}</span>
            </button>

            {typeof navigator !== 'undefined' && 'share' in navigator && (
              <button
                onClick={handleNativeShare}
                className="py-2 px-3.5 rounded-xl text-xs font-bold bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/30 flex items-center gap-1.5 transition-all"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Mobile App Share</span>
              </button>
            )}
          </div>

          <button
            onClick={onClose}
            className="py-2 px-4 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-md shadow-cyan-500/20"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
