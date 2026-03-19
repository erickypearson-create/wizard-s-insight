import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY");
    if (!LOVABLE_API_KEY) throw new Error("LOVABLE_API_KEY is not configured");

    const { pdfBase64, fileName } = await req.json();
    if (!pdfBase64) throw new Error("No PDF data provided");

    // Use Gemini multimodal to analyze the PDF and extract exercises
    const systemPrompt = `You are an expert exercise extractor for English language learning worksheets (Wizard by Pearson).

Analyze the uploaded PDF document carefully. Extract ALL exercises from every page.

For each exercise, convert it into an interactive multiple-choice format. The types of exercises you may find:
- "Choose the correct option" → keep as multiple choice
- "Match the halves" → convert each match into a multiple choice question (e.g. "Complete: 'Let's come ___'" with options being the possible halves)
- "Put in order" → convert into multiple choice where the question shows scrambled words and options are possible correct sentences
- "Write what you see" / image-based → DESCRIBE IN DETAIL what the image shows directly in the question text (e.g. "The picture shows a woman cooking in a kitchen. What is she doing?"). The student will NOT see the image, so your description must be vivid and complete enough for them to answer.
- "Circle the correct option" → convert to multiple choice with the correct/incorrect words
- "Choose according to the picture" → DESCRIBE THE IMAGE IN DETAIL in the question (e.g. "In the picture, there is a boy riding a bicycle in a park. Based on this scene, choose the correct sentence."). Be very specific about colors, actions, objects, people, and context visible in the image.

CRITICAL RULE FOR IMAGE-BASED EXERCISES:
Since images cannot be displayed to the student, you MUST embed a rich, detailed description of the image directly into the "question" field. Include:
- What objects/people are visible
- What actions are happening
- Colors, positions, expressions if relevant
- Any text visible in the image
The description should be enclosed in brackets like: [Image description: A tall man wearing a blue shirt is standing next to a red car in front of a house]

RULES:
1. Each exercise MUST have exactly 4 options (A, B, C, D)
2. Exactly ONE option must be correct
3. Questions should be in English (this is an English learning tool)
4. Instructions/context can be in English
5. Extract AS MANY exercises as possible from the document
6. Make sure the correct answer is accurate based on the original exercise

Return ONLY valid JSON (no markdown, no code blocks):
{
  "exercises": [
    {
      "id": 1,
      "type": "multiple_choice",
      "pageNumber": 1,
      "instruction": "Brief instruction for the student",
      "question": "The question text (include [Image description: ...] if the original exercise had an image)",
      "options": ["Option A", "Option B", "Option C", "Option D"],
      "correctAnswer": "The exact text of the correct option",
      "explanation": "Brief explanation of why this is correct"
    }
  ]
}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);

    const aiResp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${LOVABLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash-lite",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: systemPrompt },
              {
                type: "image_url",
                image_url: {
                  url: `data:application/pdf;base64,${pdfBase64}`,
                },
              },
            ],
          },
        ],
      }),
    });

    clearTimeout(timeout);

    if (!aiResp.ok) {
      if (aiResp.status === 429) {
        return new Response(JSON.stringify({ error: "Rate limited. Please try again shortly." }), {
          status: 429,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (aiResp.status === 402) {
        return new Response(JSON.stringify({ error: "Payment required." }), {
          status: 402,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const errText = await aiResp.text();
      console.error("AI gateway error:", aiResp.status, errText);
      throw new Error(`AI gateway error: ${aiResp.status}`);
    }

    const aiData = await aiResp.json();
    const raw = aiData.choices?.[0]?.message?.content || "";
    
    // Clean and parse JSON
    const cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    
    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      console.error("Failed to parse AI response:", cleaned.slice(0, 500));
      throw new Error("Failed to parse exercises from PDF");
    }

    if (!parsed.exercises || !Array.isArray(parsed.exercises) || parsed.exercises.length === 0) {
      throw new Error("No exercises could be extracted from this PDF");
    }

    // Validate and clean exercises
    const validExercises = parsed.exercises.filter((ex: any) =>
      ex.question &&
      Array.isArray(ex.options) &&
      ex.options.length >= 2 &&
      ex.correctAnswer
    ).map((ex: any, idx: number) => ({
      id: idx + 1,
      type: ex.type || "multiple_choice",
      pageNumber: ex.pageNumber || 1,
      instruction: ex.instruction || "",
      question: ex.question,
      options: ex.options.slice(0, 4),
      correctAnswer: ex.correctAnswer,
      explanation: ex.explanation || "",
    }));

    if (validExercises.length === 0) {
      throw new Error("No valid exercises found in the PDF");
    }

    return new Response(JSON.stringify({ exercises: validExercises, totalCount: validExercises.length }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("quiz-maker error:", e);
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
