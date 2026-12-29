<div align="center">
  <img src="frontend/public/favicon.svg" alt="SoulScript Logo" width="64" height="64" />
  <h1>SoulScript</h1>
  <p><strong>Convierte tu escritura a mano en una tipografía OpenType real (<code>.OTF</code>, <code>.TTF</code>, <code>.WOFF2</code>) con variación orgánica, desde pantalla o desde papel.</strong></p>
  <p>
    <a href="https://soulscript-safi.onrender.com"><strong>Pruébalo en vivo en soulscript-safi.onrender.com</strong></a>
  </p>
</div>

> [!NOTE]
> El sitio en vivo corre en el plan gratuito de Render; si no ha recibido tráfico recientemente, la primera carga puede tardar unos segundos mientras el servicio despierta.

## Características principales

- **Motor tipográfico con curvas Bézier cúbicas:** vectoriza trazos digitales y escaneos con ajuste de curvas cúbicas (algoritmo de Schneider con preservación de esquinas), corrección de *winding* CFF/PostScript, glifo `space` (`U+0020`) y márgenes laterales (*sidebearings*) equilibrados.
- **Variación orgánica OpenType (`calt`):** soporta hasta 3 variantes por carácter con reglas contextuales cíclicas que alternan trazos tanto en letras consecutivas (`llama`, `perro`) como separadas dentro de una palabra (`casa`, `banana`).
- **Modo Papel (sin tableta gráfica ni stylus):** genera plantillas PDF imprimibles (A4 / Carta) con 4 marcas fiduciales en las esquinas y guías tipográficas en rosa no fotográfico. Al subir una foto o escaneo, OpenCV corrige la perspectiva, elimina sombras y segmenta cada carácter automáticamente.
- **Soporte completo de español y símbolos:** presets configurables (`Esencial`, `Español completo` con `Ñ/ñ`, `ÁÉÍÓÚÜ`, `áéíóúü`, `¡¿`, y `Estudio completo` de 108 caracteres).
- **Estudio de dibujo avanzado:** lienzo nativo Pointer Events con sensibilidad a presión y velocidad, 3 tipos de punta (`Mono`, `Caligráfica`, `Rotulador`), borrador, letra guía fantasma, papel cebolla de Variante 1, `Undo/Redo`, mapa interactivo de glifos y espécimen en vivo con interruptor `calt`.
- **Local-first con OAuth opcional:** autoguardado automático en IndexedDB y respaldo portable en `.JSON` sin requerir cuenta. Si se configuran credenciales OAuth 2.0 (Google o GitHub), habilita sincronización de preferencias en la nube sin interferir con usuarios anónimos.
- **Interfaz adaptable y accesible:** rediseñada con arquitectura CSS moderna (`@layer`, `@container`, `light-dark()`, `<dialog>`, `100dvh`), modo claro/oscuro/sistema y validación desde teléfonos de `320px` hasta monitores ultrawide `3440px`.

## Arquitectura

```text
SoulScript/
├── backend/
│   ├── app/
│   │   ├── main.py            # FastAPI app, rutas REST y servido SPA seguro
│   │   ├── font_engine.py     # Raster/strokes -> ajuste Bézier cúbico -> calt -> OTF/TTF/WOFF2
│   │   ├── sheet_template.py  # Generación de plantillas PDF (ReportLab) con fiduciales
│   │   ├── sheet_scanner.py   # Homografía OpenCV, eliminación de sombras y segmentación de celdas
│   │   ├── auth.py            # BFF OAuth 2.0 + PKCE (Google/GitHub) y store SQLite parametrizado
│   │   ├── security.py        # CSP estricto, Fetch Metadata, rate limiting, cookies firmadas y CSRF
│   │   ├── charset.py         # Presets Unicode y sanitización tipográfica
│   │   ├── schemas.py         # Validación estricta Pydantic v2
│   │   └── config.py          # Configuración por variables de entorno
│   ├── tests/                 # Suite Pytest (motor, escáner, seguridad, OAuth y concurrencia)
│   └── server.py              # Entrypoint ASGI compatible (`uvicorn server:app`)
├── frontend/
│   ├── src/
│   │   ├── components/        # Estudio de dibujo, mapa de glifos, espécimen y modales nativos
│   │   ├── hooks/             # Estado del proyecto, compilador FontFace, tema y auth opcional
│   │   ├── services/          # Cliente API tipado y persistencia IndexedDB/JSON
│   │   ├── styles/            # CSS por capas (tokens, base, layout responsivo y componentes)
│   │   ├── utils/             # Motor de trazos Canvas2D + Catmull-Rom
│   │   └── test/              # Pruebas unitarias y de componentes (Vitest + Testing Library)
│   └── e2e/                   # Validación multi-viewport y concurrencia en Chromium (Playwright)
├── Dockerfile                 # Build multi-stage unificado (Node 22 + Python 3.11) para Render
├── docker-compose.yml         # Stack local de desarrollo (FastAPI + Nginx)
└── render.yaml                # Render Blueprint con despliegue automático
```

## Ejecución local

### Con Docker Compose

```bash
docker compose up --build
```

- Aplicación web: `http://127.0.0.1:5173`
- API Backend: `http://127.0.0.1:8000/health`

### Imagen unificada de producción (Render)

```bash
docker build -t soulscript .
docker run --rm -p 127.0.0.1:10000:10000 soulscript
```

## Variables de entorno (OAuth opcional)

Por defecto la aplicación funciona en modo 100% local sin configuración adicional. Para activar sincronización opcional de preferencias con Google o GitHub, consulta [.env.example](.env.example):

| Variable | Descripción |
| :--- | :--- |
| `SESSION_SECRET` | Clave aleatoria de 32+ bytes en hexadecimal para firmar sesiones HMAC-SHA256 |
| `PUBLIC_BASE_URL` | URL pública base (por ejemplo, `https://soulscript-safi.onrender.com`) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Credenciales OAuth 2.0 de Google (callback: `/api/auth/callback/google`) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Credenciales OAuth 2.0 de GitHub (callback: `/api/auth/callback/github`) |
| `ALLOWED_ORIGINS` | Orígenes CORS permitidos separados por coma (opcional en despliegue unificado) |
| `DATABASE_PATH` | Ruta al archivo SQLite de preferencias (por defecto `/app/data/soulscript.db`) |

> [!TIP]
> En el plan gratuito de Render el disco local es efímero; las cuentas OAuth solo se muestran en la interfaz si sus variables de entorno están configuradas, manteniendo siempre la experiencia anónima local intacta.

## Pruebas y validación

### Frontend (unitarias, build y linter)

```bash
cd frontend
npm test
npm run lint
npm run build
```

### Backend (motor tipográfico, escáner, seguridad, OAuth y concurrencia)

```bash
docker build -t soulscript:test .
docker run --rm -u root -e PYTHONPATH=/app -v "$PWD/backend/tests:/app/tests:ro" \
  soulscript:test sh -c "pip install -q pytest pytest-asyncio && python -m pytest -v /app/tests"
```

### E2E multi-viewport (320px a 3440px ultrawide) y usuarios concurrentes

```bash
E2E_BASE_URL=http://127.0.0.1:10000 node frontend/e2e/validate-viewports.mjs
```

---

Creado por [MidKnight458](https://github.com/MidKnight458).
