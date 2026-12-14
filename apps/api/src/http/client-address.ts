// The caller's address, as every per-address limit keys it (#52). Behind
// Railway, X-Real-IP is the caller's: Railway's edge sets it and overwrites any
// copy the caller sends. X-Forwarded-For the caller can start themselves, so it
// never keys a limit. Without a trusted proxy, or without the header, the socket's.
import type { FastifyRequest } from 'fastify';

export function clientAddress(request: FastifyRequest, trustProxy: boolean): string {
  const real = trustProxy ? request.headers['x-real-ip'] : undefined;
  return typeof real === 'string' && real.trim() ? real.trim() : request.ip;
}
