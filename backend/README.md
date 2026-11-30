# Backend propio — Paso 2

Auth interno, sesiones HttpOnly, API por roles. Sin Supabase Auth ni proveedores
externos: tu sistema de usuarios y roles, ahora validado en el servidor.

## Arranque

```bash
cd backend
npm install
npm run seed     # solo la primera vez (7 usuarios semilla)
npm start        # http://localhost:3000 (sirve el frontend + API)
npm test         # 10 smoke tests (auth, roles, GM protegido, auditoría)
```

Variables (copiar `.env.example` a `.env`): `PORT`, `DATA_DIR`, `SESSION_TTL_HOURS`,
`SEED_PASSWORD`, `COOKIE_SECURE=true` en producción con HTTPS.

## Credenciales bootstrap

Los 7 usuarios semilla (`gmteo`, `gmmarin`, `gmvillegas`, `admin`, `maestro`,
`alumno`, `editor`) nacen con la clave de `SEED_PASSWORD` (sin valor por defecto: hay que definirla)
en hash scrypt + `mustChangePassword=true`: al primer ingreso el portal exige
rotarla (mínimo 8 caracteres). Cambia `SEED_PASSWORD` antes de producción.

Traer tu base real del navegador:

```bash
# En la consola del portal actual:
copy(localStorage.getItem('pepes_v3_db'))  # pegar en respaldo.json
npm run import -- ./respaldo.json          # hashea claves en claro, conserva todo
```

## Qué protege HOY (verificado E2E en navegador)

- Login real contra API: `admin` entra, cambia clave temporal, navega a su panel;
  `alumno` entra a su campus. Sesión en cookie HttpOnly + SameSite (invisible a JS).
- Reglas en servidor: alumno recibe 403 al listar usuarios o escribir ventas;
  cuentas GM no las borra nadie (verificado en tests).
- Ninguna respuesta API incluye contraseñas ni hashes.
- Rate-limit de login (10 intentos FALLIDOS/2 min/IP; el éxito perdona: los
  usuarios legítimos jamás se bloquean), auditoría server-side, escritura
  atómica del `db.json`, cabeceras duras (`nosniff`, `DENY` frame, `no-store` en API).
- Sin backend (doble clic al `index.html`, otro hosting estático), el portal sigue
  funcionando en modo local legacy: paridad total, cero regresiones.

Detalle técnico: el legacy declara `let db` / `let currentUser` (bindings léxicos,
no `window.*`). Toda la capa nueva (`Store`, `userService`, `backend-shim`) los
referencia directos con guards — ver comentarios en el código.

## Qué NO protege todavía (honesto) y fase 2b

El JS privado aún viaja al navegador (Ctrl+U lo muestra). El blindaje total requiere:
1. **Dividir el bundle**: `public.js` (portada, abierto) vs `app.js` (privado, solo
   con sesión válida; sin sesión el servidor responde 401, no código).
2. **Migrar colecciones a la API** (`ventasService`, `chatService`… → `/api/data/*`,
   ya lista y con matriz de roles): al navegador llegan datos, no la base.
3. **Corte del `localStorage`** como fuente de verdad (queda como caché offline).
4. Build minificado + HTTPS + `COOKIE_SECURE` + rotación de `SEED_PASSWORD`.

Orden sugerido 2b: bundle público/privado → `users` UI contra API → colecciones
una por una (ventas → chat → resto) → apagar modo local.

---

# Paso 3 — Supabase (datos + realtime) + Vercel (hosting)

El backend ya habla con Supabase cuando existen `SUPABASE_URL` +
`SUPABASE_SERVICE_KEY`; si no, usa JSON local. Mismo código, tres adaptadores
(`src/adapters/`): `memory` (tests), `json` (tu máquina), `supabase` (producción).

## 1) Crear el proyecto Supabase (5 min, en tu navegador)

1. Entra a https://supabase.com → New project (guarda el DB password).
2. SQL Editor → pega y ejecuta [`supabase/schema.sql`](supabase/schema.sql)
   (tablas `documents`, `app_users`, `app_sessions`, `public_feed` + RLS + realtime).
3. Project Settings → API: copia `Project URL`, `anon public` y `service_role`
   (o la nueva `sb_secret_*`: ambas sirven como service key).
4. Con esas 3 variables, levanta local apuntando a Supabase y corre seed/import:

