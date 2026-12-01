import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import { createLumoStudyApp } from "./server/http/lumoStudyApp";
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
const app = createLumoStudyApp();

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
