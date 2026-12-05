# BizLens — Cloud Launch & Production Checklist

## 1. Secrets & Security
- Generate a strong `BIZLENS_JWT_SECRET` (at least 64 random hex characters) and never commit `.env`.
- Set `BIZLENS_REQUIRE_AUTH=1` in all deployed environments.
- Serve all traffic over HTTPS/TLS via reverse proxy or managed load balancer.

## 2. Database & Row-Level Security (PostgreSQL)
- Run migrations before starting traffic:
  ```bash
  cd backend
  alembic upgrade head
  ```
- Ensure the application database role is **non-superuser** and does **not** have `BYPASSRLS`, so `FORCE ROW LEVEL SECURITY` policies in `DATA_MODEL.sql` remain enforced.
- Enable automated daily PostgreSQL backups and test a restore to a disposable database before onboarding pilot customers.

## 3. Full-Stack Docker Launch (Single Command)
```bash
cp .env.example .env
docker compose up --build -d
```
- Frontend (Nginx + React): `http://localhost:8080`
- Backend API + Healthcheck: `http://localhost:8000/health`

## 4. Local-to-Cloud Data Migration Verification
1. Export your `bizlens.workspace.v2` JSON from the local prototype if migrating existing browser records.
2. Upload via **Transactions → Migrate Local Prototype Data** (or `POST /api/v1/workspaces/import-local-v2`).
3. Verify record counts, net revenue, and gross profit match the local prototype before retiring browser-only storage.
