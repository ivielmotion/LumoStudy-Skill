import express from "express";
import courseRoutes from "../routes/courseRoutes";
import aiConfigRoutes from "../routes/aiConfigRoutes";
import reviewRoutes from "../routes/reviewRoutes";
import smaExamRoutes from "../sma/routes";
import smaNextRoutes from "../smaNext/routes";
import documentProcessingRoutes from "../routes/documentProcessingRoutes";
import tutorRoutes from "../routes/tutorRoutes";
import lessonAnalysisTestRoutes from "../routes/lessonAnalysisTestRoutes";

export function createLumoStudyApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });
  app.use("/api", courseRoutes, aiConfigRoutes, reviewRoutes, smaExamRoutes, smaNextRoutes);
  app.use("/api", documentProcessingRoutes, tutorRoutes, lessonAnalysisTestRoutes);
  return app;
}
