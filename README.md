# AI Vid Backend

Standalone Next.js API and worker service for the AI Vid frontend. The existing API paths are retained under `/api/*`; the frontend proxies those paths to this service using `BACKEND_URL`.

## Local development

1. Copy `.env.example` to `.env.local` and populate backend secrets. Do not commit `.env.local` or send secret values through chat.
2. Run `npm ci`.
3. Run `npm run dev`. The service listens on `http://localhost:4000`.
4. Run the frontend separately and set its `BACKEND_URL=http://localhost:4000`.
5. Point the Inngest app's serve URL to `https://<backend-host>/api/inngest`.

The Clerk keys, Supabase service role key, AWS credentials and Inngest keys belong on this backend only. Configure the same Clerk application that the frontend uses so forwarded Clerk session cookies can be verified here. Keep webhook and Inngest signing secrets private.

## Deployment

Deploy this directory as its own Node.js 22+ Next.js service. Configure all required variables from `.env.example` in that service's secret manager, then set the frontend's `BACKEND_URL` to this service's HTTPS origin and redeploy the frontend. The backend has not been deployed by this repository setup.

## Health check

`GET /api/health` returns `{ "ok": true }` and the service name.
