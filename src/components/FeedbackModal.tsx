/**
 * Blocato® Arcade — Player Feedback Modal
 *
 * Accessible from Header and Game Over modal. Submits validated player ratings,
 * category, message, and optional recent run context to the Admin Feedback Inbox.
 */

import React, { useState, useEffect } from 'react';
import { X, Star, Send, CheckCircle2, AlertCircle, MessageSquare } from 'lucide-react';
import type { GameMode } from '../types/tetris';
import type { ThemeConfig } from '../utils/themes';
import { GAME_MODE_RULES } from '../config/gameplayConfig';
import {
  submitPlayerFeedback,
  type ClientFeedbackCategory,
} from '../services/cloudService';
import { soundEngine } from '../utils/soundEngine';

interface FeedbackModalProps {
  isOpen: boolean;
  onClose: () => void;
  playerName: string;
  currentMode?: GameMode;
  lastScore?: number;
  themeConfig: ThemeConfig;
}

const CATEGORIES: { id: ClientFeedbackCategory; label: string }[] = [
  { id: 'gameplay', label: 'Gameplay' },
  { id: 'rewards', label: 'Rewards' },
  { id: 'idea', label: 'Feature Idea' },
  { id: 'bug', label: 'Bug Report' },
  { id: 'other', label: 'Other' },
];

export const FeedbackModal: React.FC<FeedbackModalProps> = ({
  isOpen,
  onClose,
  playerName,
  currentMode,
  lastScore,
  themeConfig,
}) => {
  const [rating, setRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [category, setCategory] = useState<ClientFeedbackCategory>('gameplay');
  const [message, setMessage] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setSubmitted(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const isGameboy = themeConfig.id === 'gameboy';
  const activeStars = hoverRating || rating;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = message.trim();
    if (trimmed.length < 3) {
      setError('Please write at least a short note (3 or more characters).');
      return;
    }

    setSubmitting(true);
    setError(null);
    const res = await submitPlayerFeedback({
      rating,
      category,
      message: trimmed,
      playerName: playerName || 'Arcade Player',
      mode: currentMode,
      lastScore: typeof lastScore === 'number' && lastScore > 0 ? lastScore : undefined,
    });
    setSubmitting(false);

    if (!res.ok) {
      setError(res.error || 'Could not send feedback right now. Please try again.');
      return;
    }

    soundEngine.playLevelUp();
    setMessage('');
    setSubmitted(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Send Player Feedback"
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-5 sm:p-6 shadow-2xl ${
          isGameboy
            ? 'bg-[#8b956d] border-[#2b3820] text-[#1e2816]'
            : 'bg-slate-900 border-slate-800 text-slate-100'
        }`}
      >
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base font-bold">Share Feedback</h2>
          </div>
          <button
            type="button"
            onClick={() => {
              soundEngine.playButtonClick();
              onClose();
            }}
            aria-label="Close feedback modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {submitted ? (
          <div className="py-8 text-center space-y-3">
            <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
            <h3 className="text-base font-bold text-slate-100">Thanks for your feedback</h3>
            <p className="text-xs text-slate-400 max-w-xs mx-auto leading-relaxed">
              Your note has been delivered directly to the Blocato Arcade team.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors cursor-pointer"
              >
                Back to Arcade
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="pt-4 space-y-4">
            {/* Star Rating */}
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-2">
                How is your experience so far?
              </label>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    onClick={() => {
                      soundEngine.playButtonClick();
                      setRating(star);
                    }}
                    aria-label={`Rate ${star} out of 5 stars`}
                    className="p-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Star
                      className={`w-6 h-6 transition-colors ${
                        star <= activeStars
                          ? 'text-amber-400 fill-amber-400'
                          : 'text-slate-600'
                      }`}
                    />
                  </button>
                ))}
                <span className="ml-2 text-xs font-mono text-slate-400 tabular-nums">
                  {rating}/5
                </span>
              </div>
            </div>

            {/* Category */}
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-2">Topic</label>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((cat) => {
                  const active = category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        soundEngine.playButtonClick();
                        setCategory(cat.id);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap transition-colors cursor-pointer ${
                        active
                          ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Message */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="feedback-message" className="text-xs font-medium text-slate-300">
                  Your message
                </label>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {message.length}/600
                </span>
              </div>
              <textarea
                id="feedback-message"
                rows={4}
                maxLength={600}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Tell us what you enjoyed, what felt off, or what you want to see next..."
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500 resize-none"
              />
            </div>

            {/* Optional Gameplay Context */}
            {currentMode && (
              <div className="text-[11px] font-mono text-slate-400">
                Context: {GAME_MODE_RULES[currentMode].label}
                {typeof lastScore === 'number' && lastScore > 0
                  ? ` · Last score ${lastScore.toLocaleString()} pts`
                  : ''}
              </div>
            )}

            {error && (
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-200 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-cyan-500 hover:bg-cyan-400 disabled:opacity-60 text-slate-950 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{submitting ? 'Sending...' : 'Send Feedback'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
