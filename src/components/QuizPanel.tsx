import { useState, useCallback } from "react";
import { Trophy, ArrowRight, X, Loader2, Star, Award, Crown, Gem, Sparkles, CheckCircle2, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import wizardEagle from "@/assets/wizard-eagle.png";

type QuizQuestion = {
  question: string;
  options: string[];
  correctAnswer: string;
  topic: string;
};

type QuizResult = {
  correct: boolean;
  explanation: string;
};

const LEVELS = [
  { name: "Wizard Júnior", threshold: 5, icon: Star, color: "text-amber-400" },
  { name: "Wizard Sênior", threshold: 10, icon: Award, color: "text-blue-400" },
  { name: "Wizard Advanced", threshold: 15, icon: Crown, color: "text-purple-400" },
  { name: "Wizard Master", threshold: 20, icon: Gem, color: "text-emerald-400" },
  { name: "Wizard Master Blaster Pearson", threshold: 30, icon: Sparkles, color: "text-rose-400" },
];

function getCurrentLevel(correct: number) {
  let level = null;
  for (const l of LEVELS) {
    if (correct >= l.threshold) level = l;
  }
  return level;
}

function getNextLevel(correct: number) {
  for (const l of LEVELS) {
    if (correct < l.threshold) return l;
  }
  return null;
}

const QuizPanel = () => {
  const [started, setStarted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [question, setQuestion] = useState<QuizQuestion | null>(null);
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [result, setResult] = useState<QuizResult | null>(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [justLeveledUp, setJustLeveledUp] = useState<string | null>(null);
  const [askedQuestions, setAskedQuestions] = useState<string[]>([]);

  const fetchQuestion = useCallback(async () => {
    setLoading(true);
    setQuestion(null);
    setSelectedAnswer(null);
    setResult(null);
    setJustLeveledUp(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { toast.error("Faça login primeiro"); setLoading(false); return; }

      const resp = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/oracle-quiz`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ action: "generate", previousQuestions: askedQuestions }),
      });

      if (resp.status === 429) { toast.error("Limite de requisições. Tente novamente em breve."); setLoading(false); return; }
      if (resp.status === 402) { toast.error("Créditos AI esgotados."); setLoading(false); return; }

      const data = await resp.json();
      if (data.error === "no_documents") {
        toast.error("Envie documentos primeiro para gerar o quiz!");
        setStarted(false);
        setLoading(false);
        return;
      }
      if (data.error) throw new Error(data.error);

      setQuestion(data);
      setAskedQuestions((prev) => [...prev, data.question]);
    } catch (e) {
      console.error(e);
      toast.error("Erro ao gerar pergunta");
    } finally {
      setLoading(false);
    }
  }, [askedQuestions]);

  const handleSelectAnswer = (answer: string) => {
    if (result || loading) return;
    setSelectedAnswer(answer);
  };

  const handleConfirmAnswer = async () => {
    if (!question || !selectedAnswer || result) return;
    setLoading(true);
    const answer = selectedAnswer;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;

      const resp = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/oracle-quiz`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: "check",
          answer,
          questionData: question,
        }),
      });

      const data = await resp.json();
      setResult(data);
      setTotalCount((p) => p + 1);

      if (data.correct) {
        const newCorrect = correctCount + 1;
        setCorrectCount(newCorrect);

        // Check if just leveled up
        const prevLevel = getCurrentLevel(correctCount);
        const newLevel = getCurrentLevel(newCorrect);
        if (newLevel && newLevel !== prevLevel) {
          setJustLeveledUp(newLevel.name);
        }
      }
    } catch (e) {
      console.error(e);
      toast.error("Erro ao verificar resposta");
    } finally {
      setLoading(false);
    }
  };

  const handleContinue = () => {
    fetchQuestion();
  };

  const handleEnd = () => {
    setStarted(false);
    setQuestion(null);
    setSelectedAnswer(null);
    setResult(null);
  };

  const handleStart = () => {
    setStarted(true);
    setCorrectCount(0);
    setTotalCount(0);
    setAskedQuestions([]);
    fetchQuestion();
  };

  const currentLevel = getCurrentLevel(correctCount);
  const nextLevel = getNextLevel(correctCount);

  // Idle screen
  if (!started) {
    return (
      <div className="flex flex-col h-full">
        <header className="p-6 border-b border-border">
          <h1 className="text-2xl font-display text-primary oracle-glow-text">Wizard Quiz</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Teste seus conhecimentos sobre os documentos da Wizard!
          </p>
        </header>

        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center animate-fade-in">
          <img src={wizardEagle} alt="Wizard" className="w-20 h-20 mb-6 object-contain" />
          <h2 className="text-xl font-display text-foreground mb-3">Desafie-se!</h2>
          <p className="text-muted-foreground max-w-md text-sm mb-2">
            O Oracle vai fazer perguntas baseadas nos documentos enviados. Responda corretamente para subir de nível!
          </p>

          {/* Levels preview */}
          <div className="mt-4 mb-8 space-y-2 w-full max-w-sm">
            {LEVELS.map((l) => {
              const Icon = l.icon;
              return (
                <div key={l.name} className="flex items-center gap-3 px-4 py-2 rounded-lg bg-card border border-border text-sm">
                  <Icon size={18} className={l.color} />
                  <span className="text-foreground font-medium">{l.name}</span>
                  <span className="ml-auto text-muted-foreground">{l.threshold} acertos</span>
                </div>
              );
            })}
          </div>

          <button
            onClick={handleStart}
            className="px-8 py-3 rounded-xl bg-primary text-primary-foreground font-semibold hover:bg-primary/90 transition-all oracle-glow"
          >
            Começar Quiz
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {/* Header with score */}
      <header className="p-6 border-b border-border">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-display text-primary oracle-glow-text">Wizard Quiz</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Pergunta {totalCount + (result ? 0 : 1)} • {correctCount} acerto{correctCount !== 1 ? "s" : ""}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {currentLevel && (
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-card border border-border">
                {(() => { const Icon = currentLevel.icon; return <Icon size={16} className={currentLevel.color} />; })()}
                <span className="text-xs font-semibold text-foreground">{currentLevel.name}</span>
              </div>
            )}
          </div>
        </div>

        {/* Progress to next level */}
        {nextLevel && (
          <div className="mt-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
              <span>Próximo: {nextLevel.name}</span>
              <span>{correctCount}/{nextLevel.threshold}</span>
            </div>
            <div className="h-2 w-full rounded-full bg-secondary overflow-hidden">
              <div
                className="h-full rounded-full bg-primary transition-all duration-500"
                style={{ width: `${(correctCount / nextLevel.threshold) * 100}%` }}
              />
            </div>
          </div>
        )}
      </header>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-6 flex flex-col items-center justify-center">
        {loading && !question && (
          <div className="flex flex-col items-center gap-3 animate-fade-in">
            <Loader2 className="w-8 h-8 text-primary animate-spin" />
            <p className="text-sm text-muted-foreground">Gerando pergunta…</p>
          </div>
        )}

        {/* Level up celebration */}
        {justLeveledUp && (
          <div className="mb-6 p-4 rounded-xl bg-primary/10 border border-primary/30 text-center animate-fade-in oracle-glow">
            <Trophy className="w-10 h-10 text-primary mx-auto mb-2" />
            <p className="text-lg font-display text-primary">Parabéns!</p>
            <p className="text-sm text-foreground">Você alcançou o nível <strong>{justLeveledUp}</strong>! 🎉</p>
          </div>
        )}

        {question && (
          <div className="w-full max-w-lg animate-fade-in">
            {/* Topic badge */}
            {question.topic && (
              <div className="mb-3">
                <span className="text-xs px-2.5 py-1 rounded-full bg-secondary text-secondary-foreground">
                  {question.topic}
                </span>
              </div>
            )}

            {/* Question */}
            <h2 className="text-lg font-display text-foreground mb-6 leading-relaxed">
              {question.question}
            </h2>

            {/* Options */}
            <div className="space-y-3">
              {question.options.map((opt, i) => {
                const letter = String.fromCharCode(65 + i);
                const isSelected = selectedAnswer === opt;
                const isCorrectAnswer = result && opt === question.correctAnswer;
                const isWrongSelected = result && isSelected && !result.correct;

                let borderClass = "border-border hover:border-primary/50 hover:bg-primary/5";
                if (isCorrectAnswer) borderClass = "border-green-500/50 bg-green-500/10";
                else if (isWrongSelected) borderClass = "border-red-500/50 bg-red-500/10";
                else if (isSelected) borderClass = "border-primary/50 bg-primary/10";

                return (
                  <button
                    key={i}
                    onClick={() => handleSelectAnswer(opt)}
                    disabled={!!result || loading}
                    className={`w-full text-left px-4 py-3 rounded-xl border ${borderClass} transition-all disabled:cursor-default flex items-start gap-3`}
                  >
                    <span className="w-7 h-7 rounded-lg bg-secondary text-secondary-foreground flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">
                      {letter}
                    </span>
                    <span className="text-sm text-foreground flex-1">{opt}</span>
                    {isCorrectAnswer && <CheckCircle2 size={18} className="text-green-400 shrink-0 mt-0.5" />}
                    {isWrongSelected && <XCircle size={18} className="text-red-400 shrink-0 mt-0.5" />}
                  </button>
                );
              })}
            </div>

            {/* Confirm button */}
            {selectedAnswer && !result && (
              <div className="mt-5 flex justify-center animate-fade-in">
                <button
                  onClick={handleConfirmAnswer}
                  disabled={loading}
                  className="flex items-center gap-2 px-8 py-2.5 rounded-xl bg-primary text-primary-foreground font-semibold hover:bg-primary/90 transition-all disabled:opacity-50"
                >
                  {loading ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                  Confirmar Resposta
                </button>
              </div>
            )}

            {/* Result explanation */}
            {result && (
              <div className={`mt-5 p-4 rounded-xl border ${result.correct ? "bg-green-500/5 border-green-500/20" : "bg-red-500/5 border-red-500/20"} animate-fade-in`}>
                <div className="flex items-center gap-2 mb-1">
                  {result.correct ? (
                    <CheckCircle2 size={16} className="text-green-400" />
                  ) : (
                    <XCircle size={16} className="text-red-400" />
                  )}
                  <span className={`text-sm font-semibold ${result.correct ? "text-green-400" : "text-red-400"}`}>
                    {result.correct ? "Correto!" : "Incorreto"}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">{result.explanation}</p>
              </div>
            )}

            {/* Action buttons */}
            {result && (
              <div className="mt-6 flex items-center gap-3 justify-center animate-fade-in">
                <button
                  onClick={handleContinue}
                  className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-primary text-primary-foreground font-semibold hover:bg-primary/90 transition-all"
                >
                  <ArrowRight size={16} />
                  Continuar
                </button>
                <button
                  onClick={handleEnd}
                  className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-secondary text-secondary-foreground font-medium hover:bg-secondary/80 transition-all"
                >
                  <X size={16} />
                  Encerrar
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom level trophies */}
      <div className="p-4 border-t border-border">
        <div className="flex items-center justify-center gap-4">
          {LEVELS.map((l) => {
            const Icon = l.icon;
            const unlocked = correctCount >= l.threshold;
            return (
              <div key={l.name} className="flex flex-col items-center gap-1" title={`${l.name} — ${l.threshold} acertos`}>
                <Icon size={20} className={unlocked ? l.color : "text-muted-foreground/30"} />
                <span className={`text-[10px] ${unlocked ? "text-foreground" : "text-muted-foreground/40"}`}>
                  {l.threshold}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default QuizPanel;
