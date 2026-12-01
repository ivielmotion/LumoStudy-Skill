import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import courseRoutes from "./server/routes/courseRoutes";
import aiConfigRoutes from "./server/routes/aiConfigRoutes";
import reviewRoutes from "./server/routes/reviewRoutes";
import smaExamRoutes from "./server/sma/routes";
import smaNextRoutes from "./server/smaNext/routes";
import documentProcessingRoutes from "./server/routes/documentProcessingRoutes";
import tutorRoutes from "./server/routes/tutorRoutes";
import lessonAnalysisTestRoutes from "./server/routes/lessonAnalysisTestRoutes";
import { getCourseRepository, getPersistenceMode } from "./server/persistence/persistenceGateway";
import { resolveServerPort } from "./server/config/serverPort";
import { startLessonMaterialWorker } from "./server/study/lessonMaterialWorker";

dotenv.config({ path: ".env.local" });

// La aplicación PC solo puede funcionar con Supabase. Validar esto antes de
// levantar el servidor evita iniciar una aplicación que luego intentaría
// trabajar sin una fuente válida de datos.
getPersistenceMode();
getCourseRepository();

const PORT = resolveServerPort();
const app = express();

// Middleware for parsing JSON for TXT, including older clients that send base64
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));
app.use("/api", courseRoutes);
app.use("/api", aiConfigRoutes);
app.use("/api", reviewRoutes);
app.use("/api", smaExamRoutes);
app.use("/api", smaNextRoutes);

// Healthcheck
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.use("/api", documentProcessingRoutes);
app.use("/api", tutorRoutes);
app.use("/api", lessonAnalysisTestRoutes);

// Start Express Server with Vite Dev Server / Prod Fallback
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`LumoStudy AI Server running on http://localhost:${PORT}`);
    startLessonMaterialWorker();
  });
}

startServer();
