/**
 * Blocato Arcade - Mobile App & PWA Installation Modal
 * Provides installation flow for Android & iOS plus native wrapper guidelines.
 */

import React, { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  Smartphone,
  Download,
  Share2,
  PlusSquare,
  CheckCircle2,
  X,
  Code,
  Copy,
  Check,
  Sparkles,
} from 'lucide-react';
import { ThemeConfig } from '../utils/themes';

interface InstallAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  themeConfig: ThemeConfig;
}

export const InstallAppModal: React.FC<InstallAppModalProps> = ({
  isOpen,
  onClose,
  themeConfig,
}) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [copiedCapacitor, setCopiedCapacitor] = useState(false);
  const [activeTab, setActiveTab] = useState<'mobile' | 'store'>('mobile');

  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';

  const handleInstallClick = async () => {
    const success = await install();
    if (success) {
      onClose();
    }
  };

  const capacitorCommands = `# 1. Install Capacitor
npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios

# 2. Initialize project for Blocato Arcade
npx cap init "Blocato Arcade" "com.blocato.arcade" --web-dir dist

# 3. Build web applet
npm run build

# 4. Add Android & iOS native targets
npx cap add android
npx cap add ios
npx cap sync

# 5. Open in Android Studio or Xcode to compile APK / IPA:
npx cap open android
npx cap open ios`;

  const copyCommands = () => {
    navigator.clipboard.writeText(capacitorCommands);
    setCopiedCapacitor(true);
    setTimeout(() => setCopiedCapacitor(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-sm animate-fade-in">
      <div
        className={`w-full max-w-lg rounded-2xl flex flex-col max-h-[90vh] shadow-2xl overflow-hidden border ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 sm:p-5 border-b border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base sm:text-lg font-bold font-arcade tracking-wide text-cyan-400">
              MOBILE & APP STORE
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab switcher: Mobile Home Screen vs Native App Store Wrapper */}
        <div className="px-4 py-2 border-b border-slate-800/60 flex gap-2">
          <button
            onClick={() => setActiveTab('mobile')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'mobile'
                ? 'bg-cyan-500 text-slate-950 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Mobile Install (iOS & Android)
          </button>
          <button
            onClick={() => setActiveTab('store')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'store'
                ? 'bg-cyan-500 text-slate-950 font-bold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Play Store / App Store (Native)
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs leading-relaxed text-slate-300">
          {activeTab === 'mobile' ? (
            <>
              {/* Already installed banner */}
              {isInstalled && (
                <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                  <span>
                    Blocato Arcade is currently running as an installed standalone app!
                  </span>
                </div>
              )}

              {/* Direct Android / Chrome 1-Click Install */}
              {isInstallable && (
                <div className="p-4 rounded-xl bg-cyan-950/40 border border-cyan-500/30 text-slate-200 flex flex-col gap-2.5">
                  <div className="flex items-center gap-2 font-bold text-sm text-cyan-300">
                    <Download className="w-4 h-4" />
                    <span>Instant 1-Tap Installation Available</span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Your browser supports direct installation. Install Blocato Arcade to your home screen for full-screen play and offline gameplay.
                  </p>
                  <button
                    onClick={handleInstallClick}
                    className="w-full py-2.5 px-4 rounded-xl font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center justify-center gap-2 text-xs shadow-md shadow-cyan-500/20 active:scale-95 transition-all"
                  >
                    <Download className="w-4 h-4" />
                    <span>Install Blocato Arcade</span>
                  </button>
                </div>
              )}

              {/* iOS / iPhone / iPad instructions */}
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 space-y-3">
                <div className="flex items-center gap-2 font-bold text-slate-200 text-xs">
                  <span className="w-2 h-2 rounded-full bg-cyan-400" />
                  <span>Apple iOS (iPhone & iPad) Setup</span>
                </div>
                <div className="space-y-2 text-[11px] text-slate-400">
                  <div className="flex items-start gap-2">
                    <span className="font-mono text-cyan-400 font-bold">1.</span>
                    <span>
                      Open this game in <strong>Safari</strong> on your iPhone or iPad.
                    </span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="font-mono text-cyan-400 font-bold">2.</span>
                    <span className="flex items-center gap-1.5 flex-wrap">
                      Tap the <strong>Share</strong> button <Share2 className="w-3.5 h-3.5 inline text-cyan-400" /> in Safari's bottom toolbar.
                    </span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="font-mono text-cyan-400 font-bold">3.</span>
                    <span className="flex items-center gap-1.5 flex-wrap">
                      Scroll down and tap <strong>Add to Home Screen</strong> <PlusSquare className="w-3.5 h-3.5 inline text-cyan-400" />.
                    </span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="font-mono text-cyan-400 font-bold">4.</span>
                    <span>
                      Tap <strong>Add</strong> in the top-right corner. Blocato Arcade will launch full-screen from your home screen with zero browser bars!
                    </span>
                  </div>
                </div>
              </div>

              {/* Android manual instructions */}
              <div className="p-4 rounded-xl bg-slate-950/60 border border-slate-800 space-y-3">
                <div className="flex items-center gap-2 font-bold text-slate-200 text-xs">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span>Android (Chrome / Samsung Internet / Edge)</span>
                </div>
                <div className="space-y-2 text-[11px] text-slate-400">
                  <div className="flex items-start gap-2">
                    <span className="font-mono text-emerald-400 font-bold">1.</span>
                    <span>Open in Chrome or your favorite Android browser.</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="font-mono text-emerald-400 font-bold">2.</span>
                    <span>Tap the three dots menu (⋮) in the top-right corner.</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <span className="font-mono text-emerald-400 font-bold">3.</span>
                    <span>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</span>
                  </div>
                </div>
              </div>

              {/* Benefits */}
              <div className="p-3 rounded-xl bg-slate-950/40 border border-slate-800/80 flex items-center justify-between text-[11px]">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>Works 100% offline with full audio, touch d-pad & high scores!</span>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Native App Store Packaging (Capacitor / TWA) */}
              <div className="space-y-3">
                <div>
                  <h3 className="font-bold text-slate-200 text-xs mb-1">
                    Native Android (.APK / .AAB) & iOS (.IPA) Compilation
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Because this project is built with React, Vite, and standard touch APIs, it can be compiled directly into native iOS and Android packages using <strong>Capacitor</strong> or <strong>Trusted Web Activity (Bubblewrap)</strong> without changing any code:
                  </p>
                </div>

                <div className="relative p-3 bg-slate-950 rounded-xl border border-slate-800 font-mono text-[11px] text-cyan-300 overflow-x-auto">
                  <pre>{capacitorCommands}</pre>
                  <button
                    onClick={copyCommands}
                    className="absolute top-2 right-2 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1 text-[10px] transition-colors"
                  >
                    {copiedCapacitor ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1.5 text-[11px] text-slate-400">
                  <div className="text-slate-200 font-semibold">Store Submission Readiness:</div>
                  <div>• <strong>Google Play Store:</strong> Package via Android Studio or Google Bubblewrap TWA as an .AAB bundle.</div>
                  <div>• <strong>Apple App Store:</strong> Archive in Xcode using your Apple Developer account into an .IPA binary.</div>
                  <div>• <strong>Touch & Audio:</strong> All touch controls, Web Audio sounds, and localStorage high scores translate 1:1 natively.</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-950/90 border border-amber-500/30 text-[10px] text-slate-400 font-mono space-y-1">
                  <div className="text-amber-400 font-bold flex items-center gap-1.5">
                    <span>REGISTERED TRADEMARK DECLARATION</span>
                  </div>
                  <div>Blocato Arcade is a proprietary original title by Gunjan Bhatjiwale. All rights reserved worldwide.</div>
                  <div>Any unauthorized publishing, trademark infringement, store submission, or cloning of the Blocato Arcade name, game design, assets, or identity without express written authorization will be subject to immediate legal enforcement and DMCA takedown.</div>
                </div>
              </div>
            </>
          )}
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
