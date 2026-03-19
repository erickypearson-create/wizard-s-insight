import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import OracleLayout from "@/components/OracleLayout";
import ChatPanel from "@/components/ChatPanel";
import DocumentsPanel from "@/components/DocumentsPanel";
import QuizPanel from "@/components/QuizPanel";
import QuizMakerPanel from "@/components/QuizMakerPanel";

const Index = () => {
  const [activeTab, setActiveTab] = useState<"chat" | "documents" | "quiz" | "quiz-maker">("chat");
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session) {
        navigate("/auth");
      }
      setLoading(false);
    });

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) {
        navigate("/auth");
      }
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, [navigate]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
      </div>
    );
  }

  return (
    <OracleLayout activeTab={activeTab} onTabChange={setActiveTab}>
      {activeTab === "chat" ? <ChatPanel /> : activeTab === "documents" ? <DocumentsPanel /> : activeTab === "quiz" ? <QuizPanel /> : <QuizMakerPanel />}
    </OracleLayout>
  );
};

export default Index;
