import { timingSafeEqual } from "node:crypto";

export function checkWebAccess(authorization: string | null | undefined) {
  const password = process.env.LUMOSTUDY_WEB_PASSWORD;
  if (!password || password.length < 24) return 503;
  const candidate = authorization?.match(/^Basic ([A-Za-z0-9+/]+={0,2})$/i)?.[1];
  if (!candidate) return 401;
  const supplied = Buffer.from(candidate, "base64");
  const expected = Buffer.from("ivan:" + password);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected) ? 200 : 401;
}

export const webAccessChallenge = 'Basic realm="LumoStudy Skill", charset="UTF-8"';
