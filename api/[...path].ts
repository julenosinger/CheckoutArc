/**
 * Vercel entry point: one function serves every /api route (Fluid compute reuses the instance).
 * The routes themselves live in server/app.ts and are shared with the local Bun server.
 */
import { handleRequest } from '../server/app.js'

export default {
  fetch(request: Request): Promise<Response> {
    return handleRequest(request)
  },
}
