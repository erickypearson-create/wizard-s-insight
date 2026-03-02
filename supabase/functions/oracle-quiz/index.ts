import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("No authorization header");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY is not configured");

    const supabase = createClient(supabaseUrl, supabaseKey);

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) throw new Error("Unauthorized");

    const { action, answer, questionData, previousQuestions } = await req.json();

    // Action: "generate" = new question, "check" = check answer
    if (action === "check") {
      // Validate the user's answer using AI
      const checkPrompt = `Você é um avaliador de quiz da Wizard by Pearson.

A pergunta era: "${questionData.question}"
As alternativas eram:
${questionData.options.map((o: string, i: number) => `${String.fromCharCode(65 + i)}) ${o}`).join("\n")}
A resposta correta é: ${questionData.correctAnswer}
O usuário respondeu: ${answer}

Responda APENAS com um JSON válido (sem markdown):
{"correct": true/false, "explanation": "Explicação breve de por que a resposta está certa ou errada, referenciando o conteúdo"}`;

      const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${LOVABLE_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "google/gemini-2.5-flash-lite",
          messages: [{ role: "user", content: checkPrompt }],
        }),
      });

      if (!aiResp.ok) {
        if (aiResp.status === 429) return new Response(JSON.stringify({ error: "Rate limited" }), { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });
        if (aiResp.status === 402) return new Response(JSON.stringify({ error: "Payment required" }), { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } });
        throw new Error("AI error");
      }

      const aiData = await aiResp.json();
      const raw = aiData.choices?.[0]?.message?.content || "";
      try {
        const cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
        const parsed = JSON.parse(cleaned);
        return new Response(JSON.stringify(parsed), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } catch {
        // Fallback: simple string match
        const isCorrect = answer === questionData.correctAnswer;
        return new Response(JSON.stringify({ correct: isCorrect, explanation: raw }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // Generate a new question from document chunks
    const { data: chunks, error: chunkErr } = await supabase
      .from("document_chunks")
      .select("content, documents(name, categories(name))");

    if (chunkErr) throw chunkErr;
    if (!chunks || chunks.length === 0) {
      return new Response(JSON.stringify({ error: "no_documents", message: "Nenhum documento encontrado para gerar o quiz." }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Pick random chunks for variety
    const shuffled = chunks.sort(() => Math.random() - 0.5).slice(0, 5);
    const context = shuffled.map((c: any, i: number) => {
      const doc = c.documents?.name || "Documento";
      return `[${doc}]: ${c.content.slice(0, 600)}`;
    }).join("\n\n---\n\n");

    const prevList = Array.isArray(previousQuestions) && previousQuestions.length > 0
      ? `\n\nIMPORTANTE: NÃO repita nenhuma das perguntas abaixo já feitas:\n${previousQuestions.map((q: string, i: number) => `${i + 1}. ${q}`).join("\n")}\n\nCrie uma pergunta DIFERENTE sobre outro aspecto do conteúdo.`
      : "";

    const genPrompt = `Você é um gerador de quiz da Wizard by Pearson. Com base nos trechos de documentos abaixo, crie UMA pergunta de múltipla escolha (4 alternativas, sendo apenas 1 correta).

A pergunta deve testar conhecimento real sobre o conteúdo dos documentos. Varie os temas entre metodologia, processos, planos de aula, técnicas pedagógicas, etc.${prevList}

CONTEXTO DOS DOCUMENTOS:
${context}

Responda APENAS com JSON válido (sem markdown):
{
  "question": "A pergunta aqui",
  "options": ["Alternativa A", "Alternativa B", "Alternativa C", "Alternativa D"],
  "correctAnswer": "A alternativa correta exata",
  "topic": "Tema da pergunta em poucas palavras"
}`;

    const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [{ role: "user", content: genPrompt }],
      }),
    });

    if (!aiResp.ok) {
      if (aiResp.status === 429) return new Response(JSON.stringify({ error: "Rate limited" }), { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      if (aiResp.status === 402) return new Response(JSON.stringify({ error: "Payment required" }), { status: 402, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      throw new Error("AI error");
    }

    const aiData = await aiResp.json();
    const raw = aiData.choices?.[0]?.message?.content || "";
    const cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const parsed = JSON.parse(cleaned);

    return new Response(JSON.stringify(parsed), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("oracle-quiz error:", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
