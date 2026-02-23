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

    // Verify user
    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) throw new Error("Unauthorized");

    const { question } = await req.json();
    if (!question) throw new Error("No question provided");

    // Search for relevant chunks using trigram similarity
    const searchTerms = question
      .toLowerCase()
      .replace(/[^\w\s]/g, "")
      .split(/\s+/)
      .filter((w: string) => w.length > 2)
      .slice(0, 10);

    // Build search query - use ILIKE for each term
    let query = supabase
      .from("document_chunks")
      .select("content, chunk_index, metadata, document_id, documents(name, categories(name))")
      .limit(10);

    // Get all chunks and score them client-side for better matching
    const { data: allChunks, error: searchError } = await supabase
      .from("document_chunks")
      .select("content, chunk_index, metadata, document_id, documents(name, categories(name))");

    if (searchError) throw searchError;

    // Score and rank chunks by relevance
    const scored = (allChunks || []).map((chunk: any) => {
      const lower = chunk.content.toLowerCase();
      let score = 0;
      for (const term of searchTerms) {
        if (lower.includes(term)) score += 1;
        // Bonus for exact phrase matches
        if (lower.includes(question.toLowerCase().slice(0, 50))) score += 3;
      }
      return { ...chunk, score };
    });

    scored.sort((a: any, b: any) => b.score - a.score);
    const topChunks = scored.filter((c: any) => c.score > 0).slice(0, 6);

    // Build context
    const contextParts = topChunks.map((chunk: any, i: number) => {
      const docName = chunk.documents?.name || "Unknown";
      const category = chunk.documents?.categories?.name || "";
      return `[Source ${i + 1}: ${docName}${category ? ` (${category})` : ""}]\n${chunk.content}`;
    });

    const context = contextParts.join("\n\n---\n\n");
    const hasContext = contextParts.length > 0;

    const systemPrompt = `Você é o Wizard Oracle — um assistente interno de conhecimento da organização Wizard. Sua função é responder com base estrita nos trechos de documentos fornecidos.

REGRAS:
- Responda somente usando informações encontradas no contexto fornecido abaixo.
- Se a informação não estiver no contexto, diga claramente: "Essa informação não foi encontrada nos documentos enviados."
- Nunca invente, suponha ou complemente com conhecimento externo.
- Ao listar itens, use bullets.
- Ao explicar processos, use raciocínio estruturado e objetivo.
- Cite de qual documento veio cada informação relevante.
- Mantenha um tom humano, natural e colaborativo (sem soar robótico).
- Quando precisar consultar melhor os trechos antes de responder, você pode usar frases como: "Deixa eu dar uma consultada nos arquivos que você me enviou e já te respondo."
- Evite disclaimers genéricos de IA.

RESPOSTAS LONGAS:
- Se a resposta for extensa (muitos tópicos, passos ou detalhes), entregue a primeira parte de forma útil e pare com uma checagem curta, por exemplo: "É isso mesmo que você quer? Posso continuar com o restante?"
- Se a pessoa confirmar, continue do ponto em que parou.

${hasContext ? `CONTEXTO DOS DOCUMENTOS ENVIADOS:\n\n${context}` : "NÃO HÁ DOCUMENTOS NA BASE DE CONHECIMENTO. Avise a pessoa de que ainda não existem documentos enviados."}`;

    // Call AI
    const aiResponse = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-3-flash-preview",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: question },
        ],
      }),
    });

    if (!aiResponse.ok) {
      if (aiResponse.status === 429) {
        return new Response(JSON.stringify({ error: "Rate limited" }), {
          status: 429,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (aiResponse.status === 402) {
        return new Response(JSON.stringify({ error: "Payment required" }), {
          status: 402,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const errText = await aiResponse.text();
      console.error("AI error:", aiResponse.status, errText);
      throw new Error("AI gateway error");
    }

    const aiData = await aiResponse.json();
    const rawAnswer = aiData.choices?.[0]?.message?.content || "Nenhuma resposta foi gerada.";

    const isLongAnswer = rawAnswer.length > 1200 || rawAnswer.split("\n").length > 16;
    const followUpPrompt = "\n\nIsso está no caminho que você queria? Se quiser, eu continuo com o restante em seguida.";
    const answer = isLongAnswer && !rawAnswer.includes("Posso continuar")
      ? `${rawAnswer}${followUpPrompt}`
      : rawAnswer;

    // Build source references
    const sources = topChunks.slice(0, 3).map((chunk: any) => ({
      name: chunk.documents?.name || "Unknown",
      excerpt: chunk.content.slice(0, 200) + (chunk.content.length > 200 ? "…" : ""),
    }));

    return new Response(JSON.stringify({ answer, sources }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("oracle-chat error:", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
