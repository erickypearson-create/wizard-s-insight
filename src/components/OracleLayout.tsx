import { useState } from "react";
import { Scroll, MessageSquare, LogOut } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

interface OracleLayoutProps {
  children: React.ReactNode;
  activeTab: "chat" | "documents";
  onTabChange: (tab: "chat" | "documents") => void;
}

const OracleLayout = ({ children, activeTab, onTabChange }: OracleLayoutProps) => {
  const navigate = useNavigate();

  const handleLogout = async () => {
    await supabase.auth.signOut();
    navigate("/auth");
    toast.success("Signed out successfully");
  };

  return (
    <div className="flex h-screen bg-background">
      {/* Sidebar */}
      <aside className="w-16 flex flex-col items-center py-6 border-r border-border bg-sidebar gap-6">
        {/* Wizard "W" logo mark */}
        <div className="w-10 h-10 rounded-lg wizard-stripe flex items-center justify-center oracle-glow">
          <span className="font-display text-white text-lg font-bold">W</span>
        </div>

        <nav className="flex flex-col gap-2 flex-1 mt-4">
          <button
            onClick={() => onTabChange("chat")}
            className={`w-10 h-10 rounded-lg flex items-center justify-center transition-all ${
              activeTab === "chat"
                ? "bg-primary/20 text-primary"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary"
            }`}
            title="Ask Oracle"
          >
            <MessageSquare size={20} />
          </button>
          <button
            onClick={() => onTabChange("documents")}
            className={`w-10 h-10 rounded-lg flex items-center justify-center transition-all ${
              activeTab === "documents"
                ? "bg-primary/20 text-primary"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary"
            }`}
            title="Documents"
          >
            <Scroll size={20} />
          </button>
        </nav>

        <button
          onClick={handleLogout}
          className="w-10 h-10 rounded-lg flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-all"
          title="Sign out"
        >
          <LogOut size={18} />
        </button>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-hidden">{children}</main>
    </div>
  );
};

export default OracleLayout;
