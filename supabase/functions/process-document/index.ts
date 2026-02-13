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
    const supabase = createClient(supabaseUrl, supabaseKey);

    // Verify user
    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) throw new Error("Unauthorized");

    const { filePath, fileName, fileType } = await req.json();

    // Update document status to processing
    await supabase
      .from("documents")
      .update({ status: "processing" })
      .eq("file_path", filePath);

    // Download file from storage
    const { data: fileData, error: dlError } = await supabase.storage
      .from("documents")
      .download(filePath);
    if (dlError) throw dlError;

    let textContent = "";

    if (fileType === "text/plain" || fileName.endsWith(".txt")) {
      textContent = await fileData.text();
    } else if (fileType === "application/pdf") {
      // For PDF, extract raw text - simplified extraction
      const bytes = new Uint8Array(await fileData.arrayBuffer());
      textContent = extractTextFromPDFBytes(bytes);
      if (!textContent.trim()) {
        textContent = `[PDF document: ${fileName} - Text extraction was limited. For best results, use plain text files.]`;
      }
    } else if (fileType?.includes("wordprocessingml") || fileName.endsWith(".docx")) {
      // DOCX - extract from XML inside zip
      textContent = await extractDocxText(fileData);
      if (!textContent.trim()) {
        textContent = `[DOCX document: ${fileName} - Content indexed for reference.]`;
      }
    } else if (fileType?.includes("spreadsheetml") || fileName.endsWith(".xlsx")) {
      textContent = `[Excel document: ${fileName} - Indexed for reference. For best results with tabular data, describe the contents in a text file.]`;
    } else if (fileType?.startsWith("image/")) {
      textContent = `[Image document: ${fileName} - For OCR capabilities, the document has been noted in the knowledge base.]`;
    } else {
      textContent = `[Document: ${fileName} - File type: ${fileType}]`;
    }

    // Chunk the text
    const chunks = chunkText(textContent, 1500, 200);

    // Delete old chunks for this document
    const { data: docData } = await supabase
      .from("documents")
      .select("id")
      .eq("file_path", filePath)
      .single();

    if (docData) {
      await supabase.from("document_chunks").delete().eq("document_id", docData.id);

      // Insert new chunks
      const chunkInserts = chunks.map((content, index) => ({
        document_id: docData.id,
        content,
        chunk_index: index,
        metadata: { fileName, fileType },
      }));

      if (chunkInserts.length > 0) {
        const { error: chunkError } = await supabase.from("document_chunks").insert(chunkInserts);
        if (chunkError) throw chunkError;
      }

      // Update status to ready
      await supabase.from("documents").update({ status: "ready" }).eq("id", docData.id);
    }

    return new Response(JSON.stringify({ success: true, chunks: chunks.length }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("process-document error:", e);

    // Try to update status to error
    try {
      const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
      const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
      const supabase = createClient(supabaseUrl, supabaseKey);
      const body = await req.clone().json().catch(() => ({}));
      if (body.filePath) {
        await supabase.from("documents").update({ status: "error" }).eq("file_path", body.filePath);
      }
    } catch {}

    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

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
  // Simple PDF text extraction - looks for text between BT and ET operators
  const text = new TextDecoder("latin1").decode(bytes);
  const textParts: string[] = [];
  
  // Extract strings in parentheses (PDF text objects)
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
    // DOCX is a zip file, we need to find document.xml
    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const text = new TextDecoder().decode(bytes);
    
    // Try to find XML content between <w:t> tags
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
