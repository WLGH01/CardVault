import { Suspense, lazy, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { ToastProvider } from "@/components/ui/Toast";
import { ThemeProvider } from "@/contexts/ThemeContext";

const DashboardPage = lazy(() =>
  import("@/pages/DashboardPage").then((m) => ({ default: m.DashboardPage })),
);
const VaultPage = lazy(() =>
  import("@/pages/VaultPage").then((m) => ({ default: m.VaultPage })),
);
const EditorPage = lazy(() =>
  import("@/pages/EditorPage").then((m) => ({ default: m.EditorPage })),
);
const GachaPage = lazy(() =>
  import("@/pages/GachaPage").then((m) => ({ default: m.GachaPage })),
);
const PresetsPage = lazy(() =>
  import("@/pages/PresetsPage").then((m) => ({ default: m.PresetsPage })),
);
const TrashPage = lazy(() =>
  import("@/pages/TrashPage").then((m) => ({ default: m.TrashPage })),
);
const SettingsPage = lazy(() =>
  import("@/pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);
const SyncCenterPage = lazy(() =>
  import("@/pages/SyncCenterPage").then((m) => ({ default: m.SyncCenterPage })),
);

function RouteFallback() {
  return (
    <div className="flex min-h-[45vh] items-center justify-center">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
    </div>
  );
}

export function App() {
  const [trashCount, setTrashCount] = useState<number | null>(null);

  return (
    <ThemeProvider>
      <ToastProvider>
        <BrowserRouter>
          <Layout trashCountOverride={trashCount}>
            <Suspense fallback={<RouteFallback />}>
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
            </Suspense>
          </Layout>
        </BrowserRouter>
      </ToastProvider>
    </ThemeProvider>
  );
}

export default App;