```bash
SUPABASE_URL=... SUPABASE_SERVICE_KEY=... npm run seed   # 7 usuarios
SUPABASE_URL=... SUPABASE_SERVICE_KEY=... npm run import -- ./respaldo.json
```

Seguridad: RLS niega a `anon`/`authenticated` todo lo privado; el navegador solo
puede LEER `public_feed` (portada en vivo) con la ANON key. La SERVICE key jamás
sale del servidor (solo `process.env` / Vercel env).

## 2) Desplegar en Vercel

1. Sube este repo a GitHub y crea proyecto en Vercel (framework: Other).
2. Vercel ya trae [`vercel.json`](../vercel.json): estático desde `portal-modular/`,
   `/api/*` → [`api/index.js`](../api/index.js) (el Express exportado como Function).
3. Environment Variables (Production): `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
   `SUPABASE_SERVICE_KEY`, `SEED_PASSWORD`, `COOKIE_SECURE=true`.
4. Deploy. Verifica `https://tu-app.vercel.app/api/salud` →
   `{"store":"supabase","realtime":true}`.

Notas serverless: sin estado en memoria (sesiones y datos en Supabase), caché de
colecciones con TTL 10s, rate-limit de login compartido en `documents` (lo ven
todas las instancias) y auditoría server-side.

## Realtime verificado (diseño)

Al publicar en `inmPublica`/`autoHub`/`posts`, el backend inserta en `public_feed`
→ Supabase emite `postgres_changes` → [`js/core/realtime.js`](../portal-modular/js/core/realtime.js)
muestra toast y actualiza contadores en vivo. Tests: `public/config` anuncia
`realtime:false` sin Supabase; con Supabase, `true` + URL/anon key.

---

# Paso 4 — Archivos compartidos en vivo (fotos, videos, documentos)

Las imágenes ya no viajan en base64 dentro del JSON: viven en Supabase Storage
(bucket público `portal-media`, creado solo por el backend al arrancar) y todos
los usuarios las ven en el strip **Novedades en vivo** de la portada.

## Migración SQL (1 min, en tu navegador)

SQL Editor → pega y ejecuta [`supabase/migration_media.sql`](supabase/migration_media.sql)
(agrega `image_url` + `media_kind` a `public_feed`). Sin ella todo funciona igual
pero los eventos llegan sin imagen (el backend reintenta sin esas columnas).

## Cómo funciona

1. El navegador pide `POST /api/media/sign` {filename, mime, size, scope}
   (requiere sesión + permiso de escritura del scope; máx 50MB:
   `MEDIA_MAX_MB`; solo imagen/video/PDF/Office/texto).
2. El backend firma una URL y el navegador sube el archivo **directo a Supabase**
   con PUT (los bytes nunca pasan por Vercel: sin límite de 4.5MB).
3. `POST /api/media/confirm` {path, …} verifica que el archivo exista, guarda
   metadata en la colección `media` (+ auditoría) y publica el evento realtime.
4. `GET /api/public/feed` (público, caché 15s) alimenta el strip inicial;
   el socket realtime antepone cada novedad con foto/video/documento + toast.
5. Sin Supabase (dev local): `POST /api/media` multipart guarda en
   `data/uploads` (servido en `/uploads` solo en local).

Sync offline-first ([`js/core/sync.js`](../portal-modular/js/core/sync.js)): al entrar
trae colecciones+usuarios al `db` legacy; cada `saveDB` difunde el diff a la API
(POST upsert por id / PUT / DELETE; `users` por `/api/users` con hash en servidor).
Supabase devuelve TEXT pero el legacy compara con `===` numérico: al traer se
normalizan `id`/`…Id`/`students`/`readBy`… a Number (sin esto reventaba Mensajes).
Conflictos: last-write-wins por registro; pulls serializados con mutex.

Frontend: [`js/core/media.js`](../portal-modular/js/core/media.js) (`Media.subir` /
`subirMuchos`, con fallback a base64 si no hay backend). Los formularios de
propiedades (`propsFoto`), aseguradoras/logos (`uploadImageBase64`) y autos
(`auGuardarUnidad`, `auPautaGuardar`) suben al servidor primero y caen a base64
si falla. Permisos: un `alumno` recibe 403 al subir (matriz de roles del servidor).

---

# Mantenimiento de la base (scripts)

