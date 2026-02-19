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
      textContent = await fileData.text();
    } else if (fileType === "application/pdf") {
      const bytes = new Uint8Array(await fileData.arrayBuffer());
      textContent = extractTextFromPDFBytes(bytes);
      if (!textContent.trim()) {
        textContent = `[PDF document: ${fileName}. Text extraction was limited. For best results, use plain text files.]`;
      }
    } else if (fileType?.includes("wordprocessingml") || fileName.endsWith(".docx")) {
      textContent = await extractDocxText(fileData);
      if (!textContent.trim()) {
        textContent = `[DOCX document: ${fileName}. Content indexed for reference.]`;
      }
    } else if (fileType?.includes("spreadsheetml") || fileName.endsWith(".xlsx")) {
      textContent = `[Excel document: ${fileName}. Indexed for reference. For best results with tabular data, describe the contents in a text file.]`;
    } else if (fileType?.startsWith("image/")) {
      textContent = `[Image document: ${fileName}. The document has been noted in the knowledge base.]`;
    } else {
      textContent = `[Document: ${fileName}. File type: ${fileType}]`;
    }

    // Sanitize and chunk the text
    const cleanText = sanitizeText(textContent);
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

    // Try to update document status to error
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

// Sanitize text to remove null bytes and invalid Unicode sequences that PostgreSQL rejects
function sanitizeText(text: string): string {
  return text
    // Remove null bytes (\u0000) - PostgreSQL doesn't accept them
    .replace(/\u0000/g, "")
    // Remove other control characters except tab, newline, carriage return
    .replace(/[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    // Remove lone surrogates (invalid Unicode)
    .replace(/[\uD800-\uDFFF]/g, "")
    // Normalize whitespace
    .replace(/\s+/g, " ")
    .trim();
}

function chunkText(text: string, chunkSize: number, overlap: number): string[] {
  if (!text || text.length <= chunkSize) return [text];
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    const end = Math.min(start + chunkSize, text.length);
    chunks.push(text.slice(start, end));
    start += chunkSize - overlap;
  }
  return chunks;
}

function extractTextFromPDFBytes(bytes: Uint8Array): string {
  const text = new TextDecoder("latin1").decode(bytes);
  const textParts: string[] = [];
  const regex = /\(([^)]*)\)/g;
  let match;
  while ((match = regex.exec(text)) !== null) {
    const decoded = match[1]
      .replace(/\\n/g, "\n")
      .replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t")
      .replace(/\\\\/g, "\\")
      .replace(/\\'/g, "'");
    if (decoded.trim().length > 1) {
      textParts.push(decoded);
    }
  }
  return textParts.join(" ").replace(/\s+/g, " ").trim();
}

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
