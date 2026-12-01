import React, { useState, useEffect } from 'react';
import confetti from 'canvas-confetti';
import { 
  Gamepad2, 
  Zap, 
  Timer, 
  Trophy, 
  Flame, 
  RotateCcw, 
  CheckCircle2, 
  XCircle,
  HelpCircle,
  Sparkles,
  Swords,
  Target,
  Brain,
  RotateCw
} from 'lucide-react';
import { ProcessedDocument, MatchPair, SpeedQuestion, ClozeItem, StudyActivityResult } from '../types';
import { sound } from '../utils/audio';
import { getScopeContextLabels } from '../utils/contextLabels';

interface ArcadeViewProps {
  document: ProcessedDocument;
  onStudyActivityResult?: (result: StudyActivityResult) => void;
  onNewSession?: () => void;
}

type GameMode = 'matcher' | 'speed' | 'cloze';

export const ArcadeView: React.FC<ArcadeViewProps> = ({ document, onStudyActivityResult, onNewSession }) => {
  const [activeGame, setActiveGame] = useState<GameMode>(() => (
    document.matchPairs.length > 0
      ? 'matcher'
      : document.speedQuestions.length > 0
        ? 'speed'
        : document.clozeItems.length > 0
          ? 'cloze'
          : 'matcher'
  ));

  const emittedActivitiesRef = React.useRef<Set<string>>(new Set());

  const triggerOutcome = (
    activityId: string,
    kind: any,
    itemIds: string[],
    score: number,
    status: 'completed' | 'abandoned'
  ) => {
    const key = `${activityId}:${status}`;
    if (emittedActivitiesRef.current.has(key)) return;
    emittedActivitiesRef.current.add(key);

    if (onStudyActivityResult) {
      onStudyActivityResult({
        activityId,
        kind,
        lessonKnowledgeItemIds: itemIds,
        score,
        status
      });
    }
  };

  // --- GAME 1: CONCEPT MATCHER STATES ---
  const [matcherPairs, setMatcherPairs] = useState<{ id: string; text: string; type: 'term' | 'def'; pairId: string; isMatched: boolean }[]>([]);
  const [selectedMatcherCard, setSelectedMatcherCard] = useState<{ id: string; type: 'term' | 'def'; pairId: string } | null>(null);
  const [matcherScore, setMatcherScore] = useState(0);
  const [matcherCombo, setMatcherCombo] = useState(0);
  const [matcherTime, setMatcherTime] = useState(60);
  const [isMatcherFinished, setIsMatcherFinished] = useState(false);

  // --- GAME 2: SPEED RECALL STATES ---
  const speedQuestions = document.speedQuestions;
  const [speedIndex, setSpeedIndex] = useState(0);
  const [speedScore, setSpeedScore] = useState(0);
  const [speedTimer, setSpeedTimer] = useState(10);
  const [isSpeedFinished, setIsSpeedFinished] = useState(false);
  const speedQuestionCountRef = React.useRef(speedQuestions.length);

  // --- GAME 3: CLOZE CHALLENGE STATES ---
  const clozeItems = document.clozeItems;
  const [clozeIndex, setClozeIndex] = useState(0);
  const [selectedClozeWord, setSelectedClozeWord] = useState<string | null>(null);
  const [clozeScore, setClozeScore] = useState(0);
  const [isClozeFinished, setIsClozeFinished] = useState(false);

  // --- INIT MATCHER GAME ---
  const initMatcherGame = () => {
    const rawPairs = document.matchPairs.slice(0, 6);
    const cards: { id: string; text: string; type: 'term' | 'def'; pairId: string; isMatched: boolean }[] = [];

    rawPairs.forEach((pair) => {
      cards.push({ id: `t-${pair.id}`, text: pair.term, type: 'term', pairId: pair.id, isMatched: false });
      cards.push({ id: `d-${pair.id}`, text: pair.definition, type: 'def', pairId: pair.id, isMatched: false });
    });

    // Shuffle cards
    const shuffled = [...cards].sort(() => Math.random() - 0.5);

    setMatcherPairs(shuffled);
    setSelectedMatcherCard(null);
    setMatcherScore(0);
    setMatcherCombo(0);
    setMatcherTime(60);
    setIsMatcherFinished(false);
  };

  useEffect(() => {
    emittedActivitiesRef.current.clear();
    initMatcherGame();
    setSpeedIndex(0);
    setSpeedScore(0);
    setSpeedTimer(10);
    setIsSpeedFinished(false);
    setClozeIndex(0);
    setClozeScore(0);
    setSelectedClozeWord(null);
    setIsClozeFinished(false);
    setActiveGame(
      document.matchPairs.length > 0
        ? 'matcher'
        : document.speedQuestions.length > 0
          ? 'speed'
          : document.clozeItems.length > 0
            ? 'cloze'
            : 'matcher'
    );
  }, [document.id, document.sessionId]);

  // Matcher Timer Effect
  useEffect(() => {
    if (activeGame !== 'matcher' || isMatcherFinished) return;

    const interval = setInterval(() => {
      setMatcherTime((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [activeGame, isMatcherFinished]);

  // Matcher Timeout Handler Effect
  useEffect(() => {
    if (activeGame === 'matcher' && matcherTime <= 0 && !isMatcherFinished) {
      setIsMatcherFinished(true);
      const unmatchedPairIds = Array.from(new Set<string>(matcherPairs.filter(c => !c.isMatched).map(c => c.pairId)));
      unmatchedPairIds.forEach((pairId: string) => {
        const realPair = document.matchPairs.find(p => p.id === pairId);
        if (realPair) {
          triggerOutcome(
            pairId,
            'match',
            realPair.knowledgeItemIds || [],
            0.0,
            'abandoned'
          );
        }
      });
    }
  }, [matcherTime, activeGame, isMatcherFinished, matcherScore, matcherPairs]);

  // Matcher Card Click Handler
  const handleMatcherCardClick = (card: { id: string; text: string; type: 'term' | 'def'; pairId: string; isMatched: boolean }) => {
    if (card.isMatched || isMatcherFinished) return;

    sound.playClick();

    if (!selectedMatcherCard) {
      setSelectedMatcherCard({ id: card.id, type: card.type, pairId: card.pairId });
      return;
    }

    if (selectedMatcherCard.id === card.id) {
      // Unselect if clicked same
      setSelectedMatcherCard(null);
      return;
    }

    // Check match
    if (selectedMatcherCard.pairId === card.pairId && selectedMatcherCard.type !== card.type) {
      // Match success!
      sound.playCorrect();
      setMatcherCombo(prev => {
        const nextCombo = prev + 1;
        if (nextCombo >= 3) sound.playCombo();
        return nextCombo;
      });

      const bonus = (matcherCombo + 1) * 20;
      setMatcherScore(prev => prev + 100 + bonus);

      setMatcherPairs(prev =>
        prev.map(c => (c.pairId === card.pairId ? { ...c, isMatched: true } : c))
      );
      setSelectedMatcherCard(null);

      triggerOutcome(
        card.pairId,
        'match',
        document.matchPairs.find(p => p.id === card.pairId)?.knowledgeItemIds || [],
        1.0,
        'completed'
      );

      // Check if all matched
      const remaining = matcherPairs.filter(c => !c.isMatched && c.pairId !== card.pairId);
      if (remaining.length === 0) {
        setIsMatcherFinished(true);
        sound.playCombo();
        confetti({ particleCount: 70, spread: 60, origin: { y: 0.6 } });
      }
    } else {
      // Match wrong
      sound.playWrong();
      setMatcherCombo(0);
      setSelectedMatcherCard(null);
    }
  };

  // --- SPEED RECALL LOGIC ---
  useEffect(() => {
    if (activeGame !== 'speed' || isSpeedFinished) return;

    const interval = setInterval(() => {
      setSpeedTimer(prev => {
        if (prev <= 1) {
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [activeGame, speedIndex, isSpeedFinished]);

  // Speed Timeout Handler Effect
  useEffect(() => {
    // Mientras se solicita una nueva ronda, la pantalla puede recibir por un
    // instante un documento sin preguntas. No debemos consumir el contador ni
    // cerrar el desafío antes de que lleguen las preguntas reales.
    if (
      activeGame === 'speed' &&
      speedQuestions.length > 0 &&
      speedIndex < speedQuestions.length &&
      speedTimer <= 0 &&
      !isSpeedFinished
    ) {
      const currentQ = speedQuestions[speedIndex];
      if (currentQ) {
        triggerOutcome(
          currentQ.id,
          'speed',
          currentQ.knowledgeItemIds || [],
          0.0,
          'abandoned'
        );
      }

      if (speedIndex < speedQuestions.length - 1) {
        setSpeedIndex(prev => prev + 1);
        setSpeedTimer(10);
      } else {
        setIsSpeedFinished(true);
        sound.playCombo();
        confetti({ particleCount: 60, spread: 50 });
      }
    }
  }, [speedTimer, activeGame, isSpeedFinished, speedIndex, speedQuestions, speedScore]);

  // Una ronda nueva puede llegar después de una pantalla intermedia de carga.
  // Si el componente había quedado marcado como terminado sin preguntas,
  // reabrimos el primer desafío cuando el contenido ya está disponible.
  useEffect(() => {
    const receivedQuestionsAfterLoading =
      speedQuestionCountRef.current === 0 && speedQuestions.length > 0;
    speedQuestionCountRef.current = speedQuestions.length;

    if (activeGame === 'speed' && receivedQuestionsAfterLoading) {
      setSpeedIndex(0);
      setSpeedScore(0);
      setSpeedTimer(10);
      setIsSpeedFinished(false);
    }
  }, [activeGame, speedQuestions.length]);

  const handleSpeedAnswer = (userSaysTrue: boolean) => {
    const currentQ = speedQuestions[speedIndex];
    if (!currentQ) return;

    const isCorrect = userSaysTrue === currentQ.isTrue;

    if (isCorrect) {
      sound.playCorrect();
      setSpeedScore(prev => prev + 100 + speedTimer * 10);
    } else {
      sound.playWrong();
    }

    triggerOutcome(
      currentQ.id,
      'speed',
      currentQ.knowledgeItemIds || [],
      isCorrect ? 1.0 : 0.0,
      'completed'
    );

    if (speedIndex < speedQuestions.length - 1) {
      setSpeedIndex(prev => prev + 1);
      setSpeedTimer(10);
    } else {
      setIsSpeedFinished(true);
      sound.playCombo();
      confetti({ particleCount: 60, spread: 50 });
    }
  };

  // --- CLOZE CHALLENGE LOGIC ---
  const handleClozeSelect = (word: string) => {
    setSelectedClozeWord(word);
    const currentItem = clozeItems[clozeIndex];

    if (word === currentItem.targetWord) {
      sound.playCorrect();
      setClozeScore(prev => prev + 100);
    } else {
      sound.playWrong();
    }

    triggerOutcome(
      currentItem.id,
      'cloze',
      currentItem.knowledgeItemIds || [],
      word === currentItem.targetWord ? 1.0 : 0.0,
      'completed'
    );

    setTimeout(() => {
      if (clozeIndex < clozeItems.length - 1) {
        setClozeIndex(prev => prev + 1);
        setSelectedClozeWord(null);
      } else {
        setIsClozeFinished(true);
        sound.playCombo();
        confetti({ particleCount: 60 });
      }
    }, 1200);
  };

  const totalSessionArcade = document.matchPairs.length + document.speedQuestions.length + document.clozeItems.length;

  // Contextual labels
  const scopeLabels = getScopeContextLabels(document.scope);

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-12 animate-fade-in">
      {document.bankStats && (
        <div className="p-4 bg-slate-900 text-slate-200 border border-slate-800 rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-md">
          <div className="space-y-0.5 text-xs">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-400 font-bold border border-indigo-500/30">
                Sesión #{document.sessionStats?.sequence || 1}
              </span>
              <span className="font-semibold text-slate-300">
                Ronda actual: {totalSessionArcade} juegos de {document.bankStats.totalArcade} en el banco completo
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
      
      {totalSessionArcade === 0 ? (
        <div className="p-10 text-center rounded-3xl bg-slate-900 border border-slate-800 text-slate-300 space-y-4 my-4 shadow-md">
          <Sparkles className="w-10 h-10 text-indigo-400 mx-auto" />
          <h3 className="text-base font-bold text-white">
            {document.bankStats?.totalArcade && document.bankStats.totalArcade > 0
              ? 'Esta ronda no incluye minijuegos Arcade entre las actividades disponibles'
              : scopeLabels.emptyToolHeading('actividades Arcade')}
          </h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            {document.bankStats?.totalArcade && document.bankStats.totalArcade > 0
              ? scopeLabels.emptyBankDescription(document.bankStats.totalArcade, 'actividades Arcade')
              : scopeLabels.emptyPackageMissing('minijuegos')}
          </p>
          {onNewSession && document.bankStats?.totalArcade && document.bankStats.totalArcade > 0 ? (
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
          {/* Game Mode Selector Tabs - Bento Styled */}
      <div className={`grid ${[document.matchPairs.length, document.speedQuestions.length, document.clozeItems.length].filter(Boolean).length === 1 ? 'grid-cols-1' : 'grid-cols-2 sm:grid-cols-3'} gap-3 p-2 rounded-3xl bg-white border border-slate-200 shadow-sm`}>
        {document.matchPairs.length > 0 && (
        <button
          onClick={() => {
            sound.playClick();
            setActiveGame('matcher');
            initMatcherGame();
          }}
          className={`p-3.5 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all ${
            activeGame === 'matcher'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-200'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
          id="arcade-mode-matcher"
        >
          <Zap className="w-4 h-4" />
          <span>Acrobacia Conceptual</span>
        </button>
        )}

        {document.speedQuestions.length > 0 && (
        <button
          onClick={() => {
            sound.playClick();
            setActiveGame('speed');
            setSpeedIndex(0);
            setSpeedScore(0);
            setSpeedTimer(10);
            setIsSpeedFinished(false);
          }}
          className={`p-3.5 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all ${
            activeGame === 'speed'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-200'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
          id="arcade-mode-speed"
        >
          <Timer className="w-4 h-4" />
          <span>Velocidad de Evocación</span>
        </button>
        )}

        {document.clozeItems.length > 0 && (
        <button
          onClick={() => {
            sound.playClick();
            setActiveGame('cloze');
            setClozeIndex(0);
            setClozeScore(0);
            setSelectedClozeWord(null);
            setIsClozeFinished(false);
          }}
          className={`p-3.5 rounded-2xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all ${
            activeGame === 'cloze'
              ? 'bg-indigo-600 text-white shadow-md shadow-indigo-200'
              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
          }`}
          id="arcade-mode-cloze"
        >
          <Brain className="w-4 h-4" />
          <span>Matriz de Memoria</span>
        </button>
        )}
      </div>

      {/* GAME 1: CONCEPT MATCHER */}
      {activeGame === 'matcher' && (
        <div className="space-y-6">
          {/* Top Arcade Hud */}
          <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-sm flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-1.5 text-amber-600 font-extrabold text-sm bg-amber-50 px-3 py-1.5 rounded-full border border-amber-200">
                <Trophy className="w-4 h-4 text-amber-500" />
                <span>{matcherScore} pts</span>
              </div>

              {matcherCombo > 1 && (
                <div className="flex items-center gap-1 text-xs font-black text-orange-700 bg-orange-100 px-3 py-1 rounded-full border border-orange-200 animate-bounce">
                  <Flame className="w-3.5 h-3.5 fill-orange-500 text-orange-600" />
                  <span>COMBO x{matcherCombo}</span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs font-bold text-slate-600 bg-slate-50 px-3 py-1.5 rounded-full border border-slate-200">
              <Timer className="w-4 h-4 text-indigo-600" />
              <span>Tiempo: {matcherTime}s</span>
            </div>
          </div>

          {!isMatcherFinished ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {matcherPairs.map((card) => {
                const isSelected = selectedMatcherCard?.id === card.id;

                return (
                  <button
                    key={card.id}
                    onClick={() => handleMatcherCardClick(card)}
                    disabled={card.isMatched}
                    className={`p-4 rounded-2xl border text-left text-xs font-semibold transition-all min-h-[100px] flex flex-col justify-between shadow-xs ${
                      card.isMatched
                        ? 'opacity-20 bg-emerald-50 border-emerald-300 text-emerald-800 pointer-events-none'
                        : isSelected
                        ? 'bg-amber-100 border-amber-400 text-amber-900 ring-2 ring-amber-300 scale-105'
                        : card.type === 'term'
                        ? 'bg-white hover:bg-slate-50 border-slate-200 text-slate-900'
                        : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                    }`}
                  >
                    <span className="text-[10px] uppercase font-bold text-slate-400">
                      {card.type === 'term' ? '🏷️ Término' : '📄 Definición'}
                    </span>
                    <span className="line-clamp-3 font-medium">{card.text}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="p-8 text-center rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
              <Trophy className="w-12 h-12 text-amber-500 mx-auto" />
              <h3 className="text-xl font-bold text-slate-900">¡Juego Completado!</h3>
              <p className="text-sm text-slate-500 font-medium">Puntuación Final: {matcherScore} puntos</p>
              <button
                onClick={initMatcherGame}
                className="px-6 py-3 rounded-xl bg-indigo-600 text-white font-bold text-xs sm:text-sm shadow-md shadow-indigo-200 hover:bg-indigo-700 transition-all"
              >
                Jugar de Nuevo
              </button>
            </div>
          )}
        </div>
      )}

      {/* GAME 2: SPEED RECALL */}
      {activeGame === 'speed' && (
        <div className="space-y-6">
          <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-sm flex items-center justify-between">
            <div className="text-xs font-bold text-amber-600 bg-amber-50 px-3 py-1.5 rounded-full border border-amber-200">
              Puntuación: {speedScore} pts
            </div>

            <div className="text-xs font-bold text-slate-600 bg-slate-50 px-3 py-1.5 rounded-full border border-slate-200 flex items-center gap-1">
              <Timer className="w-4 h-4 text-indigo-600" />
              <span>{speedTimer}s</span>
            </div>
          </div>

          {!isSpeedFinished && speedQuestions[speedIndex] ? (
            <div className="p-8 rounded-3xl bg-white border border-slate-200 text-center space-y-6 shadow-sm">
              <p className="text-xs font-bold text-indigo-600 uppercase tracking-wider">
                Pregunta {speedIndex + 1} de {speedQuestions.length}
              </p>

              <h3 className="text-xl font-bold text-slate-900 max-w-xl mx-auto leading-relaxed">
                "{speedQuestions[speedIndex].statement}"
              </h3>

              <div className="grid grid-cols-2 gap-4 max-w-md mx-auto pt-4">
                <button
                  onClick={() => handleSpeedAnswer(true)}
                  className="py-4 px-6 rounded-2xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-900 font-bold text-base transition-all hover:scale-105 active:scale-95 shadow-xs"
                >
                  🟢 VERDADERO
                </button>

                <button
                  onClick={() => handleSpeedAnswer(false)}
                  className="py-4 px-6 rounded-2xl bg-red-50 hover:bg-red-100 border border-red-300 text-red-900 font-bold text-base transition-all hover:scale-105 active:scale-95 shadow-xs"
                >
                  🔴 FALSO
                </button>
              </div>
            </div>
          ) : (
            <div className="p-8 text-center rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
              <Trophy className="w-12 h-12 text-amber-500 mx-auto" />
              <h3 className="text-xl font-bold text-slate-900">¡Desafío de Velocidad Finalizado!</h3>
              <p className="text-sm text-slate-500 font-medium">Puntuación total: {speedScore} pts</p>
              <button
                onClick={() => {
                  setSpeedIndex(0);
                  setSpeedScore(0);
                  setSpeedTimer(10);
                  setIsSpeedFinished(false);
                }}
                className="px-6 py-3 rounded-xl bg-indigo-600 text-white font-bold text-xs sm:text-sm shadow-md shadow-indigo-200"
              >
                Reiniciar Velocidad
              </button>
            </div>
          )}
        </div>
      )}

      {/* GAME 3: CLOZE CHALLENGE */}
      {activeGame === 'cloze' && (
        <div className="space-y-6">
          <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-sm flex items-center justify-between">
            <div className="text-xs font-bold text-amber-600 bg-amber-50 px-3 py-1.5 rounded-full border border-amber-200">
              Puntuación: {clozeScore} pts
            </div>
            <div className="text-xs text-slate-500 font-semibold">
              Completado: {clozeIndex} / {clozeItems.length}
            </div>
          </div>

          {!isClozeFinished && clozeItems[clozeIndex] ? (
            <div className="p-8 rounded-3xl bg-white border border-slate-200 space-y-6 shadow-sm">
              <h3 className="text-lg font-bold text-slate-900 leading-relaxed text-center">
                Completa la palabra clave que falta:
              </h3>

              <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 text-center text-base sm:text-lg text-slate-800 leading-relaxed font-mono">
                {clozeItems[clozeIndex].sentenceWithBlank}
              </div>

              {/* Options */}
              <div className="grid grid-cols-2 gap-3 max-w-lg mx-auto">
                {[clozeItems[clozeIndex].targetWord, ...clozeItems[clozeIndex].distractors]
                  .sort(() => Math.random() - 0.5)
                  .map((word, idx) => {
                    const isSelected = selectedClozeWord === word;
                    const isCorrectWord = word === clozeItems[clozeIndex].targetWord;

                    let btnStyle = 'bg-white border-slate-200 hover:border-indigo-300 text-slate-800';
                    if (selectedClozeWord) {
                      if (isCorrectWord) {
                        btnStyle = 'bg-emerald-50 border-emerald-300 text-emerald-900 font-bold';
                      } else if (isSelected && !isCorrectWord) {
                        btnStyle = 'bg-red-50 border-red-300 text-red-900 font-bold';
                      }
                    }

                    return (
                      <button
                        key={idx}
                        onClick={() => handleClozeSelect(word)}
                        disabled={selectedClozeWord !== null}
                        className={`p-4 rounded-2xl border text-xs sm:text-sm font-semibold transition-all shadow-xs ${btnStyle}`}
                      >
                        {word}
                      </button>
                    );
                  })}
              </div>
            </div>
          ) : (
            <div className="p-8 text-center rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
              <Trophy className="w-12 h-12 text-amber-500 mx-auto" />
              <h3 className="text-xl font-bold text-slate-900">¡Matriz de Memoria Completada!</h3>
              <p className="text-sm text-slate-500 font-medium">Puntuación: {clozeScore} pts</p>
              <button
                onClick={() => {
                  setClozeIndex(0);
                  setClozeScore(0);
                  setSelectedClozeWord(null);
                  setIsClozeFinished(false);
                }}
                className="px-6 py-3 rounded-xl bg-indigo-600 text-white font-bold text-xs sm:text-sm shadow-md shadow-indigo-200"
              >
                Jugar de Nuevo
              </button>
            </div>
          )}
        </div>
      )}
        </>
      )}

    </div>
  );
};
