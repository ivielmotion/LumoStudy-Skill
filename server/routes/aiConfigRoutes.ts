import { Router } from "express";
import { getActiveModel, getActiveProvider, isAiConfigured } from "../knowledge/modelConfig";

const router = Router();

router.get("/active-model", (_req, res) => {
  res.json({
    success: true,
    activeModel: getActiveModel(),
    provider: getActiveProvider(),
    configured: isAiConfigured()
  });
});

router.post("/active-model", (_req, res) => {
  res.set("Allow", "GET").status(405).json({ error: "El proveedor y el modelo de pruebas son fijos." });
});

export default router;
