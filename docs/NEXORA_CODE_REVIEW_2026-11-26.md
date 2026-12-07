# NEXORA Code Review and First Fixes

**Review date:** 26 November 2026  
**Scope:** Uploaded NEXORA source ZIP; first correction pass only. Hardware integration remains out of scope for this pass.

## First fixes applied

1. **Operations navigation:** Added/updated the seven requested work areas as distinct child menu records under Workforce & Monitoring, in the requested order:
   - Fair Performance & Reports
   - Operations & Product BOM
   - Assign Operations
   - Quality Inspection
   - Production Readiness & WIP
   - Forecasting & Bottleneck Analysis
   - Performance Rules & Reward Management

   Existing menu records with the stable IDs are updated as well as missing records inserted, so an existing PostgreSQL-backed menu state can receive the correction during the next normal seed/hydration cycle.

2. **Operations route permissions:** Aligned the frontend route guards with the permission codes used by the operations API and permission catalog. In particular, the forecast route now recognizes `operations.forecasts.view`, and read access is recognized for the assignments, quality, rewards, and operations-engine routes.

3. **Tab labels and menu test:** Updated the two longer tab labels to match the requested menu wording and changed the navigation test to assert the seven separate entries, routes, order, parent and implemented status.

4. **TypeScript test command:** Changed the default `npm test` script from Node's direct `.ts` test invocation to `tsx --test`, using the `tsx` development dependency already listed in `package.json`.

5. **Duplicate startup seeding:** Removed the second `store.initSeed()` call from `server.ts`. The store constructor already initializes its reference data, and PostgreSQL hydration runs the seed reconciliation again after loading persisted state.

6. **Database initializer safety:** Removed code in `database/db_init.py` that deleted files from `database/migrations/versions/` during database initialization. In particular, it listed `011_performance_roster_and_events.py`, which is a real migration in this source tree. Migration source files must not be deleted at runtime.

7. **Python dependencies:** Expanded the root `requirements.txt` to include the packages imported by the Alembic initializer and the bundled FastAPI service, including SQLAlchemy, Alembic, the PostgreSQL driver, Pydantic Settings, FastAPI, bcrypt, email validation, multipart handling, HTTPX and pytest.

8. **Existing Super Admin protection in the Python service:** Changed `Backend/services/auth_service.py` bootstrap behavior so finding an existing Super Admin causes bootstrap to stop without rewriting the account's email, name, role, active/verified flags or password from `.env`. Initial bootstrap remains create-only.

## Validation performed

- Parsed the root `package.json` successfully after the test-script edit.
- TypeScript/TSX syntax transpilation check: **146 files parsed, 0 syntax errors**.
- Python source syntax check: **64 files parsed, 0 syntax errors**.
- The source tree was statically checked for unresolved relative imports in the active frontend/server paths during the review; none were found.

## Validation not completed

A full dependency-backed build, type-check and test run could not be completed in this environment:

- The original `npm test` baseline failed because Node 22.16.0 was asked to execute `.ts` test files without a TypeScript loader (`ERR_UNKNOWN_FILE_EXTENSION`). The script has been corrected to use `tsx`, but the corrected command has not been run because dependencies are unavailable here.
- `npm ci --ignore-scripts --no-audit --no-fund` did not complete before the network timeout; an offline retry failed because packages were not cached (`@types/nodemailer` was missing).
- `tsc --noEmit` cannot complete without the installed Vite type package (`vite/client`).
- The Python database initializer and pytest suite were not run against a live PostgreSQL database.

The syntax checks above do not prove type correctness, database compatibility, or end-to-end behavior.

## Important issues still requiring a coordinated pass

1. **Two backend/migration stacks:** The live Vite frontend starts the Express/TypeScript server through root `server.ts`. A separate FastAPI/Python backend also exists under `Backend/`; `npm run db:init` invokes the Python Alembic migration path, while the Express server has its own TypeScript migration runner. These paths need an explicit ownership decision and an integration test before one is retired or both are maintained.

2. **PostgreSQL persistence consistency:** The Express store persists a broad application-state snapshot in PostgreSQL JSONB (`nexora_app_state`), while several modules also use normalized PostgreSQL tables. This is still PostgreSQL-backed, but the dual write/read models need consistency and recovery tests before production sign-off.

3. **Express Super Admin fallback:** `server/store.ts` still has hard-coded fallback bootstrap credentials when `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` are absent. This should be changed to an explicit, configured bootstrap policy and tested against the Express login path. I did not change it in this pass because the Express JSONB store and Python relational bootstrap are separate paths today; changing only one could lock out a fresh installation.

4. **Python configuration defaults:** `Backend/core/config.py` also provides development defaults for the initial Super Admin and database URL. Production startup validates some placeholders, but the bootstrap configuration should be unified with the Express policy so the two entry points cannot create conflicting admin identities.

5. **Functional acceptance:** Each operations area still needs a PostgreSQL-backed acceptance run covering permissions, empty states, create/update workflows, calculations, and report data. Hardware button/gateway integration is intentionally deferred until the software workflows pass.

## Clean archive notes

The source archive produced for this review omits runtime PostgreSQL/PGlite data directories, the uploaded avatar, local security/audit runtime files, local JSON state, caches, and the duplicated nested source snapshot. It retains the active root source, Python backend, migrations, tests, docs, configuration examples and static assets. No `.env` secrets or database dump are included.
