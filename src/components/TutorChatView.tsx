import React, { useState } from 'react';
import { 
  MessageSquareCode, 
  Send, 
  Sparkles, 
  Quote, 
  Volume2, 
  Loader2, 
  Lightbulb, 
  Bot, 
  User, 
  HelpCircle,
  BookOpen
} from 'lucide-react';
import { ProcessedDocument, TutorMessage } from '../types';
import { sendTutorChatMessage } from '../services/api';
import { sound } from '../utils/audio';

interface TutorChatViewProps {
  document: ProcessedDocument;
}

export const TutorChatView: React.FC<TutorChatViewProps> = ({ document }) => {
  const [messages, setMessages] = useState<TutorMessage[]>([
    {
      id: 'msg-welcome',
      sender: 'tutor',
      text: `¡Hola! Soy tu tutor Spark.E para el documento "${document.title}". ¿En qué concepto quieres profundizar hoy? Puedo explicarte teorías, hacerte preguntas de reflexión o ponerte ejemplos prácticos.`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      suggestedFollowups: [
        '¿Puedes resumir los puntos más importantes de este documento?',
        '¿Qué pregunta de examen me harías sobre este tema?',
        '¿Puedes explicarme el concepto clave principal con un ejemplo simple?'
      ]
    }
  ]);

  const [inputMessage, setInputMessage] = useState('');
  const [explanationMode, setExplanationMode] = useState<'socratic' | 'simplified' | 'academic'>('socratic');
  const [isLoading, setIsLoading] = useState(false);

  const handleSendMessage = async (textToSend?: string) => {
    const query = (textToSend || inputMessage).trim();
    if (!query || isLoading) return;

    sound.playClick();

    const userMsg: TutorMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: query,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    setMessages(prev => [...prev, userMsg]);
    setInputMessage('');
    setIsLoading(true);

    try {
      const documentContext = document.chunks.map(c => `${c.section}: ${c.text}`).join('\n\n');

      let studyContextRequest = undefined;
      if (document.courseId && document.lessonId && document.packageId && document.studySession) {
        studyContextRequest = {
          courseId: document.courseId,
          lessonId: document.lessonId,
          packageId: document.packageId,
          session: document.studySession
        };
      }

      const response = await sendTutorChatMessage(
        document.title,
        documentContext,
        query,
        explanationMode,
        messages,
        studyContextRequest
      );

      sound.playCorrect();

      const tutorMsg: TutorMessage = {
        id: `tutor-${Date.now()}`,
        sender: 'tutor',
        text: response.reply,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        citations: response.citations,
        suggestedFollowups: response.suggestedFollowups,
        explanationMode
      };

      setMessages(prev => [...prev, tutorMsg]);
    } catch (err) {
      console.error(err);
      sound.playWrong();
      const errorMessage = err instanceof Error
        ? err.message
        : 'No se pudo obtener una respuesta del Tutor.';
      setMessages(prev => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          sender: 'tutor',
          text: `Error del Tutor Spark.E: ${errorMessage} No se generó una respuesta inventada.`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          explanationMode
        }
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSpeak = (text: string) => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'es-ES';
      utterance.rate = 0.95;
      window.speechSynthesis.speak(utterance);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-4 pb-12 animate-fade-in flex flex-col h-[80vh]">
      
      {/* Header & Explanation Mode Switcher - Bento Styled */}
      <div className="p-5 rounded-3xl bg-white border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100 shadow-xs">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <span>Tutor Socrático Spark.E</span>
              <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 font-bold">
                {document.courseId && document.lessonId && document.packageId && document.studySession ? "IA Grounded + Contexto del Curso" : "IA Grounded"}
              </span>
            </h2>
            <p className="text-xs text-slate-500 font-medium">
              Basado en "{document.title}" con citas directas
            </p>
          </div>
        </div>

        {/* Mode Selector */}
        <div className="flex items-center gap-1 bg-slate-50 p-1.5 rounded-2xl border border-slate-200">
          <button
            onClick={() => setExplanationMode('socratic')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              explanationMode === 'socratic'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            🤔 Socrático
          </button>
          <button
            onClick={() => setExplanationMode('simplified')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              explanationMode === 'simplified'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            💡 Simplificado
          </button>
          <button
            onClick={() => setExplanationMode('academic')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              explanationMode === 'academic'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            🎓 Académico
          </button>
        </div>
      </div>

      {/* Messages Stream Container */}
      <div className="flex-1 overflow-y-auto p-5 rounded-3xl bg-white border border-slate-200 shadow-sm space-y-4">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex items-start gap-3 ${
              msg.sender === 'user' ? 'justify-end' : 'justify-start'
            }`}
          >
            {msg.sender === 'tutor' && (
              <div className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center justify-center shrink-0 shadow-xs text-white">
                <Bot className="w-4 h-4" />
              </div>
            )}

            <div
              className={`max-w-2xl p-4 sm:p-5 rounded-2xl space-y-2 text-xs sm:text-sm leading-relaxed ${
                msg.sender === 'user'
                  ? 'bg-indigo-600 text-white rounded-tr-none shadow-sm shadow-indigo-100 font-medium'
                  : 'bg-slate-50 border border-slate-200 text-slate-800 rounded-tl-none shadow-xs'
              }`}
            >
              <div className={`flex items-center justify-between gap-2 border-b pb-1.5 text-[10px] ${
                msg.sender === 'user' ? 'border-indigo-500 text-indigo-100' : 'border-slate-200 text-slate-400 font-semibold'
              }`}>
                <span className="font-bold">
                  {msg.sender === 'user' ? 'Tú (Estudiante)' : 'Spark.E (Tutor)'}
                </span>
                <span className="font-mono">{msg.timestamp}</span>
              </div>

              <p className="whitespace-pre-wrap">{msg.text}</p>

              {/* Citations Box */}
              {msg.citations && msg.citations.length > 0 && (
                <div className="pt-2 border-t border-slate-200 space-y-1.5">
                  <span className="text-[10px] font-bold text-indigo-600 flex items-center gap-1">
                    <Quote className="w-3 h-3" /> Citas de referencia en el documento:
                  </span>
                  {msg.citations.map((c, i) => (
                    <div key={i} className="p-2.5 rounded-xl bg-white border border-slate-200 text-[11px] text-slate-600 italic">
                      "{c.quote}"
                    </div>
                  ))}
                </div>
              )}

              {/* Speak Audio Button for Tutor */}
              {msg.sender === 'tutor' && (
                <div className="flex items-center justify-end pt-1">
                  <button
                    onClick={() => handleSpeak(msg.text)}
                    className="p-1 rounded text-slate-400 hover:text-indigo-600 transition-colors"
                    title="Escuchar respuesta por voz"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Followup Question Chips */}
              {msg.suggestedFollowups && msg.suggestedFollowups.length > 0 && (
                <div className="pt-2 space-y-1.5">
                  <span className="text-[10px] font-bold text-slate-400">Sugerencias para continuar:</span>
                  <div className="flex flex-wrap gap-1.5">
                    {msg.suggestedFollowups.map((chip, idx) => (
                      <button
                        key={idx}
                        onClick={() => handleSendMessage(chip)}
                        className="text-[11px] px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-100 text-indigo-700 transition-colors text-left font-medium shadow-xs"
                      >
                        💡 {chip}
                      </button>
                    ))}
                  </div>
                </div>
              )}

            </div>

            {msg.sender === 'user' && (
              <div className="w-8 h-8 rounded-xl bg-slate-100 flex items-center justify-center shrink-0 border border-slate-200 text-slate-600">
                <User className="w-4 h-4" />
              </div>
            )}
          </div>
        ))}

        {isLoading && (
          <div className="flex items-center gap-2 p-3.5 rounded-2xl bg-indigo-50 border border-indigo-100 text-xs text-indigo-700 font-semibold w-fit">
            <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
            <span>Spark.E está consultando el texto del documento...</span>
          </div>
        )}
      </div>

      {/* Input Form Box */}
      <div className="p-2 rounded-2xl bg-white border border-slate-200 shadow-sm flex items-center gap-2 shrink-0">
        <input
          type="text"
          placeholder="Escribe tu duda, pide un ejemplo o solicita una pregunta de examen..."
          value={inputMessage}
          onChange={(e) => setInputMessage(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
          className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-all"
          id="tutor-chat-input"
        />

        <button
          onClick={() => handleSendMessage()}
          disabled={!inputMessage.trim() || isLoading}
          className="p-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold transition-all shadow-md shadow-indigo-200"
          id="tutor-chat-send-button"
        >
          <Send className="w-4 h-4" />
        </button>
      </div>

    </div>
  );
};
