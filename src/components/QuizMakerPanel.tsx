import { useState, useCallback } from "react";
import {
  Upload,
  FileText,
  Loader2,
  CheckCircle2,
  XCircle,
  ArrowRight,
  Flag,
  Shuffle,
  ListOrdered,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import wizardEagle from "@/assets/wizard-eagle.png";

type Exercise = {
  id: number;
  type: string;
  pageNumber: number;
  instruction: string;
  question: string;
  options: string[];
  correctAnswer: string;
  explanation: string;
};

type Mode = "sequential" | "random";

const QuizMakerPanel = () => {
  // Upload state
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  // Exercises state
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [orderedExercises, setOrderedExercises] = useState<Exercise[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [mode, setMode] = useState<Mode>("sequential");

  // Quiz state
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [isCorrect, setIsCorrect] = useState<boolean | null>(null);
  const [finished, setFinished] = useState(false);
  const [score, setScore] = useState({ correct: 0, total: 0 });

  const currentExercise = orderedExercises[currentIndex] || null;

  const shuffleArray = <T,>(arr: T[]): T[] => {
    const shuffled = [...arr];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.type !== "application/pdf") {
      toast.error("Apenas arquivos PDF são aceitos.");
      return;
    }
    if (f.size > 20 * 1024 * 1024) {
      toast.error("Arquivo muito grande. Máximo 20MB.");
      return;
    }
    setFile(f);
  };

  const processFile = useCallback(async () => {
    if (!file) return;
    setUploading(true);

    try {
      // Convert file to base64
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 145000);

      const resp = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/quiz-maker`,
        {
          method: "POST",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY}`,
          },
          body: JSON.stringify({ pdfBase64: base64, fileName: file.name }),
        }
      );

      clearTimeout(timeout);

      if (resp.status === 429) {
        toast.error("Limite de requisições. Tente novamente em breve.");
        return;
      }
      if (resp.status === 402) {
        toast.error("Créditos insuficientes.");
        return;
      }
      if (!resp.ok) {
        const err = await resp.json();
        throw new Error(err.error || "Erro ao processar PDF");
      }

      const data = await resp.json();
      if (data.error) throw new Error(data.error);

      setExercises(data.exercises);
      const ordered = mode === "random" ? shuffleArray(data.exercises) : [...data.exercises];
      setOrderedExercises(ordered);
      setCurrentIndex(0);
      setSelectedAnswer(null);
      setConfirmed(false);
      setIsCorrect(null);
      setFinished(false);
      setScore({ correct: 0, total: 0 });
      toast.success(`${data.exercises.length} exercícios extraídos do PDF!`);
    } catch (e: any) {
      console.error(e);
      if (e.name === "AbortError") {
        toast.error("O PDF é muito grande. Tente um arquivo menor (menos páginas).");
      } else {
        toast.error(e.message || "Erro ao processar o arquivo");
      }
    } finally {
      setUploading(false);
    }
  }, [file, mode]);

  const handleConfirm = () => {
    if (!selectedAnswer || !currentExercise) return;
    const correct = selectedAnswer === currentExercise.correctAnswer;
    setIsCorrect(correct);
    setConfirmed(true);
    setScore((prev) => ({
      correct: prev.correct + (correct ? 1 : 0),
      total: prev.total + 1,
    }));
  };

  const handleNext = () => {
    if (currentIndex + 1 >= orderedExercises.length) {
      setFinished(true);
      return;
    }
    setCurrentIndex((i) => i + 1);
    setSelectedAnswer(null);
    setConfirmed(false);
    setIsCorrect(null);
  };

  const handleFinish = () => {
    setFinished(true);
  };

  const handleRestart = () => {
    const ordered = mode === "random" ? shuffleArray(exercises) : [...exercises];
    setOrderedExercises(ordered);
    setCurrentIndex(0);
    setSelectedAnswer(null);
    setConfirmed(false);
    setIsCorrect(null);
    setFinished(false);
    setScore({ correct: 0, total: 0 });
  };

  const handleClear = () => {
    setFile(null);
    setExercises([]);
    setOrderedExercises([]);
    setCurrentIndex(0);
    setSelectedAnswer(null);
    setConfirmed(false);
    setIsCorrect(null);
    setFinished(false);
    setScore({ correct: 0, total: 0 });
  };

  const handleModeChange = (newMode: Mode) => {
    setMode(newMode);
    if (exercises.length > 0) {
      const ordered = newMode === "random" ? shuffleArray(exercises) : [...exercises];
      setOrderedExercises(ordered);
      setCurrentIndex(0);
      setSelectedAnswer(null);
      setConfirmed(false);
      setIsCorrect(null);
      setFinished(false);
      setScore({ correct: 0, total: 0 });
    }
  };

  // ---- No exercises loaded yet: upload screen ----
  if (exercises.length === 0) {
    return (
      <div className="flex flex-col h-full">
        {/* Header */}
        <div className="px-6 py-5 border-b border-border">
          <div className="flex items-center gap-3">
            <img src={wizardEagle} alt="Wizard" className="w-8 h-8" />
            <div>
              <h2 className="text-lg font-bold text-foreground font-[Montserrat]">Quiz Maker</h2>
              <p className="text-xs text-muted-foreground">
                Suba um PDF de exercícios e pratique interativamente
              </p>
            </div>
          </div>
        </div>

        {/* Upload area */}
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md space-y-6">
            {/* Mode selector */}
            <div className="flex gap-2 justify-center">
              <button
                onClick={() => handleModeChange("sequential")}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-all ${
                  mode === "sequential"
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                }`}
              >
                <ListOrdered size={16} />
                Sequencial
              </button>
              <button
                onClick={() => handleModeChange("random")}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-all ${
                  mode === "random"
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-secondary-foreground hover:bg-secondary/80"
                }`}
              >
                <Shuffle size={16} />
                Aleatório
              </button>
            </div>

            {/* File upload */}
            <label
              className={`flex flex-col items-center justify-center gap-3 p-10 rounded-2xl border-2 border-dashed cursor-pointer transition-all ${
                file
                  ? "border-primary/50 bg-primary/5"
                  : "border-border hover:border-primary/30 hover:bg-secondary/30"
              }`}
            >
              <input
                type="file"
                accept="application/pdf"
                onChange={handleFileChange}
                className="hidden"
                disabled={uploading}
              />
              {file ? (
                <>
                  <FileText size={40} className="text-primary" />
                  <span className="text-sm font-medium text-foreground">{file.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {(file.size / 1024 / 1024).toFixed(1)} MB
                  </span>
                </>
              ) : (
                <>
                  <Upload size={40} className="text-muted-foreground" />
                  <span className="text-sm text-muted-foreground">
                    Clique ou arraste um arquivo PDF
                  </span>
                  <span className="text-xs text-muted-foreground">
                    PDFs de exercícios da Wizard
                  </span>
                </>
              )}
            </label>

            {/* Process button */}
            {file && (
              <button
                onClick={processFile}
                disabled={uploading}
                className="w-full flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-primary text-primary-foreground font-semibold hover:bg-primary/90 transition-all disabled:opacity-50"
              >
                {uploading ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    Analisando exercícios...
                  </>
                ) : (
                  <>
                    <FileText size={18} />
                    Gerar Quiz do PDF
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ---- Finished screen ----
  if (finished) {
    const pct = score.total > 0 ? Math.round((score.correct / score.total) * 100) : 0;
    return (
      <div className="flex flex-col h-full">
        <div className="px-6 py-5 border-b border-border">
          <div className="flex items-center gap-3">
            <img src={wizardEagle} alt="Wizard" className="w-8 h-8" />
            <h2 className="text-lg font-bold text-foreground font-[Montserrat]">Quiz Maker</h2>
          </div>
        </div>
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="text-center space-y-6 max-w-sm">
            <div className="text-6xl">🏆</div>
            <h3 className="text-2xl font-bold text-foreground font-[Montserrat]">Quiz Finalizado!</h3>
            <div className="space-y-2">
              <p className="text-lg text-foreground">
                <span className="text-primary font-bold">{score.correct}</span> de{" "}
                <span className="font-bold">{score.total}</span> corretas
              </p>
              <div className="w-full bg-secondary rounded-full h-3 overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-500"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-sm text-muted-foreground">{pct}% de acerto</p>
            </div>
            <div className="flex gap-3 justify-center">
              <button
                onClick={handleRestart}
                className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-primary text-primary-foreground font-semibold hover:bg-primary/90 transition-all"
              >
                <RotateCcw size={16} />
                Refazer
              </button>
              <button
                onClick={handleClear}
                className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-secondary text-secondary-foreground font-semibold hover:bg-secondary/80 transition-all"
              >
                <Trash2 size={16} />
                Novo PDF
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---- Quiz in progress ----
  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-6 py-4 border-b border-border">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <img src={wizardEagle} alt="Wizard" className="w-8 h-8" />
            <div>
              <h2 className="text-lg font-bold text-foreground font-[Montserrat]">Quiz Maker</h2>
              <p className="text-xs text-muted-foreground">
                {mode === "sequential" ? "Sequencial" : "Aleatório"} • Exercício{" "}
                {currentIndex + 1} de {orderedExercises.length}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <span className="text-primary font-bold">{score.correct}</span>
            <span className="text-muted-foreground">/ {score.total}</span>
          </div>
        </div>
        {/* Progress bar */}
        <div className="mt-3 w-full bg-secondary rounded-full h-1.5 overflow-hidden">
          <div
            className="h-full bg-primary rounded-full transition-all duration-300"
            style={{ width: `${((currentIndex + 1) / orderedExercises.length) * 100}%` }}
          />
        </div>
      </div>

      {/* Exercise */}
      <div className="flex-1 overflow-y-auto p-6">
        {currentExercise && (
          <div className="max-w-xl mx-auto space-y-5">
            {/* Instruction */}
            {currentExercise.instruction && (
              <p className="text-xs uppercase tracking-wider text-muted-foreground font-medium">
                {currentExercise.instruction}
              </p>
            )}

            {/* Question */}
            <h3 className="text-lg font-semibold text-foreground leading-relaxed">
              {currentExercise.question}
            </h3>

            {/* Options */}
            <div className="space-y-3">
              {currentExercise.options.map((opt, i) => {
                const letter = String.fromCharCode(65 + i);
                const isSelected = selectedAnswer === opt;
                const isCorrectOpt = opt === currentExercise.correctAnswer;

                let borderClass = "border-border hover:border-primary/40";
                let bgClass = "";

                if (confirmed) {
                  if (isCorrectOpt) {
                    borderClass = "border-green-500";
                    bgClass = "bg-green-500/10";
                  } else if (isSelected && !isCorrectOpt) {
                    borderClass = "border-red-500";
                    bgClass = "bg-red-500/10";
                  } else {
                    borderClass = "border-border opacity-50";
                  }
                } else if (isSelected) {
                  borderClass = "border-primary";
                  bgClass = "bg-primary/10";
                }

                return (
                  <button
                    key={i}
                    onClick={() => !confirmed && setSelectedAnswer(opt)}
                    disabled={confirmed}
                    className={`w-full text-left px-4 py-3 rounded-xl border ${borderClass} ${bgClass} transition-all disabled:cursor-default flex items-start gap-3`}
                  >
                    <span className="w-7 h-7 rounded-full bg-secondary flex items-center justify-center text-xs font-bold shrink-0 mt-0.5">
                      {letter}
                    </span>
                    <span className="text-sm">{opt}</span>
                    {confirmed && isCorrectOpt && (
                      <CheckCircle2 size={18} className="text-green-400 ml-auto shrink-0 mt-0.5" />
                    )}
                    {confirmed && isSelected && !isCorrectOpt && (
                      <XCircle size={18} className="text-red-400 ml-auto shrink-0 mt-0.5" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Confirm button */}
            {selectedAnswer && !confirmed && (
              <div className="flex justify-center animate-fade-in">
                <button
                  onClick={handleConfirm}
                  className="flex items-center gap-2 px-8 py-2.5 rounded-xl bg-primary text-primary-foreground font-semibold hover:bg-primary/90 transition-all"
                >
                  <CheckCircle2 size={16} />
                  Conferir
                </button>
              </div>
            )}

            {/* Result + explanation */}
            {confirmed && (
              <div
                className={`p-4 rounded-xl border ${
                  isCorrect ? "border-green-500/30 bg-green-500/5" : "border-red-500/30 bg-red-500/5"
                } animate-fade-in`}
              >
                <div className="flex items-center gap-2 mb-2">
                  {isCorrect ? (
                    <CheckCircle2 size={20} className="text-green-400" />
                  ) : (
                    <XCircle size={20} className="text-red-400" />
                  )}
                  <span className={`font-semibold ${isCorrect ? "text-green-400" : "text-red-400"}`}>
                    {isCorrect ? "Correto! 🎉" : "Incorreto"}
                  </span>
                </div>
                {currentExercise.explanation && (
                  <p className="text-sm text-muted-foreground">{currentExercise.explanation}</p>
                )}
                {!isCorrect && (
                  <p className="text-sm text-muted-foreground mt-1">
                    Resposta correta: <span className="text-foreground font-medium">{currentExercise.correctAnswer}</span>
                  </p>
                )}
              </div>
            )}

            {/* Next / Finish buttons */}
            {confirmed && (
              <div className="flex gap-3 justify-center animate-fade-in">
                {currentIndex + 1 < orderedExercises.length && (
                  <button
                    onClick={handleNext}
                    className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-primary text-primary-foreground font-semibold hover:bg-primary/90 transition-all"
                  >
                    Next
                    <ArrowRight size={16} />
                  </button>
                )}
                <button
                  onClick={handleFinish}
                  className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-secondary text-secondary-foreground font-semibold hover:bg-secondary/80 transition-all"
                >
                  <Flag size={16} />
                  Finish
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default QuizMakerPanel;
