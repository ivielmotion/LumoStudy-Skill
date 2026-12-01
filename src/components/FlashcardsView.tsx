import React, { useState } from 'react';
import { 
  RotateCw, 
  Volume2, 
  Check, 
  X, 
  HelpCircle, 
  Sparkles, 
  ChevronRight, 
  ChevronLeft,
  Quote,
  Lightbulb,
  Award
} from 'lucide-react';
import { Flashcard, ProcessedDocument, StudyActivityResult } from '../types';
import { sound } from '../utils/audio';
import { getScopeContextLabels } from '../utils/contextLabels';

interface FlashcardsViewProps {
  document: ProcessedDocument;
  onStudyActivityResult?: (result: StudyActivityResult) => void;
  onNewSession?: () => void;
}

export const FlashcardsView: React.FC<FlashcardsViewProps> = ({ document, onStudyActivityResult, onNewSession }) => {
  const [cards, setCards] = useState<Flashcard[]>(document.flashcards || []);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [reviewedCount, setReviewedCount] = useState(0);

  const currentCard = cards[currentIndex] || null;

  const handleFlip = () => {
    sound.playFlip();
    setIsFlipped(!isFlipped);
  };

  const handleRateCard = (rating: 'fácil' | 'medio' | 'difícil') => {
    if (rating === 'fácil') {
      sound.playCorrect();
    } else if (rating === 'medio') {
      sound.playClick();
    } else {
      sound.playWrong();
    }

    const updatedCards = [...cards];
    updatedCards[currentIndex] = {
      ...currentCard,
      difficulty: rating
    };

    setCards(updatedCards);
    setReviewedCount(prev => prev + 1);
    if (onStudyActivityResult) {
      onStudyActivityResult({
        activityId: currentCard.id,
        kind: 'flashcard',
        lessonKnowledgeItemIds: currentCard.knowledgeItemIds || [],
        score: rating === 'fácil' ? 1.0 : rating === 'medio' ? 0.5 : 0.0,
        status: 'completed'
      });
    }

    // Next Card
    setIsFlipped(false);
    setShowHint(false);
    if (currentIndex < cards.length - 1) {
      setCurrentIndex(prev => prev + 1);
    } else {
      // Loop back or reset index
      setCurrentIndex(0);
    }
  };

  const handleSpeak = (text: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'es-ES';
      utterance.rate = 0.95;
      window.speechSynthesis.speak(utterance);
    }
  };

  // Contextual labels
  const scopeLabels = getScopeContextLabels(document.scope);

  return (
    <div className="space-y-6 max-w-3xl mx-auto pb-12 animate-fade-in">
      {document.bankStats && (
        <div className="p-4 bg-slate-900 text-slate-200 border border-slate-800 rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-md">
          <div className="space-y-0.5 text-xs">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-400 font-bold border border-indigo-500/30">
                Sesión #{document.sessionStats?.sequence || 1}
              </span>
              <span className="font-semibold text-slate-300">
                Ronda actual: {cards.length} tarjetas de {document.bankStats.totalFlashcards} en el banco completo
              </span>
            </div>
            <p className="text-slate-400 text-[11px]">
              {scopeLabels.bankTotalLabel}: {document.bankStats.totalFlashcards} flashcards · {document.bankStats.totalQuizzes} quiz · {document.bankStats.totalArcade} arcade ({document.bankStats.totalActivities} actividades)
            </p>
          </div>
          {onNewSession && (
            <button
              onClick={onNewSession}
              className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-medium text-xs transition-colors flex items-center gap-1.5 shadow-sm"
            >
              <RotateCw className="w-3.5 h-3.5" /> Siguiente Sesión / Rotar
            </button>
          )}
        </div>
      )}
      
      {cards.length === 0 ? (
        <div className="p-10 text-center rounded-3xl bg-slate-900 border border-slate-800 text-slate-300 space-y-4 my-4 shadow-md">
          <Sparkles className="w-10 h-10 text-indigo-400 mx-auto" />
          <h3 className="text-base font-bold text-white">
            {document.bankStats?.totalFlashcards && document.bankStats.totalFlashcards > 0
              ? 'Esta ronda no incluye Flashcards entre las actividades disponibles'
              : scopeLabels.emptyToolHeading('Flashcards')}
          </h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            {document.bankStats?.totalFlashcards && document.bankStats.totalFlashcards > 0
              ? scopeLabels.emptyBankDescription(document.bankStats.totalFlashcards, 'Flashcards')
              : scopeLabels.emptyPackageMissing('tarjetas de memoria autogeneradas')}
          </p>
          {onNewSession && document.bankStats?.totalFlashcards && document.bankStats.totalFlashcards > 0 ? (
            <button
              onClick={onNewSession}
              className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-semibold shadow-sm transition-colors mt-2"
            >
              <RotateCw className="w-4 h-4" /> Siguiente Sesión / Rotar Actividades
            </button>
          ) : null}
        </div>
      ) : (
        <>
          {/* Top Bento Controls */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-5 rounded-3xl bg-white border border-slate-200 shadow-sm">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <span>Mazo de Flashcards</span>
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 font-bold">
                  Tarjeta {currentIndex + 1} de {cards.length}
                </span>
              </h2>
              <p className="text-xs text-slate-500 font-medium">
                Revisadas en esta sesión: {reviewedCount}
              </p>
            </div>

            {currentCard?.category && (
              <span className="text-xs px-3 py-1 rounded-full bg-slate-50 text-slate-700 font-semibold border border-slate-200">
                {currentCard.category}
              </span>
            )}
          </div>

      {/* 3D Flip Card Container */}
      <div className="perspective-1000 min-h-[340px] flex flex-col cursor-pointer" onClick={handleFlip}>
        <div
          className={`relative w-full flex-1 rounded-3xl transition-all duration-500 transform-style-3d shadow-sm ${
            isFlipped 
              ? 'bg-indigo-900 text-white border-2 border-indigo-700' 
              : 'bg-white text-slate-900 border border-slate-200 hover:border-indigo-300'
          }`}
        >
          {/* Card Content - Front vs Back */}
          <div className="p-8 flex flex-col justify-between min-h-[340px] h-full">
            
            {/* Top Bar on Card */}
            <div className="flex items-center justify-between">
              <span className={`text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full border ${
                isFlipped 
                  ? 'bg-indigo-800/80 text-indigo-200 border-indigo-700/80' 
                  : 'bg-slate-100 text-slate-700 border-slate-200'
              }`}>
                {isFlipped ? '💡 RESPUESTA' : '❓ PREGUNTA / CONCEPTO'}
              </span>

              <div className="flex items-center gap-2">
                <button
                  onClick={(e) => handleSpeak(isFlipped ? currentCard.back : currentCard.front, e)}
                  className={`p-2 rounded-xl border transition-colors ${
                    isFlipped 
                      ? 'bg-indigo-800 text-indigo-200 border-indigo-700 hover:bg-indigo-700' 
                      : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                  }`}
                  title="Escuchar pronunciación por voz"
                >
                  <Volume2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Main Text */}
            <div className="my-auto py-6 text-center space-y-4">
              {!isFlipped ? (
                <h3 className="text-xl sm:text-2xl font-bold text-slate-900 leading-relaxed">
                  {currentCard.front}
                </h3>
              ) : (
                <div className="space-y-4">
                  <p className="text-lg sm:text-xl font-medium text-indigo-100 leading-relaxed">
                    {currentCard.back}
                  </p>

                  {currentCard.mnemonic && (
                    <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/20 text-amber-200 border border-amber-500/30 text-xs font-medium max-w-md mx-auto">
                      <Lightbulb className="w-4 h-4 text-amber-300 shrink-0" />
                      <span><strong>Truco Mnemotécnico:</strong> {currentCard.mnemonic}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Bottom Citation or Hint */}
            <div className={`pt-4 border-t flex items-center justify-between text-xs ${
              isFlipped ? 'border-indigo-800/80 text-indigo-200' : 'border-slate-100 text-slate-500'
            }`}>
              {currentCard.hint && !isFlipped && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowHint(!showHint);
                  }}
                  className="text-amber-600 hover:underline flex items-center gap-1 font-bold"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>{showHint ? `Pista: ${currentCard.hint}` : 'Ver Pista'}</span>
                </button>
              )}

              {isFlipped && currentCard.sourceQuote && (
                <p className="text-[11px] text-indigo-200/80 italic truncate max-w-full">
                  💬 "{currentCard.sourceQuote}"
                </p>
              )}

              <span className={`ml-auto text-[11px] flex items-center gap-1 font-semibold ${
                isFlipped ? 'text-indigo-300' : 'text-slate-400'
              }`}>
                <RotateCw className="w-3 h-3" />
                Haz clic para voltear
              </span>
            </div>

          </div>
        </div>
      </div>

      {/* Rating Buttons - When card is flipped */}
      {isFlipped ? (
        <div className="space-y-3 animate-fade-in">
          <p className="text-center text-xs font-bold text-slate-500">
            ¿Qué tan bien recordaste la respuesta?
          </p>
          <div className="grid grid-cols-3 gap-3">
            <button
              onClick={() => handleRateCard('difícil')}
              className="py-3.5 px-4 rounded-2xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-800 font-bold text-xs sm:text-sm transition-all hover:scale-[1.02] active:scale-[0.98] flex flex-col items-center gap-1 shadow-xs"
              id="rate-hard-button"
            >
              <span>🔴 Difícil</span>
              <span className="text-[10px] text-red-600 font-normal">+5 XP</span>
            </button>

            <button
              onClick={() => handleRateCard('medio')}
              className="py-3.5 px-4 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs sm:text-sm transition-all hover:scale-[1.02] active:scale-[0.98] flex flex-col items-center gap-1 shadow-xs"
              id="rate-medium-button"
            >
              <span>🟡 Medio</span>
              <span className="text-[10px] text-amber-700 font-normal">+15 XP</span>
            </button>

            <button
              onClick={() => handleRateCard('fácil')}
              className="py-3.5 px-4 rounded-2xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 font-bold text-xs sm:text-sm transition-all hover:scale-[1.02] active:scale-[0.98] flex flex-col items-center gap-1 shadow-xs"
              id="rate-easy-button"
            >
              <span>🟢 Fácil</span>
              <span className="text-[10px] text-emerald-700 font-normal">+25 XP</span>
            </button>
          </div>
        </div>
      ) : (
        /* Prev / Next Navigation */
        <div className="flex items-center justify-between">
          <button
            onClick={() => {
              setIsFlipped(false);
              setShowHint(false);
              setCurrentIndex(prev => (prev > 0 ? prev - 1 : cards.length - 1));
            }}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 hover:bg-slate-50 text-xs font-bold shadow-xs"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Anterior</span>
          </button>

          <button
            onClick={handleFlip}
            className="px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold shadow-md shadow-indigo-200 transition-all hover:scale-105"
          >
            Voltear Tarjeta (Espacio)
          </button>

          <button
            onClick={() => {
              setIsFlipped(false);
              setShowHint(false);
              setCurrentIndex(prev => (prev < cards.length - 1 ? prev + 1 : 0));
            }}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 hover:text-slate-900 hover:bg-slate-50 text-xs font-bold shadow-xs"
          >
            <span>Siguiente</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
        </>
      )}

    </div>
  );
};