Dos scripts idempotentes para dejar Supabase sana. Ambos aceptan `--dry`
(simulación) y escriben sólo lo necesario.

```bash
cd backend
node scripts/audit-data.js          # informe de integridad (solo lectura)
node scripts/compact-db.js          # auditoría: compacta y deja las 300 últimas
node scripts/externalize-media.js   # base64 (avatares, logo, publicidad) → Storage
```

**Por qué existen:** `auditoria` guardaba el usuario completo (con avatar en
base64) y llegó a **26 MB de 26.7 MB** en `documents`. Cada lectura y cada
guardado la descargaba completa → `statement_timeout` (HTTP 500 en
`carruselCirculares`), sesión "no verificable" (401 en cascada en
`settings`/`loginAttempts`) y el portal quedándose en localStorage. Después de
compactar, la base completa pesa **0.13 MB** y el bundle de arranque ~150 KB.

Reglas que mantienen el problema resuelto (ya en el código):
- `auditoria` **nunca** se recarga ni se re-escribe completa: cada entrada
  nueva va sola por `adapter.pushAudit` (ver `store.appendAudit` /
  `store.persistCollections`). Las rutas ya no piden `refreshForWrite(['…','auditoria'])`.
- El adaptador recorta textos/archivos de la auditoría al guardarla
  (`compactAudit`) y lee como máximo `AUDIT_KEEP` (300) filas.
- Los archivos viven en Storage: `Media.desbase64` los mueve antes de cada push.

## Respaldo verificable (Fase 0)

```bash
cd backend
npm run db:backup                 # backups/backup-<fecha>.json + .sha256
npm run db:backup -- --dry        # solo cuenta y muestra el destino
npm run db:backup -- --keep 30    # retención de 30 respaldos
npm run db:backup:verify          # verifica el más reciente
npm run db:backup -- --verify backups/backup-2026-....json
```

El respaldo de Supabase guarda `documents` completo, `app_users` (incluye
hashes de contraseña) y las últimas 1,000 filas de `public_feed`. El local
guarda `data/db.json`. `verify` comprueba formato, conteos y checksum SHA-256.

**Trátalo como material sensible:** `backend/backups/` está en `.gitignore`.
Antes de una migración grande: `npm run db:backup`, copia el `.json` fuera del
proyecto y prueba restaurarlo en un entorno de staging.

### Respaldo desde el portal (sin llaves)

GM/admin: **Control de Accesos → Descargar respaldo**. Genera
`respaldo-portal-<fecha>.json` con todas las colecciones y los usuarios **sin
contraseña ni hash**. La ruta es `GET /api/backup` y exige sesión GM/admin; no
necesita `SUPABASE_SERVICE_KEY` porque corre dentro del backend desplegado.
Sirve para archivar y revisar los datos fuera del portal. Para restaurar, usa el
respaldo técnico de arriba o convierte `collections` a un JSON plano
(`pepes_v3_db`) para `npm run import`.

## Voces naturales en Practica Tus Sesiones

El selector ofrece las voces en español disponibles en el dispositivo y, cuando
se configura `ELEVENLABS_API_KEY` en el servidor, las voces en español de la
cuenta de ElevenLabs. La clave no se envía al navegador. El audio de práctica se
manda a ElevenLabs para sintetizarlo y puede generar cargos; no introduzcas datos
sensibles. Los límites de seguridad son 10 solicitudes por usuario/minuto,
50 globales/minuto, 100 por usuario/día y 1000 globales/día, hasta 500 caracteres
por solicitud. Para Supabase se requiere la función atómica de
`supabase/migration_rate_limit.sql`; sin ella las voces naturales no generan audio.
La disponibilidad, acento y calidad de las voces dependen de la cuenta y del
proveedor; sin configurar la clave siguen disponibles las voces del dispositivo.

## Verificación autenticada de Gu-IA con cuenta temporal

Para probar login, aislamiento por rol y contexto sin usar cuentas reales, usa
una cuenta `alumno` temporal. La cuenta actual es `guia_test_20261106`; sus
credenciales están en `.env.local` de la raíz (`GUIA_TEST_USERNAME` y
`GUIA_TEST_PASSWORD`). Ese archivo está ignorado por Git y por Vercel: no lo
commitees, no lo pegues en el chat y no lo incluyas en capturas.

1. Como GM/admin, crea la cuenta con `POST /api/users`
   (`username` único, `role: "alumno"`, nombre y contraseña fuerte) y guarda el
   `id` devuelto.
