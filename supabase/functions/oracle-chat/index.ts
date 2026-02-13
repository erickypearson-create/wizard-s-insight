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

    const systemPrompt = `You are the Wizard Oracle — an internal knowledge assistant for the Wizard organization. Your role is to answer questions strictly based on the provided document excerpts.

RULES:
- Only answer using information found in the provided context below.
- If the information is not in the context, clearly state: "This information was not found in the uploaded documents."
- Never invent or speculate. Never add information from outside the provided context.
- Format answers with bullet points when listing items.
- Use structured reasoning when explaining processes.
- Cite which document the information came from.
- Be analytical, professional, and precise.
- Avoid generic AI disclaimers.

${hasContext ? `CONTEXT FROM UPLOADED DOCUMENTS:\n\n${context}` : "NO DOCUMENTS FOUND IN THE KNOWLEDGE BASE. Inform the user that no documents have been uploaded yet."}`;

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
    const answer = aiData.choices?.[0]?.message?.content || "No response generated.";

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
