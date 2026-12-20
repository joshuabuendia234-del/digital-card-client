# DIGITAL CARD — Panel del Cliente y Bienvenida (`digital-card-client`)

Repositorio independiente de **Bienvenida, Registro OAuth 2.0, Cortesía 1 Mes 2x1, Activación de Llaveros NFC y Panel de Autogestión del Cliente** sobre Cloudflare Workers, D1 (`env.digital`) y R2 (`env.card`).

## Funcionalidades Incluidas
- **Bienvenida y Pasarelas (Estándar Red Promotor)**: Tarifas administrables en MXN, modal **Precios Internacionales (PayPal)** con tarifas USD en vivo desde D1 y enlaces dinámicos por correo, compatibilidad modular futura para Mercado Pago y Stripe, banners 800×200 cabecera/pie, FAQ, demos y redes globales.
- **4 Casillas Legales Obligatorias**: Términos de Servicio, Política de Retención/Respaldo, Aviso de Privacidad (LFPDPPP) y Uso Lícito y Deslinde Total de Responsabilidad (Walter Media Studio / DIGITAL CARD). Cero cargos ni alteraciones en D1 si el usuario abandona antes de pulsar "Aceptar".
- **3 Flujos de Activación**:
  1. Registro regular con NIP válido (`/`).
  2. Flujo Unificado de Cortesía Gratuita 1 Mes Paquete 2x1 (`/cortesia/{code}`, anti-abuso Gmail + teléfono + SHA-256).
  3. Activación directa de Llaveros NFC pregrabados (`/activar-llavero/{token}`, sin NIP inicial, permanece `disponible` hasta pulsar "Aceptar", inicia 365 días).
- **Panel de Autogestión**:
  - Reordenamiento dinámico automático 2x1 (365/395 días): al vencer la Web, la Tarjeta sube arriba con `"30 días extra gratis"` autónoma y la Web baja con `"El año gratuito ya terminó"`.
  - Compresión HTML5 Canvas `< 1 MB` (`<= 1200×1200 px`), prohibición de video directo/PDF, cuotas R2 (5 fotos tarjeta / 15 fotos web / 5 instalaciones web / certificaciones), regla estricta `>= 1` foto o video solo en Página Web.
  - Soft-Delete con copia privada legal para el administrador y ventana modal obligatoria.
  - Generador de NIPs de Servicio Contratado (votos 2× `"Cliente con NIP"`), descarga QR PNG/SVG, cuenta regresiva diaria de renovación, SSO `"Mis Campañas"` (`https://red.waltermediastudio.com`) y pestaña `"Contrata tu anuncio"`.

## Despliegue desde GitHub / Cloudflare
```bash
npm install
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET
npm run deploy
```