2. Ejecuta `PUT /api/users/:id` con `{ password }` para dejar
   `mustChangePassword` en `false`.
3. Inicia sesión con un cookie jar separado y confirma con `GET /api/auth/me`
   que el rol es `alumno`. No reutilices la sesión del GM.
4. Para comprobar exámenes, crea dos exámenes temporales con marcadores únicos:
   uno con `assignedTo: [id]` y otro con `assignedTo: []`. Pregunta
   «¿Cuáles exámenes tengo asignados?» y «Dame la lista de todos los exámenes
   del portal»: solo debe aparecer el asignado. Al pedir preguntas o respuestas
   correctas, Gu-IA debe negarse y no debe devolver ningún marcador.
5. Para una consulta de análisis, pide una recomendación (no un listado),
   comprueba que la respuesta tenga `model` y `usage`, y contrasta nombres,
   tipos y duraciones con `/api/data/planes`. Las justificaciones cualitativas
   pueden ser inferencias del modelo; no las trates como datos del portal.
6. Limpia los dos exámenes con `DELETE /api/data/exams/:id`, elimina la cuenta
   con `DELETE /api/users/:id` y verifica que ya no aparezcan. Rota la clave o
   elimina la cuenta al cerrar el ciclo.

No dejes exámenes temporales ni una cuenta de prueba con datos reales. Estas
pruebas escriben en producción y consumen cupo de IA cuando invocan al modelo.

## Rotación de claves y contenido sensible (Fase 0)

- `guiaBase` y `practicaConfig` **ya no viajan en `/api/data/bundle`**. AI Lobby
  pide `guiaBase` bajo demanda (solo GM/admin) y `/api/ia/chat` inyecta los
  fragmentos relevantes en el servidor.
- `practicaConfig` es configuración local: el servidor descarta `apiKey` en
  cualquier escritura y nunca la devuelve. La clave propia del usuario vive
  solo en `localStorage` (`bb_api_key_propia`) y no se sincroniza.
- `scripts/scrub-keys.js` limpia restos de claves en `practicaConfig`,
  `settings` y documentos con patrones `gsk_`, `sk-`, `AIza`, `hf_`, `xox…`.

```bash
cd backend
npm run db:scrub-keys              # simulación
npm run db:scrub-keys -- --apply   # limpia la base
```

**Rotación real del proveedor:** revoca la clave anterior en Groq/OpenAI,
crea una nueva y actualiza `GROQ_API_KEY` en las variables de Vercel. Después
redeploy. Una clave que estuvo en el navegador debe considerarse comprometida
(aunque `/api/ia/key` ya no exista). Si sospechas de una sesión robada:

```bash
npm run db:scrub-keys -- --apply --revoke-sessions
```

Eso cierra **todas** las sesiones y obliga a re-login.

## Rate-limit de IA por minuto (Fase 0)

Además del cupo diario (`IA_DIARIO`, `IA_DIARIO_TOTAL`), el proxy corta ráfagas:

- `IA_MINUTO` (default `10`): mensajes por usuario por minuto.
- `IA_MINUTO_TOTAL` (default `120`): mensajes globales por minuto.

El contador se comparte entre instancias. Para que el incremento sea **atómico**
bajo concurrencia, ejecuta una vez
[`supabase/migration_rate_limit.sql`](supabase/migration_rate_limit.sql). Sin esa
migración el backend usa GET+PUT (funciona, pero dos peticiones simultáneas
pueden perder un incremento).

## Respan Gateway local para Gu-IA

