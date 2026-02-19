import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  let filePath: string | undefined;

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("No authorization header");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const lovableApiKey = Deno.env.get("LOVABLE_API_KEY");

    const supabase = createClient(supabaseUrl, supabaseKey);

    // Verify user
    const token = authHeader.replace("Bearer ", "");
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(token);
    if (authError || !user) throw new Error("Unauthorized");

    const body = await req.json();
    filePath = body.filePath;
    const fileName: string = body.fileName;
    const fileType: string = body.fileType;

    if (!filePath) throw new Error("filePath is required");

    // Update document status to processing
    await supabase
      .from("documents")
      .update({ status: "processing" })
      .eq("file_path", filePath);

    // Download file from storage
    const { data: fileData, error: dlError } = await supabase.storage
      .from("documents")
      .download(filePath);
    if (dlError) throw new Error(`Storage download error: ${dlError.message}`);

    let textContent = "";

    if (fileType === "text/plain" || fileName.endsWith(".txt")) {
      // Plain text — read directly
      textContent = await fileData.text();
    } else if (
      fileType === "application/pdf" ||
      fileType?.includes("wordprocessingml") ||
      fileName.endsWith(".docx") ||
      fileType?.includes("spreadsheetml") ||
      fileName.endsWith(".xlsx") ||
      fileType?.startsWith("image/")
    ) {
      // Use Gemini multimodal for PDFs, DOCX, XLSX, and images
      if (lovableApiKey) {
        textContent = await extractWithGemini(fileData, fileName, fileType, lovableApiKey);
      }

      // Fallback for plain text extraction if AI fails or no API key
      if (!textContent.trim()) {
        if (fileType === "application/pdf") {
          textContent = extractTextFromPDFBytes(new Uint8Array(await fileData.arrayBuffer()));
        } else if (fileType?.includes("wordprocessingml") || fileName.endsWith(".docx")) {
          textContent = await extractDocxText(fileData);
        }
      }

      if (!textContent.trim()) {
        textContent = `[Documento: ${fileName}. Tipo: ${fileType}. O conteúdo foi armazenado mas não pôde ser extraído automaticamente.]`;
      }
    } else {
      textContent = `[Documento: ${fileName}. Tipo: ${fileType}]`;
    }

    // Sanitize text to remove invalid Unicode sequences that PostgreSQL rejects
    const cleanText = sanitizeText(textContent);

    // Chunk the text
    const chunks = chunkText(cleanText, 1500, 200);

    // Get document ID
    const { data: docData, error: docError } = await supabase
      .from("documents")
      .select("id")
      .eq("file_path", filePath)
      .single();

    if (docError) throw new Error(`Document lookup error: ${docError.message}`);

    if (docData) {
      // Delete old chunks
      await supabase.from("document_chunks").delete().eq("document_id", docData.id);

      // Insert new chunks
      if (chunks.length > 0) {
        const chunkInserts = chunks.map((content, index) => ({
          document_id: docData.id,
          content,
          chunk_index: index,
          metadata: { fileName, fileType },
        }));

        const { error: chunkError } = await supabase.from("document_chunks").insert(chunkInserts);
        if (chunkError) throw new Error(`Chunk insert error: ${chunkError.message}`);
      }

      // Update status to ready
      await supabase.from("documents").update({ status: "ready" }).eq("id", docData.id);
    }

    return new Response(JSON.stringify({ success: true, chunks: chunks.length }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("process-document error:", message);

    // Update document status to error
    try {
      if (filePath) {
        const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
        const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
        const supabase = createClient(supabaseUrl, supabaseKey);
        await supabase.from("documents").update({ status: "error" }).eq("file_path", filePath);
      }
    } catch (_) {
      // ignore secondary error
    }

    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

// ─── AI Extraction with Gemini Multimodal ───────────────────────────────────

async function extractWithGemini(
  blob: Blob,
  fileName: string,
  fileType: string,
  apiKey: string
): Promise<string> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);

    // Convert to base64 in chunks to avoid stack overflow
    const chunkSize = 8192;
    let binary = "";
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    const base64Data = btoa(binary);

    // Determine MIME type for the data URL
    const mimeType = fileType || "application/octet-stream";

    const prompt = `Você é um extrator de texto profissional. Extraia TODO o conteúdo textual deste documento chamado "${fileName}".

Instruções:
- Extraia todo o texto do corpo do documento
- Para TABELAS: formate como texto simples com colunas separadas por " | " e linhas separadas por quebra de linha
- Para GRÁFICOS e IMAGENS: descreva o conteúdo em detalhes (dados, legendas, títulos, valores)
- Para CABEÇALHOS e RODAPÉS: inclua o texto
- Para LISTAS: mantenha a formatação de lista
- NÃO adicione comentários ou explicações extras
- NÃO diga "Este documento contém..." — apenas retorne o conteúdo extraído diretamente

Retorne apenas o conteúdo extraído, sem introdução.`;

    const response = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text: prompt,
              },
              {
                type: "image_url",
                image_url: {
                  url: `data:${mimeType};base64,${base64Data}`,
                },
              },
            ],
          },
        ],
        max_tokens: 16000,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      console.error("Gemini extraction error:", response.status, errText);
      return "";
    }

    const result = await response.json();
    return result.choices?.[0]?.message?.content || "";
  } catch (e) {
    console.error("extractWithGemini error:", e);
    return "";
  }
}

// ─── Sanitize ────────────────────────────────────────────────────────────────

function sanitizeText(text: string): string {
  return text
    .replace(/\u0000/g, "") // Remove null bytes
    .replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "") // Remove invalid control chars
    .replace(/[\uD800-\uDFFF]/g, "") // Remove lone surrogates
    .replace(/\s+/g, " ")
    .trim();
}

// ─── Chunking ─────────────────────────────────────────────────────────────────

function chunkText(text: string, chunkSize: number, overlap: number): string[] {
  if (!text || text.length <= chunkSize) return text ? [text] : [];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    const end = Math.min(start + chunkSize, text.length);
    chunks.push(text.slice(start, end));
    start += chunkSize - overlap;
  }
  return chunks;
}

// ─── Fallback: PDF byte extraction ──────────────────────────────────────────

function extractTextFromPDFBytes(bytes: Uint8Array): string {
  const text = new TextDecoder("latin1").decode(bytes);
  const textParts: string[] = [];
  const regex = /\(([^)]{1,500})\)/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const decoded = match[1]
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\\\/g, "\\")
      .replace(/\\'/g, "'");
    if (decoded.trim().length > 2) {
      textParts.push(decoded);
    }
  }
  return textParts.join(" ").replace(/\s+/g, " ").trim();
}

// ─── Fallback: DOCX extraction ───────────────────────────────────────────────

async function extractDocxText(blob: Blob): Promise<string> {
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const text = new TextDecoder().decode(bytes);
    const regex = /<w:t[^>]*>([^<]*)<\/w:t>/g;
    const parts: string[] = [];
    let match;
    while ((match = regex.exec(text)) !== null) {
      if (match[1]) parts.push(match[1]);
    }
    return parts.join(" ").trim();
  } catch {
    return "";
  }
}
