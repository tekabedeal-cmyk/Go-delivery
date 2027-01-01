import "reflect-metadata";
import express from "express";
import { NestFactory } from "@nestjs/core";

import { AppModule } from "./app.module";

const LOCAL_ORIGINS = [
  "http://localhost",
  "https://localhost",
  "http://localhost:62883",
  "http://127.0.0.1:62883",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:3002",
  "http://127.0.0.1:3002",
  "http://localhost:3003",
  "http://127.0.0.1:3003",
  "http://localhost:54321",
  "http://127.0.0.1:54321",
];

const configuredOrigins = [process.env.APP_ORIGIN, process.env.GOFOODIE_ALLOWED_ORIGINS]
  .flatMap((value) => (value ?? "").split(","))
  .map((origin) => origin.trim())
  .filter(Boolean);
const ALLOWED_ORIGINS = new Set([...LOCAL_ORIGINS, ...configuredOrigins]);

/** Single API serves all three clients under /api/v1 (PROPOSAL-v1 §3, MVP-SPEC §18). */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("api/v1");
  const customerWebDir = process.env.CUSTOMER_WEB_DIR;
  if (customerWebDir) {
    app.getHttpAdapter().getInstance().use(
      "/customer",
      express.static(customerWebDir, { index: "index.html", fallthrough: true }),
      (req: express.Request, res: express.Response, next: express.NextFunction) => {
        if (req.method !== "GET" || !req.accepts("html") || /\.[^/]+$/.test(req.path)) {
          next();
          return;
        }
        res.sendFile("index.html", { root: customerWebDir });
      },
    );
  }
  await app.enableCors({
    origin: [...ALLOWED_ORIGINS],
    credentials: true,
    methods: "GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS",
    allowedHeaders: "Content-Type,Authorization,Idempotency-Key,X-Requested-With",
  });
  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`Go Foodie API listening on :${port}`);
}

void bootstrap();