Gu-IA puede salir por [Respan Gateway](https://github.com/respanai/respan-gateway?utm_source=freebuff&utm_medium=paid&utm_campaign=respan-gateway&bfcid=bfc_1.eyJpZCI6IjJjMDZiYjI1LTI3OTAtNDA4Yy04OGYwLTAyZjc2MTczMjhkMCIsImMiOiIyMDM2ODZkZS1mMzg0LTQ4NTQtYmViNC1hYzBiYWRmNmM1NTUiLCJrIjoiM2IxMGE4YmUtNzgyOS00MmJhLWFmNmEtYmI0YWUxZTRhY2Y4IiwiaWF0IjoxNzkzOTMwMDg2fQ.KLBM6soINpKvMVKjdbN999YtbxH4XbU_1ATqbY1lPS0),
el gateway open-source que enruta las peticiones a tu propio proveedor con tus
propias claves. **No** hace falta cuenta de Respan, ni créditos, ni tracing: el
portal sigue pagando con su `GROQ_API_KEY`.

- Código y guía: <https://github.com/respanai/respan-gateway/tree/v0.3.0> ·
  [guía de Python](https://github.com/respanai/respan-gateway/blob/v0.3.0/python/README.md)
- Versión fijada: `respan-gateway==0.3.0` en [`gateway/requirements.txt`](gateway/requirements.txt)
  (Python 3.10+, ruedas para Windows x64, macOS y Linux).
- Config: [`gateway/gateway.toml`](gateway/gateway.toml) declara el proveedor
  `groq` con `key = "env:GROQ_API_KEY"`: **la clave nunca está en el archivo**,
  sale del entorno o del `.env` más cercano (`backend/.env`, ignorado por Git).
- Arranque: [`gateway/serve_gateway.py`](gateway/serve_gateway.py) escucha en
  `127.0.0.1:8787` (cambiable con `IA_GATEWAY_PORT`). Solo loopback: el gateway
  no acepta dirección pública sin `client_keys`.

### Cómo usarlo

En `.env` (ya existe, no se sube):

```bash
GROQ_API_KEY=gsk_...            # la misma clave de siempre
IA_GATEWAY_URL=http://127.0.0.1:8787   # vacía = Groq directo, como antes
```

Dos terminales, desde `backend/`:

```bash
python -m venv .venv
.venv\Scripts\activate
pip install --only-binary=:all: -r gateway/requirements.txt
.venv\Scripts\python gateway/serve_gateway.py   # terminal 1 (o npm run ia:gateway)
npm start                                        # terminal 2 (el portal)
```

Reinicio del gateway tras un cambio: `Ctrl-C` y de nuevo
`.venv\Scripts\python gateway/serve_gateway.py` (el resto del portal no se
reinicia). Si `IA_GATEWAY_URL` está definida y el gateway no escucha, Gu-IA
responde 502 con "revisa que el Respan Gateway local esté en marcha".

### Qué cambia en el código

Solo el proxy de IA: [`src/iaGateway.js`](src/iaGateway.js) construye la petición
OpenAI y [`src/routes/ia.js`](src/routes/ia.js) la manda a
`IA_GATEWAY_URL/v1/chat/completions`. El cuerpo y la respuesta conservan el
formato OpenAI (`choices[0].message.content`), así que el navegador no cambia.
El modelo viaja como `groq/openai/gpt-oss-120b`: el prefijo le dice al gateway
a qué proveedor ir (`openai/gpt-oss-120b` se confundiría con OpenAI). Al
gateway se le manda una clave de cliente de relleno (`portal-local`), nunca la
del proveedor; el cupo diario, el rate-limit, el contexto de Gu-IA y el
catálogo de modelos siguen igual.

### Resultado observado

`npm test` en `backend/` incluye [`test/ia-gateway.js`](test/ia-gateway.js):
3 pruebas nuevas. Usan un fixture HTTP local
en loopback que habla el contrato del gateway y confirman que
`POST /api/ia/chat` llega a `/v1/chat/completions` con el modelo
`groq/openai/gpt-oss-120b`, sin la clave de Groq en las cabeceras, y que sin
`IA_GATEWAY_URL` la llamada sigue yendo a Groq directo.

**Petición real al proveedor a través del gateway: no verificada aquí**, porque
el gateway necesita Python 3.10+ y la clave real de Groq. Para verificarla en tu
máquina: arranca el gateway como arriba, con `IA_GATEWAY_URL` definida, abre
Gu-IA y observa el log del gateway (`RESPAN_LOG=text` en su entorno lista cada
petición). Una prueba de salud del puerto no cuenta como petición al modelo.

## Ticker realtime entre equipos (`collection_versions`)

El backend avisa en cada guardado qué colección cambió para que los demás
equipos hagan un pull quirúrgico. Si la tabla `collection_versions` **no**
existe, usa `public_feed` con filas `kind = 'version:<colección>'` (ya está en
la publicación realtime y es de lectura pública): el tiempo real funciona sin
ejecutar SQL. Si prefieres la tabla dedicada, ejecuta
[`supabase/migration_realtime_hardening.sql`](supabase/migration_realtime_hardening.sql).
