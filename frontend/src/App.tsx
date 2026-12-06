import { useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { ToastProvider } from "@/components/ui/Toast";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { DashboardPage } from "@/pages/DashboardPage";
import { EditorPage } from "@/pages/EditorPage";
import { GachaPage } from "@/pages/GachaPage";
import { PresetsPage } from "@/pages/PresetsPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SyncCenterPage } from "@/pages/SyncCenterPage";
import { TrashPage } from "@/pages/TrashPage";
import { VaultPage } from "@/pages/VaultPage";

export function App() {
  const [trashCount, setTrashCount] = useState<number | null>(null);

  return (
    <ThemeProvider>
      <ToastProvider>
        <BrowserRouter>
          <Layout trashCountOverride={trashCount}>
            <Routes>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/vault" element={<VaultPage onTrashChange={setTrashCount} />} />
              <Route path="/editor/:cardId" element={<EditorPage />} />
              <Route path="/gacha" element={<GachaPage />} />
              <Route path="/presets" element={<PresetsPage />} />
              <Route path="/trash" element={<TrashPage onTrashChange={setTrashCount} />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/sync" element={<SyncCenterPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Layout>
        </BrowserRouter>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
