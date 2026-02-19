import { useState, useCallback } from "react";
import { Upload, FileText, Trash2, RefreshCw, Search, FolderOpen } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Tables } from "@/integrations/supabase/types";

type Document = Tables<"documents"> & { categories: { name: string } | null };

const ACCEPTED_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "image/png",
  "image/jpeg",
  "image/webp",
];

const DocumentsPanel = () => {
  const [search, setSearch] = useState("");
  const [filterCategory, setFilterCategory] = useState<string | "all">("all");
  const [uploading, setUploading] = useState(false);
  const queryClient = useQueryClient();

  const { data: categories } = useQuery({
    queryKey: ["categories"],
    queryFn: async () => {
      const { data, error } = await supabase.from("categories").select("*").order("name");
      if (error) throw error;
      return data;
    },
  });

  const { data: documents, isLoading } = useQuery({
    queryKey: ["documents"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("documents")
        .select("*, categories(name)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Document[];
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (doc: Document) => {
      // Delete file from storage
      await supabase.storage.from("documents").remove([doc.file_path]);
      // Delete document (cascades to chunks)
      const { error } = await supabase.from("documents").delete().eq("id", doc.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      toast.success("Document deleted");
    },
    onError: () => toast.error("Failed to delete document"),
  });

  const sanitizeFileName = (name: string) => {
    return name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "") // remove acentos
      .replace(/[^a-zA-Z0-9._-]/g, "_") // substitui caracteres especiais por _
      .replace(/_+/g, "_"); // colapsa múltiplos _ em um só
  };

  const handleUpload = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      setUploading(true);

      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        toast.error("Please sign in first");
        setUploading(false);
        return;
      }

      for (const file of Array.from(files)) {
        if (!ACCEPTED_TYPES.includes(file.type) && !file.name.endsWith(".txt")) {
          toast.error(`Unsupported file type: ${file.name}`);
          continue;
        }

        try {
          const safeName = sanitizeFileName(file.name);
          const filePath = `${session.user.id}/${Date.now()}_${safeName}`;
          const { error: uploadError } = await supabase.storage
            .from("documents")
            .upload(filePath, file);
          if (uploadError) throw uploadError;

          const { error: insertError } = await supabase.from("documents").insert({
            name: file.name,
            file_path: filePath,
            file_type: file.type || "text/plain",
            file_size: file.size,
            uploaded_by: session.user.id,
            category_id: filterCategory !== "all" ? filterCategory : null,
            status: "pending",
          });
          if (insertError) throw insertError;

          // Trigger processing
          fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/process-document`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({ filePath, fileName: file.name, fileType: file.type }),
          }).catch(console.error);

          toast.success(`Uploaded: ${file.name}`);
        } catch (e) {
          console.error(e);
          toast.error(`Failed to upload: ${file.name}`);
        }
      }

      queryClient.invalidateQueries({ queryKey: ["documents"] });
      setUploading(false);
    },
    [filterCategory, queryClient]
  );

  const filtered = documents?.filter((d) => {
    const matchesSearch = d.name.toLowerCase().includes(search.toLowerCase());
    const matchesCategory = filterCategory === "all" || d.category_id === filterCategory;
    return matchesSearch && matchesCategory;
  });

  const statusColor = (s: string) => {
    if (s === "ready") return "text-success";
    if (s === "processing") return "text-primary";
    if (s === "error") return "text-destructive";
    return "text-muted-foreground";
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <header className="p-6 border-b border-border">
        <h1 className="text-2xl font-display text-primary oracle-glow-text">Knowledge Base</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Upload and manage documents for the Oracle
        </p>
      </header>

      {/* Upload area */}
      <div className="p-6 border-b border-border">
        <label
          className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed rounded-xl p-8 cursor-pointer transition-all ${
            uploading
              ? "border-primary/40 bg-primary/5"
              : "border-border hover:border-primary/30 hover:bg-card"
          }`}
        >
          <input
            type="file"
            multiple
            accept=".pdf,.docx,.xlsx,.txt,.png,.jpg,.jpeg,.webp"
            className="hidden"
            onChange={(e) => handleUpload(e.target.files)}
            disabled={uploading}
          />
          {uploading ? (
            <RefreshCw size={24} className="text-primary animate-spin" />
          ) : (
            <Upload size={24} className="text-muted-foreground" />
          )}
          <span className="text-sm text-muted-foreground">
            {uploading ? "Uploading…" : "Drop files or click to upload"}
          </span>
          <span className="text-xs text-muted-foreground">
            PDF, DOCX, XLSX, TXT, Images
          </span>
        </label>
      </div>

      {/* Filters */}
      <div className="px-6 py-3 flex items-center gap-3 border-b border-border">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search documents…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-input border border-border rounded-lg pl-9 pr-3 py-2 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-1 focus:ring-ring"
          />
        </div>
        <select
          value={filterCategory}
          onChange={(e) => setFilterCategory(e.target.value)}
          className="bg-input border border-border rounded-lg px-3 py-2 text-sm text-foreground outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="all">All Categories</option>
          {categories?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {/* Document list */}
      <div className="flex-1 overflow-y-auto p-6">
        {isLoading ? (
          <div className="flex items-center justify-center h-32 text-muted-foreground text-sm">
            Loading…
          </div>
        ) : filtered && filtered.length > 0 ? (
          <div className="space-y-2">
            {filtered.map((doc) => (
              <div
                key={doc.id}
                className="flex items-center gap-3 bg-card border border-border rounded-xl p-3 hover:border-primary/20 transition-all group"
              >
                <div className="w-9 h-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                  <FileText size={16} className="text-primary" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">{doc.name}</p>
                  <div className="flex items-center gap-2 mt-0.5">
                    {doc.categories?.name && (
                      <span className="text-xs text-muted-foreground">{doc.categories.name}</span>
                    )}
                    <span className={`text-xs capitalize ${statusColor(doc.status)}`}>
                      {doc.status === "processing" && "●"} {doc.status}
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => deleteMutation.mutate(doc)}
                  className="opacity-0 group-hover:opacity-100 w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-32 text-center">
            <FolderOpen size={24} className="text-muted-foreground mb-2" />
            <p className="text-sm text-muted-foreground">No documents yet</p>
          </div>
        )}
      </div>
    </div>
  );
};

export default DocumentsPanel;
