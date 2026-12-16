# Windows development notes

1. Install **Node.js 22.22+** (or 24 LTS). With nvm-windows: `nvm install 22` and `nvm use 22`.
2. Install **MongoDB Community Server** (MSI, "Install MongoD as a Service") or Docker Desktop (`npm run db:up`).
3. In the project folder:
   ```powershell
   npm install
   Copy-Item .env.example .env
   npm run secret --workspace backend    # paste the value into SESSION_SECRET
   npm run seed                           # optional demo data, prints credentials once
   npm run dev
   ```
4. Open http://localhost:5173.

## Troubleshooting

| Symptom                                              | Fix                                                                                                                                                                                             |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MongoDB unavailable. Retrying in 5s` in the API log | Start the MongoDB service (`services.msc` → MongoDB Server → Start) or run `npm run db:up`                                                                                                      |
| `Port 4000 is already in use`                        | Close the other process (`Get-NetTCPConnection -LocalPort 4000`) or set `PORT` in `.env` and, in the same terminal before `npm run dev`, `$env:VITE_API_PROXY_TARGET="http://127.0.0.1:<port>"` |
| `Port 5173 is already in use`                        | Close the other Vite instance; the port is fixed so cookies, the proxy and CORS stay consistent                                                                                                 |
| UI shows "Backend unreachable"                       | The API isn't running or crashed. Check the `[api]` lines in the terminal                                                                                                                       |
| `npm` blocked in PowerShell                          | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`                                                                                                                                           |
| Tests fail with "MongoDB is not reachable"           | Start MongoDB, or set `MONGODB_URI_TEST` to a reachable server URI (without a database name)                                                                                                    |

## Scripts per workspace

- `backend`: `dev`, `build` (tsup → `dist/server.js`, `dist/seed.js`), `start`, `test`, `typecheck`, `seed`, `secret`
- `frontend`: `dev`, `build`, `preview`, `test`, `typecheck`
- `ml`: `train`, `test`
- `packages/shared`: `typecheck`
