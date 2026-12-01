import React, { useState } from 'react';
import confetti from 'canvas-confetti';
import { HelpCircle, CheckCircle2, XCircle, Award, RotateCcw, Quote, ArrowRight, Sparkles } from 'lucide-react';
import { QuizQuestion, ProcessedDocument, StudyActivityResult } from '../types';
import { sound } from '../utils/audio';
import { getScopeContextLabels } from '../utils/contextLabels';

import { RotateCw } from 'lucide-react';

interface QuizViewProps {
  document: ProcessedDocument;
  onStudyActivityResult?: (result: StudyActivityResult) => void;
  onNewSession?: () => void;
}

export const QuizView: React.FC<QuizViewProps> = ({ document, onStudyActivityResult, onNewSession }) => {
  const [questions] = useState<QuizQuestion[]>(document.quizQuestions || []);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [isAnswered, setIsAnswered] = useState(false);
  const [score, setScore] = useState(0);
  const [userAnswers, setUserAnswers] = useState<{ questionId: string; isCorrect: boolean }[]>([]);
  const [isCompleted, setIsCompleted] = useState(false);

  const currentQuestion = questions[currentIndex] || null;

  const handleSelectOption = (optionIdx: number) => {
    if (isAnswered) return;
    setSelectedIndex(optionIdx);
  };

  const handleSubmitAnswer = () => {
    if (selectedIndex === null || isAnswered) return;

    const isCorrect = selectedIndex === currentQuestion.correctIndex;
    setIsAnswered(true);

    if (isCorrect) {
      sound.playCorrect();
      setScore(prev => prev + 1);
    } else {
      sound.playWrong();
    }

    setUserAnswers(prev => [...prev, { questionId: currentQuestion.id, isCorrect }]);

    if (onStudyActivityResult) {
      onStudyActivityResult({
        activityId: currentQuestion.id,
        kind: 'quiz',
        lessonKnowledgeItemIds: currentQuestion.knowledgeItemIds || [],
        score: isCorrect ? 1.0 : 0.0,
        status: 'completed'
      });
    }
  };

  const handleNextQuestion = () => {
    if (currentIndex < questions.length - 1) {
      setCurrentIndex(prev => prev + 1);
      setSelectedIndex(null);
      setIsAnswered(false);
    } else {
      // Quiz completed
      setIsCompleted(true);
      if (score / questions.length >= 0.7) {
        sound.playCombo();
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 }
        });
      }
    }
  };

  const handleRestartQuiz = () => {
    setCurrentIndex(0);
    setSelectedIndex(null);
    setIsAnswered(false);
    setScore(0);
    setUserAnswers([]);
    setIsCompleted(false);
  };

  // Completion Screen
  if (isCompleted) {
    const percentage = Math.round((score / questions.length) * 100);

    return (
      <div className="max-w-2xl mx-auto p-8 rounded-3xl bg-white border border-slate-200 shadow-sm text-center space-y-6 animate-fade-in">
        <div className="w-16 h-16 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center mx-auto shadow-xs">
          <Award className="w-8 h-8 text-amber-500" />
        </div>

        <div className="space-y-2">
          <h2 className="text-2xl font-extrabold text-slate-900">
            ¡Quiz Completado!
          </h2>
          <p className="text-sm text-slate-500 font-medium">
            Puntuación obtenida en "{document.title}"
          </p>
        </div>

        {/* Score Ring */}
        <div className="p-6 rounded-2xl bg-slate-50 border border-slate-200 max-w-sm mx-auto space-y-2">
          <span className="text-4xl font-extrabold text-slate-900">{percentage}%</span>
          <p className="text-xs text-slate-500 font-semibold">
            {score} de {questions.length} respuestas correctas
          </p>
          <div className="w-full bg-slate-200 rounded-full h-2.5 overflow-hidden mt-3">
            <div
              className={`h-full transition-all duration-1000 ${
                percentage >= 70 ? 'bg-emerald-500' : percentage >= 50 ? 'bg-amber-500' : 'bg-red-500'
              }`}
              style={{ width: `${percentage}%` }}
            />
          </div>
        </div>

        <div className="flex items-center justify-center gap-4 pt-4">
          <button
            onClick={handleRestartQuiz}
            className="flex items-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-bold shadow-md shadow-indigo-200 transition-all"
            id="restart-quiz-button"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Intentar de Nuevo</span>
          </button>
        </div>
      </div>
    );
  }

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
                Ronda actual: {questions.length} preguntas de {document.bankStats.totalQuizzes} en el banco completo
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
      
      {questions.length === 0 ? (
        <div className="p-10 text-center rounded-3xl bg-slate-900 border border-slate-800 text-slate-300 space-y-4 my-4 shadow-md">
          <Sparkles className="w-10 h-10 text-indigo-400 mx-auto" />
          <h3 className="text-base font-bold text-white">
            {document.bankStats?.totalQuizzes && document.bankStats.totalQuizzes > 0
              ? 'Esta ronda no incluye preguntas de Quiz entre las actividades disponibles'
              : scopeLabels.emptyToolHeading('preguntas de Quiz')}
          </h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            {document.bankStats?.totalQuizzes && document.bankStats.totalQuizzes > 0
              ? scopeLabels.emptyBankDescription(document.bankStats.totalQuizzes, 'preguntas de Quiz')
              : scopeLabels.emptyPackageMissing('cuestionarios autogenerados')}
          </p>
          {onNewSession && document.bankStats?.totalQuizzes && document.bankStats.totalQuizzes > 0 ? (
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
          {/* Quiz Progress Top Bar */}
          <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-sm flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-indigo-600 uppercase tracking-wider">
                {currentQuestion?.topic || 'Evaluación'}
              </span>
              <span className="text-xs text-slate-300">•</span>
              <span className="text-xs text-slate-500 font-semibold">
                Pregunta {currentIndex + 1} de {questions.length}
              </span>
            </div>

        <div className="flex items-center gap-1.5">
          {questions.map((_, idx) => (
            <div
              key={idx}
              className={`w-6 h-2 rounded-full transition-all ${
                idx < currentIndex
                  ? userAnswers[idx]?.isCorrect
                    ? 'bg-emerald-500'
                    : 'bg-red-500'
                  : idx === currentIndex
                  ? 'bg-indigo-600'
                  : 'bg-slate-200'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Main Question Card */}
      <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 space-y-6 shadow-sm">
        <h2 className="text-lg sm:text-xl font-bold text-slate-900 leading-relaxed">
          {currentQuestion.question}
        </h2>

        {/* Options Grid */}
        <div className="space-y-3">
          {currentQuestion.options.map((option, optionIdx) => {
            const isSelected = selectedIndex === optionIdx;
            const isCorrectOption = optionIdx === currentQuestion.correctIndex;

            let cardStyle = 'bg-slate-50 hover:bg-slate-100/80 border-slate-200 text-slate-800';

            if (isAnswered) {
              if (isCorrectOption) {
                cardStyle = 'bg-emerald-50 border-emerald-300 text-emerald-900 font-bold';
              } else if (isSelected && !isCorrectOption) {
                cardStyle = 'bg-red-50 border-red-300 text-red-900 font-bold';
              } else {
                cardStyle = 'bg-slate-50/50 border-slate-100 text-slate-400 opacity-60';
              }
            } else if (isSelected) {
              cardStyle = 'bg-indigo-50 border-indigo-400 text-indigo-950 font-bold ring-2 ring-indigo-200';
            }

            return (
              <button
                key={optionIdx}
                onClick={() => handleSelectOption(optionIdx)}
                disabled={isAnswered}
                className={`w-full p-4 sm:p-4.5 rounded-2xl border text-left text-xs sm:text-sm transition-all flex items-center justify-between gap-3 ${cardStyle}`}
                id={`quiz-option-${optionIdx}`}
              >
                <div className="flex items-center gap-3">
                  <span className={`w-7 h-7 rounded-xl font-mono text-xs font-bold flex items-center justify-center shrink-0 border ${
                    isSelected ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200'
                  }`}>
                    {String.fromCharCode(65 + optionIdx)}
                  </span>
                  <span>{option}</span>
                </div>

                {isAnswered && (
                  <div>
                    {isCorrectOption && <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />}
                    {isSelected && !isCorrectOption && <XCircle className="w-5 h-5 text-red-600 shrink-0" />}
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* Socratic Explanation Box (Appears after answering) */}
        {isAnswered && (
          <div className="p-5 rounded-2xl bg-indigo-50/60 border border-indigo-100 space-y-3 animate-fade-in">
            <div className="flex items-center gap-2 text-xs font-bold text-indigo-700">
              <Sparkles className="w-4 h-4 text-amber-500" />
              <span>Explicación del Tutor:</span>
            </div>
            <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
              {currentQuestion.explanation}
            </p>

            {currentQuestion.sourceQuote && (
              <div className="p-3 rounded-xl bg-white/80 border border-indigo-100 text-xs text-slate-600 italic flex items-start gap-2">
                <Quote className="w-3.5 h-3.5 text-indigo-500 shrink-0 mt-0.5" />
                <span>Cita directa: "{currentQuestion.sourceQuote}"</span>
              </div>
            )}
          </div>
        )}

        {/* Action Button */}
        <div className="flex justify-end pt-2">
          {!isAnswered ? (
            <button
              onClick={handleSubmitAnswer}
              disabled={selectedIndex === null}
              className="px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs sm:text-sm shadow-md shadow-indigo-200 transition-all"
              id="submit-quiz-answer-button"
            >
              Comprobar Respuesta
            </button>
          ) : (
            <button
              onClick={handleNextQuestion}
              className="flex items-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs sm:text-sm shadow-md shadow-indigo-200 transition-all hover:scale-105"
              id="next-quiz-question-button"
            >
              <span>{currentIndex < questions.length - 1 ? 'Siguiente Pregunta' : 'Ver Resultados'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          )}
          </div>

        </div>
        </>
      )}

    </div>
  );
};
