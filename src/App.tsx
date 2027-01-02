import { lazy, Suspense } from "react";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import Layout from "./components/Layout";

const Index = lazy(() => import("./pages/Index"));
const Explorer = lazy(() => import("./pages/Explorer"));
const Training = lazy(() => import("./pages/Training"));
const Games = lazy(() => import("./pages/Games"));
const Benchmark = lazy(() => import("./pages/Benchmark"));
const Stats = lazy(() => import("./pages/Stats"));
const NotFound = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient();

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Sonner />
      <BrowserRouter>
        <Layout>
          <Suspense
            fallback={
              <div className="container mx-auto px-4 py-16 text-center text-muted-foreground" role="status">
                Loading page…
              </div>
            }
          >
            <Routes>
              <Route path="/" element={<Index />} />
              <Route path="/explorer" element={<Explorer />} />
              <Route path="/training" element={<Training />} />
              <Route path="/games" element={<Games />} />
              <Route path="/benchmark" element={<Benchmark />} />
              <Route path="/stats" element={<Stats />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </Layout>
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
