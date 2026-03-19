import { useState } from "react";
import { Scroll, MessageSquare, LogOut, BrainCircuit, ClipboardList } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate } from "react-router-dom";
import wizardEagle from "@/assets/wizard-eagle.png";
import { toast } from "sonner";

type TabType = "chat" | "documents" | "quiz" | "quiz-maker";

interface OracleLayoutProps {
  children: React.ReactNode;
  activeTab: TabType;
  onTabChange: (tab: TabType) => void;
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
        <img src={wizardEagle} alt="Wizard" className="w-10 h-10 rounded-lg object-contain" />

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
          <button
            onClick={() => onTabChange("quiz")}
            className={`w-10 h-10 rounded-lg flex items-center justify-center transition-all ${
              activeTab === "quiz"
                ? "bg-primary/20 text-primary"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary"
            }`}
            title="Quiz"
          >
            <BrainCircuit size={20} />
          </button>
          <button
            onClick={() => onTabChange("quiz-maker")}
            className={`w-10 h-10 rounded-lg flex items-center justify-center transition-all ${
              activeTab === "quiz-maker"
                ? "bg-primary/20 text-primary"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary"
            }`}
            title="Quiz Maker"
          >
            <ClipboardList size={20} />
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
